/**
 * Per-project trigger scoping, `projects:` (D-10).
 *
 *   - `FlowTrigger.projects?: string[]` — the declaration field. Absent =
 *     unscoped; `[]` = scoped-to-nothing. `loadFlowDefinition` keeps the two
 *     apart and fails loud on a malformed value.
 *   - `fireFlowTriggers` checks each matching trigger against the event
 *     project through `decideTriggerProjectScope`:
 *       projects === undefined             → unscoped, fires for any project
 *       projects !== undefined (scoped):
 *         eventProject unresolved          → skipped with a reason (fail closed)
 *         !projects.includes(eventProject) → skipped with a reason (identity match)
 *         else                             → dispatch
 *
 * The lint half (`trigger-projects`) is `packages/flows/studio/validate-flow-triggers.test.ts`.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { loadFlowDefinition } from '../../studio/flow-registry.ts';
import { fireFlowTriggers } from '../../flow-trigger.ts';
import type { FlowTrigger } from '@forge/contracts';

function tmp(prefix: string): string {
  return mkdtempSync(join(tmpdir(), prefix));
}

/** Runtime-only accessor for the not-yet-typed `projects` field on a parsed
 *  FlowTrigger — avoids depending on the implementer's exact TS type shape. */
function projectsOf(t: FlowTrigger): string[] | undefined {
  return (t as unknown as { projects?: string[] }).projects;
}

function makeFlowYaml(id: string, project: string, triggerLines: string[]): string {
  return [
    `id: ${id}`,
    `name: ${id}`,
    'version: 1',
    'goal: g',
    `project: ${project}`,
    'kb: null',
    'costCeilingUsd: 2',
    'origin: studio',
    'accepts: [code]',
    'nodes:',
    '  - id: n',
    '    gate: human',
    'edges: []',
    'triggers:',
    ...triggerLines,
  ].join('\n');
}

function writeFlowYaml(root: string, id: string, yamlText: string): string {
  const dir = join(root, 'studio', 'flows', id);
  mkdirSync(dir, { recursive: true });
  const p = join(dir, 'flow.yaml');
  writeFileSync(p, yamlText);
  return p;
}

// ---------------------------------------------------------------------------
// F1 #1 — absent vs. declared-empty are distinguishable on the parsed object.
// ---------------------------------------------------------------------------

test('(RED) [F1 #1] projects: absent parses to undefined; projects: [] parses to an empty array — never collapsed', () => {
  const root = tmp('trig-scope-parse-');
  try {
    const absentPath = writeFlowYaml(
      root,
      'absent-flow',
      makeFlowYaml('absent-flow', 'null', [
        '  - on: merged',
        '    target: { kind: agent, ref: reflector }',
      ]),
    );
    const emptyPath = writeFlowYaml(
      root,
      'empty-flow',
      makeFlowYaml('empty-flow', 'null', [
        '  - on: merged',
        '    target: { kind: agent, ref: reflector }',
        '    projects: []',
      ]),
    );

    const absentFlow = loadFlowDefinition(absentPath);
    const emptyFlow = loadFlowDefinition(emptyPath);
    assert.equal(absentFlow.triggers.length, 1);
    assert.equal(emptyFlow.triggers.length, 1);

    const absentProjects = projectsOf(absentFlow.triggers[0]);
    const emptyProjects = projectsOf(emptyFlow.triggers[0]);

    assert.equal(
      absentProjects,
      undefined,
      'an absent "projects:" key must parse to undefined (unscoped) — kills an implementation that defaults absent to []',
    );
    assert.deepEqual(
      emptyProjects,
      [],
      'a declared "projects: []" must parse to a real empty array (scoped-to-nothing) — kills an implementation that collapses [] back to undefined',
    );
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

// ---------------------------------------------------------------------------
// F1 #2 — shape errors fail loud at parse/load.
// ---------------------------------------------------------------------------

test('(RED) [F1 #2] a non-list "projects:" value fails loud at load, mirroring the stale "flow:" key precedent', () => {
  const root = tmp('trig-scope-shape-a-');
  try {
    const p = writeFlowYaml(
      root,
      'bad-flow-a',
      makeFlowYaml('bad-flow-a', 'null', [
        '  - on: merged',
        '    target: { kind: agent, ref: reflector }',
        '    projects: "gitpulse"',
      ]),
    );
    assert.throws(
      () => loadFlowDefinition(p),
      /projects/i,
      'loadFlowDefinition must throw synchronously for a non-list "projects:" value — a lenient parse would let a malformed scope silently become absent/empty',
    );
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('(RED) [F1 #2] a non-string entry inside "projects:" fails loud at load', () => {
  const root = tmp('trig-scope-shape-b-');
  try {
    const p = writeFlowYaml(
      root,
      'bad-flow-b',
      makeFlowYaml('bad-flow-b', 'null', [
        '  - on: merged',
        '    target: { kind: agent, ref: reflector }',
        '    projects: [gitpulse, 42]',
      ]),
    );
    assert.throws(
      () => loadFlowDefinition(p),
      /projects/i,
      'a non-string entry in "projects:" must fail loud at load, never silently coerced or filtered out',
    );
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

// ---------------------------------------------------------------------------
// D-10 on the trigger that fires: `on: merged`. The declaration is read from
// a flow.yaml by `loadFlowDefinition` and gated inside `fireFlowTriggers`, the
// path `finalize-merged.ts` drives with the merged manifest's own project.
// ---------------------------------------------------------------------------

const MERGED_TRIGGER = ['  - on: merged', '    target: { kind: agent, ref: reflector }'];

async function fireMerged(
  triggerLines: string[],
  eventProject: string | null,
): Promise<{ fired: string[]; skipped: string[] }> {
  const root = tmp('trig-scope-merged-');
  try {
    const flow = loadFlowDefinition(
      writeFlowYaml(root, 'scoped-flow', makeFlowYaml('scoped-flow', 'null', triggerLines)),
    );
    const fired: string[] = [];
    const skipped: string[] = [];
    await fireFlowTriggers(flow, 'merged', {
      eventProject,
      dispatch: (t) => {
        fired.push(t.target.ref);
      },
      onSkip: (_t, reason) => {
        skipped.push(reason);
      },
    });
    return { fired, skipped };
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

test('[D-10] merged: projects absent is unscoped — it fires for a resolved, an unknown and an unresolved event project', async () => {
  for (const eventProject of ['gitpulse', 'some-other-project', null]) {
    const { fired, skipped } = await fireMerged(MERGED_TRIGGER, eventProject);
    assert.deepEqual(fired, ['reflector'], `an unscoped trigger must fire for event project ${JSON.stringify(eventProject)}`);
    assert.deepEqual(skipped, []);
  }
});

test('[D-10] merged: projects: [] fires for nothing, and every skip is reported with a reason', async () => {
  for (const eventProject of ['gitpulse', null]) {
    const { fired, skipped } = await fireMerged([...MERGED_TRIGGER, '    projects: []'], eventProject);
    assert.deepEqual(fired, [], `a declared-empty scope must never fire (event project ${JSON.stringify(eventProject)})`);
    assert.equal(skipped.length, 1, 'the skip must be reported, never a silent drop');
    assert.ok(skipped[0].length > 0, 'the skip carries a reason');
  }
});

test('[D-10] merged: an unresolved event project against a declared scope fails closed', async () => {
  const { fired, skipped } = await fireMerged([...MERGED_TRIGGER, '    projects: [gitpulse]'], null);
  assert.deepEqual(fired, [], 'an unresolved project must never satisfy a declared scope');
  assert.equal(skipped.length, 1);
  assert.match(skipped[0], /unresolved/);
});

test('[D-10] merged: a two-project scope fires for a member AND does not fire for a non-member — both in the same test', async () => {
  const scoped = [...MERGED_TRIGGER, '    projects: [betterado, gitpulse]'];
  const member = await fireMerged(scoped, 'gitpulse');
  const outsider = await fireMerged(scoped, 'some-other-project');
  assert.deepEqual(member.fired, ['reflector'], 'a declared member must fire');
  assert.deepEqual(member.skipped, []);
  assert.deepEqual(outsider.fired, [], 'a non-member must not fire');
  assert.equal(outsider.skipped.length, 1);
  assert.match(outsider.skipped[0], /some-other-project/);
});

test('[D-10] merged: scope matching is strict identity — a near-miss id never fires', async () => {
  for (const nearMiss of ['gitpulse-evil', 'x/gitpulse', 'gitpulseX', 'Xgitpulse', 'GITPULSE', '']) {
    const { fired, skipped } = await fireMerged([...MERGED_TRIGGER, '    projects: [gitpulse]'], nearMiss);
    assert.deepEqual(fired, [], `"${nearMiss}" is not "gitpulse" and must not fire`);
    assert.equal(skipped.length, 1);
  }
});
