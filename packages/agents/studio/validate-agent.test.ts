/**
 * Tests for `validate-agent.ts` — one test per rule, fixtures as plain typed
 * objects. Moved verbatim from `apps/forge/validate.test.ts` with the validator
 * itself (T1 ruling 159): the tests follow their subject into the package that
 * owns the vocabulary they assert on.
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import type { AgentDefinition } from '@forge/contracts';
import { SURFACE_KINDS } from './agent-registry.ts';
import { validateAgent } from './validate-agent.ts';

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


// ---------------------------------------------------------------------------
// validateAgent — readiness checks
// ---------------------------------------------------------------------------

describe('validateAgent — readiness/purpose', () => {
  it('missing purpose → error readiness/purpose', () => {
    const findings = validateAgent(makeAgent({ purpose: '' }));
    const f = findings.find((x) => x.check === 'readiness/purpose');
    assert.ok(f, 'expected readiness/purpose finding');
    assert.equal(f.level, 'error');
    assert.ok(f.object.startsWith('agent:'));
  });

  it('blank-only purpose → error readiness/purpose', () => {
    const findings = validateAgent(makeAgent({ purpose: '   ' }));
    const f = findings.find((x) => x.check === 'readiness/purpose');
    assert.ok(f, 'expected readiness/purpose finding');
    assert.equal(f.level, 'error');
  });

  it('non-empty purpose → no readiness/purpose finding', () => {
    const findings = validateAgent(makeAgent({ purpose: 'Do things.' }));
    assert.ok(!findings.some((x) => x.check === 'readiness/purpose'));
  });
});

describe('validateAgent — readiness/skill', () => {
  it('empty composition.skills → flag readiness/skill', () => {
    const findings = validateAgent(
      makeAgent({ composition: { skills: [], tools: [], mcps: [], hooks: [], guards: ['event-log'] } }),
    );
    const f = findings.find((x) => x.check === 'readiness/skill');
    assert.ok(f, 'expected readiness/skill finding');
    assert.equal(f.level, 'flag');
  });

  it('non-empty composition.skills → no readiness/skill finding', () => {
    const findings = validateAgent(makeAgent());
    assert.ok(!findings.some((x) => x.check === 'readiness/skill'));
  });
});

describe('validateAgent — readiness/guard', () => {
  it('empty composition.guards → flag readiness/guard', () => {
    const findings = validateAgent(
      makeAgent({ composition: { skills: ['demo'], tools: [], mcps: [], hooks: [], guards: [] } }),
    );
    const f = findings.find((x) => x.check === 'readiness/guard');
    assert.ok(f, 'expected readiness/guard finding');
    assert.equal(f.level, 'flag');
  });

  it('non-empty composition.guards → no readiness/guard finding', () => {
    const findings = validateAgent(makeAgent());
    assert.ok(!findings.some((x) => x.check === 'readiness/guard'));
  });
});

describe('validateAgent — readiness/process', () => {
  it('blank body → error readiness/process', () => {
    const findings = validateAgent(makeAgent({ body: '' }));
    const f = findings.find((x) => x.check === 'readiness/process');
    assert.ok(f, 'expected readiness/process finding');
    assert.equal(f.level, 'error');
  });

  it('whitespace-only body → error readiness/process', () => {
    const findings = validateAgent(makeAgent({ body: '\n\n   \n' }));
    const f = findings.find((x) => x.check === 'readiness/process');
    assert.ok(f, 'expected readiness/process finding');
    assert.equal(f.level, 'error');
  });

  it('non-empty body → no readiness/process finding', () => {
    const findings = validateAgent(makeAgent());
    assert.ok(!findings.some((x) => x.check === 'readiness/process'));
  });
});

describe('validateAgent — readiness/interactivity', () => {
  it('blank interactivity → error readiness/interactivity', () => {
    const findings = validateAgent(makeAgent({ interactivity: '' }));
    const f = findings.find((x) => x.check === 'readiness/interactivity');
    assert.ok(f, 'expected readiness/interactivity finding');
    assert.equal(f.level, 'error');
  });

  it('non-empty interactivity → no readiness/interactivity finding', () => {
    const findings = validateAgent(makeAgent());
    assert.ok(!findings.some((x) => x.check === 'readiness/interactivity'));
  });
});

// ---------------------------------------------------------------------------
// validateAgent — surface/enum (R2-01-F5)
// ---------------------------------------------------------------------------

describe('validateAgent — surface/enum', () => {
  for (const value of SURFACE_KINDS) {
    it(`valid surface "${value}" → no surface/enum finding`, () => {
      const findings = validateAgent(makeAgent({ surface: value }));
      assert.ok(!findings.some((x) => x.check === 'surface/enum'));
    });
  }

  it('absent surface → no surface/enum finding', () => {
    const findings = validateAgent(makeAgent({ surface: undefined }));
    assert.ok(!findings.some((x) => x.check === 'surface/enum'));
  });

  it('unknown surface value → blocking surface/enum finding', () => {
    const findings = validateAgent(makeAgent({ surface: 'bogus' }));
    const f = findings.find((x) => x.check === 'surface/enum');
    assert.ok(f, 'expected surface/enum finding');
    assert.equal(f.level, 'error');
    assert.ok(f.object.startsWith('agent:'));
    assert.match(f.message, /unknown surface "bogus"/);
    assert.match(f.message, new RegExp(SURFACE_KINDS.join('\\|')));
  });

  it('blank/whitespace-only surface → no surface/enum finding (treated as absent)', () => {
    const findings = validateAgent(makeAgent({ surface: '   ' }));
    assert.ok(!findings.some((x) => x.check === 'surface/enum'));
  });
});

describe('validateAgent — readiness/runtime', () => {
  it('strategy:fixed with no model → error readiness/runtime', () => {
    const findings = validateAgent(
      makeAgent({ runtime: { strategy: 'fixed' } }),
    );
    const f = findings.find((x) => x.check === 'readiness/runtime');
    assert.ok(f, 'expected readiness/runtime finding');
    assert.equal(f.level, 'error');
  });

  it('strategy:range with empty range → error readiness/runtime', () => {
    const findings = validateAgent(
      makeAgent({ runtime: { strategy: 'range', range: [] } }),
    );
    const f = findings.find((x) => x.check === 'readiness/runtime');
    assert.ok(f, 'expected readiness/runtime finding');
    assert.equal(f.level, 'error');
  });

  it('strategy:range with non-empty range → no readiness/runtime finding', () => {
    const findings = validateAgent(
      makeAgent({ runtime: { strategy: 'range', range: ['claude-sonnet-4-6'] } }),
    );
    assert.ok(!findings.some((x) => x.check === 'readiness/runtime'));
  });

  it('strategy:fixed with model set → no readiness/runtime finding', () => {
    const findings = validateAgent(makeAgent());
    assert.ok(!findings.some((x) => x.check === 'readiness/runtime'));
  });
});

describe('validateAgent — runtime model-catalog (when validModelIds provided)', () => {
  const valid = new Set(['claude-sonnet-4-6', 'claude-haiku-4-5-20251001']);

  it('fixed model not in catalog → error runtime/model-catalog', () => {
    const findings = validateAgent(
      makeAgent({ runtime: { strategy: 'fixed', model: 'claude-ghost-9' } }),
      valid,
    );
    const f = findings.find((x) => x.check === 'runtime/model-catalog');
    assert.ok(f, 'expected runtime/model-catalog finding');
    assert.equal(f.level, 'error');
    assert.ok(f.message.includes('claude-ghost-9'));
  });

  it('range entry not in catalog → error runtime/range-catalog', () => {
    const findings = validateAgent(
      makeAgent({
        runtime: {
          strategy: 'range',
          range: ['claude-haiku-4-5-20251001', 'claude-ghost-9'],
        },
      }),
      valid,
    );
    const f = findings.find((x) => x.check === 'runtime/range-catalog');
    assert.ok(f, 'expected runtime/range-catalog finding');
    assert.equal(f.level, 'error');
    assert.ok(f.message.includes('claude-ghost-9'));
  });

  it('all referenced model ids valid → no *-catalog findings', () => {
    const findings = validateAgent(
      makeAgent({
        runtime: {
          strategy: 'range',
          range: ['claude-haiku-4-5-20251001', 'claude-sonnet-4-6'],
        },
      }),
      valid,
    );
    assert.ok(!findings.some((x) => x.check.endsWith('-catalog')));
  });

  it('validModelIds omitted → no model-catalog check (backward compatible)', () => {
    const findings = validateAgent(
      makeAgent({ runtime: { strategy: 'fixed', model: 'claude-ghost-9' } }),
    );
    assert.ok(!findings.some((x) => x.check.endsWith('-catalog')));
  });
});

describe('validateAgent — slug', () => {
  it('slug not matching SLUG_RE → error slug', () => {
    const findings = validateAgent(makeAgent({ slug: 'My_Agent' }));
    const f = findings.find((x) => x.check === 'slug');
    assert.ok(f, 'expected slug finding');
    assert.equal(f.level, 'error');
    assert.ok(f.message.includes('My_Agent'));
  });

  it('valid slug → no slug finding', () => {
    const findings = validateAgent(makeAgent({ slug: 'my-agent' }));
    assert.ok(!findings.some((x) => x.check === 'slug'));
  });
});

describe('validateAgent — fully-ready agent', () => {
  it('fully-ready agent with populated skills+guards → [] findings', () => {
    const findings = validateAgent(makeAgent());
    assert.deepEqual(findings, []);
  });

  it('fully-ready agent with empty skills+guards → flags only (2), no errors', () => {
    const findings = validateAgent(
      makeAgent({ composition: { skills: [], tools: [], mcps: [], hooks: [], guards: [] } }),
    );
    assert.ok(findings.every((f) => f.level === 'flag'));
    assert.equal(findings.length, 2);
  });
});

// ── runtime/loop-strategy (R4-01-F2 review finding) ────────────────────────
describe('validateAgent runtime/loop-strategy', () => {
  const inline = (slug: string, loopStrategy: string) => ({
    slug,
    name: slug,
    description: 'd',
    library: true,
    purpose: 'p',
    composition: { skills: [], tools: [], mcps: [], hooks: [], guards: ['event-log'] },
    runtime: { strategy: 'fixed' as const, model: 'claude-sonnet-4-6', loopStrategy },
    interactivity: 'autonomous',
    budgets: {},
    allowedTools: ['Read'],
    disallowedTools: [],
    body: 'b',
    path: `/skills/${slug}/SKILL.md`,
  });

  it('unknown loopStrategy value → runtime/loop-strategy error', () => {
    const findings = validateAgent(inline('some-agent', 'spiral'));
    assert.ok(findings.some((f) => f.check === 'runtime/loop-strategy' && f.level === 'error'));
  });

  it('ralph is no longer slug-restricted — any def may declare it (seam F4, bands generalised)', () => {
    const findings = validateAgent(inline('some-agent', 'ralph'));
    assert.ok(!findings.some((f) => f.check === 'runtime/loop-strategy'));
  });

  it('ralph on developer-ralph is clean; one-shot valid anywhere', () => {
    assert.ok(!validateAgent(inline('developer-ralph', 'ralph')).some((f) => f.check === 'runtime/loop-strategy'));
    assert.ok(!validateAgent(inline('some-agent', 'one-shot')).some((f) => f.check === 'runtime/loop-strategy'));
  });
});

// ── composition/band-guard + budgets/range (R4-01 whole-branch review) ──────
describe('validateAgent composition/band-guard + budgets/range', () => {
  const mk = (slug: string, over: Record<string, unknown> = {}) => ({
    slug,
    name: slug,
    description: 'd',
    library: true,
    purpose: 'p',
    composition: { skills: [], tools: [], mcps: [], hooks: [], guards: ['event-log'] },
    runtime: { strategy: 'fixed' as const, model: 'claude-sonnet-4-6' },
    interactivity: 'autonomous',
    budgets: {},
    allowedTools: ['Read'],
    disallowedTools: [],
    body: 'b',
    path: `/skills/${slug}/SKILL.md`,
    ...over,
  });
  const bandErrs = (f: Array<{ check: string; level: string }>) =>
    f.filter((x) => x.check === 'composition/band-guard' && x.level === 'error');

  it('a foreign def declaring wi-contract → clean (seam F4, band-guard slug restriction lifted)', () => {
    const findings = validateAgent(mk('some-agent', {
      composition: { skills: [], tools: [], mcps: [], hooks: [], guards: ['event-log', 'wi-contract'] },
      runtime: { strategy: 'fixed', model: 'claude-sonnet-4-6', loopStrategy: 'one-shot' },
      budgets: { maxTurns: 10, maxBudgetUsd: 1 },
    }));
    assert.equal(bandErrs(findings).length, 0);
  });

  it('two band guards on one def → error; band guard without one-shot/caps → errors', () => {
    const both = validateAgent(mk('project-manager', {
      composition: { skills: [], tools: [], mcps: [], hooks: [], guards: ['wi-contract', 'reflection-close'] },
      runtime: { strategy: 'fixed', model: 'claude-sonnet-4-6', loopStrategy: 'one-shot' },
      budgets: { maxTurns: 10, maxBudgetUsd: 1 },
    }));
    assert.ok(both.some((x) => x.check === 'composition/band-guard' && x.message.includes('at most one')));

    const bare = validateAgent(mk('project-manager', {
      composition: { skills: [], tools: [], mcps: [], hooks: [], guards: ['wi-contract'] },
    }));
    assert.ok(bare.some((x) => x.check === 'composition/band-guard' && x.message.includes('one-shot')));
    assert.ok(bare.some((x) => x.check === 'composition/band-guard' && x.message.includes('maxTurns')));
    assert.ok(bare.some((x) => x.check === 'composition/band-guard' && x.message.includes('budget cap')));
  });

  it('the canonical agents must CARRY their band guard (inverse guard)', () => {
    const stripped = validateAgent(mk('reflector', {
      runtime: { strategy: 'fixed', model: 'claude-sonnet-4-6', loopStrategy: 'one-shot' },
      budgets: { maxTurns: 60, maxBudgetUsd: 1.5 },
    }));
    assert.ok(stripped.some((x) => x.check === 'composition/band-guard' && x.message.includes('must declare its')));
  });

  it('the real shipped PM/reflector shapes are band-lint clean', () => {
    const pm = validateAgent(mk('project-manager', {
      composition: { skills: ['brain-query'], tools: [], mcps: [], hooks: [], guards: ['event-log', 'wi-contract'] },
      runtime: { strategy: 'fixed', model: 'claude-sonnet-4-6', loopStrategy: 'one-shot' },
      budgets: { maxTurns: 70, maxBudgetUsd: 2.5, maxBudgetUsdShare: 0.2 },
    }));
    assert.equal(bandErrs(pm).length, 0);
  });

  it('budgets/range: negative/zero/out-of-range caps are errors', () => {
    const findings = validateAgent(mk('some-agent', {
      budgets: { maxTurns: 0, maxBudgetUsd: -1, maxBudgetUsdShare: 1.5 },
    }));
    const range = findings.filter((x) => x.check === 'budgets/range');
    assert.equal(range.length, 3);
  });
});
