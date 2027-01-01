/**
 * Tests for `validate-flow.ts`'s trigger TARGET rules: the `target: {kind,
 * ref}` shape and its self-loop check, and where `mode` may appear.
 * Which `on:` kinds exist at all is the sibling `validate-flow-triggers.test.ts`.
 *
 * Both files were split out of `apps/forge/validate.test.ts` by ruling 159's
 * retirement of `orchestrator/studio/validate.ts`, then split again to stay
 * under the 800-line cap. Fixtures are duplicated rather than shared so each
 * file reads on its own, matching the convention the original file used.
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { AgentDefinition, FlowDefinition } from '@forge/contracts';
import { validateFlow } from './validate-flow.ts';

// ---------------------------------------------------------------------------
// Fixture helpers
// ---------------------------------------------------------------------------

function makeAgent(overrides: Partial<AgentDefinition> = {}): AgentDefinition {
  return {
    slug: 'my-agent',
    name: 'My Agent',
    description: 'An agent.',
    purpose: 'Do things.',
    composition: { skills: ['demo'], tools: [], mcps: [], hooks: [], guards: ['event-log'] },
    runtime: { strategy: 'fixed', model: 'claude-sonnet-4-6' },
    interactivity: 'Fully autonomous.',
    budgets: {},
    allowedTools: [],
    disallowedTools: [],
    body: 'Process body here.',
    path: '/skills/my-agent/SKILL.md',
    ...overrides,
  };
}

function makeFlow(overrides: Partial<FlowDefinition> = {}): FlowDefinition {
  return {
    id: 'my-flow',
    name: 'My Flow',
    version: 1,
    goal: 'Do something.',
    project: null,
    kb: null,
    costCeilingUsd: 10,
    origin: 'seed',
    accepts: ['code'],
    nodes: [
      { id: 'step-a', agent: 'my-agent' },
      { id: 'gate', gate: 'verdict' },
    ],
    edges: [{ from: 'step-a', to: 'gate', artifact: 'result' }],
    triggers: [],
    path: '/studio/flows/my-flow/flow.yaml',
    ...overrides,
  };
}

function makeAgentMap(...agents: AgentDefinition[]): ReadonlyMap<string, AgentDefinition> {
  return new Map(agents.map((a) => [a.slug, a]));
}

// ---------------------------------------------------------------------------
// validateFlow — trigger targets and shape
// ---------------------------------------------------------------------------

describe('validateFlow — trigger-target', () => {
  it('flow target referencing its own flow → error trigger-target (self-loop)', () => {
    const flow = makeFlow({
      id: 'my-flow',
      triggers: [{ on: 'merged', target: { kind: 'flow', ref: 'my-flow' } }],
    });
    const findings = validateFlow(flow, makeAgentMap(makeAgent()));
    const f = findings.find((x) => x.check === 'trigger-target');
    assert.ok(f, 'expected trigger-target finding');
    assert.equal(f.level, 'error');
    assert.match(f.message, /self-loop/);
  });

  it('flow target referencing an unregistered flow (flowIds provided) → error trigger-target', () => {
    const flow = makeFlow({
      triggers: [{ on: 'merged', target: { kind: 'flow', ref: 'ghost-flow' } }],
    });
    const findings = validateFlow(flow, makeAgentMap(makeAgent()), { flowIds: new Set(['my-flow']) });
    const f = findings.find((x) => x.check === 'trigger-target');
    assert.ok(f, 'expected trigger-target finding');
    assert.equal(f.level, 'error');
    assert.ok(f.message.includes('ghost-flow'));
  });

  it('flow target referencing an unregistered flow WITHOUT flowIds → no trigger-target finding (opts is optional)', () => {
    const flow = makeFlow({
      triggers: [{ on: 'merged', target: { kind: 'flow', ref: 'ghost-flow' } }],
    });
    const findings = validateFlow(flow, makeAgentMap(makeAgent()));
    assert.ok(!findings.some((x) => x.check === 'trigger-target'));
  });

  it('agent target referencing an unknown agent → error trigger-target', () => {
    const flow = makeFlow({
      triggers: [{ on: 'merged', target: { kind: 'agent', ref: 'ghost-agent' } }],
    });
    const findings = validateFlow(flow, makeAgentMap(makeAgent()));
    const f = findings.find((x) => x.check === 'trigger-target');
    assert.ok(f, 'expected trigger-target finding');
    assert.equal(f.level, 'error');
    assert.ok(f.message.includes('ghost-agent'));
  });

  it('on:merged agent target with the reflection-close band → no trigger-target finding', () => {
    const reflectAgent = makeAgent({
      composition: { skills: ['demo'], tools: [], mcps: [], hooks: [], guards: ['event-log', 'reflection-close'] },
    });
    const flow = makeFlow({
      triggers: [{ on: 'merged', target: { kind: 'agent', ref: 'my-agent' } }],
    });
    const findings = validateFlow(flow, makeAgentMap(reflectAgent));
    assert.ok(!findings.some((x) => x.check === 'trigger-target'));
  });

  it('R4-09-F1: on:merged agent target WITHOUT the reflection-close band → error trigger-target', () => {
    // makeAgent's default guards are ['event-log'] — no reflection-close band —
    // so finalize-merged would never dispatch it; lint must reject it.
    const flow = makeFlow({
      triggers: [{ on: 'merged', target: { kind: 'agent', ref: 'my-agent' } }],
    });
    const findings = validateFlow(flow, makeAgentMap(makeAgent()));
    const f = findings.find((x) => x.check === 'trigger-target');
    assert.ok(f, 'expected trigger-target finding');
    assert.equal(f.level, 'error');
    assert.match(f.message, /reflection-close/);
  });

  it('flow target referencing a real registered flow → no trigger-target finding', () => {
    const flow = makeFlow({
      triggers: [{ on: 'merged', target: { kind: 'flow', ref: 'other-flow' } }],
    });
    const findings = validateFlow(flow, makeAgentMap(makeAgent()), {
      flowIds: new Set(['my-flow', 'other-flow']),
    });
    assert.ok(!findings.some((x) => x.check === 'trigger-target'));
  });

  it('trigger missing "target" entirely (hand-crafted PUT body) → error trigger-target, no thrown TypeError', () => {
    const flow = makeFlow({
      triggers: [{ on: 'merged' } as any],
    });
    assert.doesNotThrow(() => validateFlow(flow, makeAgentMap(makeAgent())));
    const findings = validateFlow(flow, makeAgentMap(makeAgent()));
    const f = findings.find((x) => x.check === 'trigger-target');
    assert.ok(f, 'expected trigger-target finding');
    assert.equal(f.level, 'error');
    assert.match(f.message, /missing a well-formed/);
  });
});

describe('validateFlow — trigger-shape', () => {
  // R4-09-F3 — the reflect `mode` field
  const reflectAgent = () =>
    makeAgent({ composition: { skills: ['demo'], tools: [], mcps: [], hooks: [], guards: ['event-log', 'reflection-close'] } });

  it('mode: automated on an on:merged reflect-agent target → no trigger-mode/shape finding', () => {
    const flow = makeFlow({
      triggers: [{ on: 'merged', target: { kind: 'agent', ref: 'my-agent' }, mode: 'automated' }],
    });
    const findings = validateFlow(flow, makeAgentMap(reflectAgent()));
    assert.ok(!findings.some((x) => x.check === 'trigger-mode' || x.check === 'trigger-shape'), `unexpected finding: ${JSON.stringify(findings)}`);
  });

  it('an invalid mode value → error trigger-mode', () => {
    const flow = makeFlow({
      triggers: [{ on: 'merged', target: { kind: 'agent', ref: 'my-agent' }, mode: 'bogus' as never }],
    });
    const findings = validateFlow(flow, makeAgentMap(reflectAgent()));
    const f = findings.find((x) => x.check === 'trigger-mode');
    assert.ok(f, 'expected trigger-mode finding');
    assert.equal(f.level, 'error');
    assert.match(f.message, /interactive\|automated/);
  });

  it('mode on a non-merged / non-agent trigger → error trigger-shape', () => {
    const flow = makeFlow({
      triggers: [{ on: 'merged', target: { kind: 'flow', ref: 'other-flow' }, mode: 'automated' }],
    });
    const findings = validateFlow(flow, makeAgentMap(makeAgent()));
    const f = findings.find((x) => x.check === 'trigger-shape' && /mode/.test(x.message));
    assert.ok(f, 'expected trigger-shape finding for stray mode');
    assert.equal(f.level, 'error');
  });
});
