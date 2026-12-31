/**
 * Parity check — D-29 boundary fix (`studio-beyond-contracts` edges 1/2:
 * `apps/studio/tests/contract/SessionInteractivePanel.test.ts` used to import
 * `packages/sessions/studio/session-kinds.ts`'s `loadSessionKinds` and
 * `packages/sessions/studio/session-kinds-affordances.ts`'s
 * `deriveSessionAffordances` directly, which apps/studio tests may no longer
 * do — see `docs/roadmaps/1.0.md` §0, "apps/studio imports contracts only").
 *
 * WHAT THIS PROVES (W8-B3, sessions-kinds-06): the `authoring` session
 * kind's `awaiting-review` row genuinely declares `requires: [id]` in the
 * live, on-disk `studio/session-kinds.yaml` registry, deriving a `verdict`
 * affordance whose `meta.requires` is `['id']`. That fact used to be read
 * off the REAL registry from inside a studio DOM test — real-registry drift
 * detection was the point, catching the YAML changing under the fix without
 * a matching test update. `loadSessionKinds` does real file/YAML I/O (not a
 * pure function `@forge/contracts` could host), so per the boundary fix's
 * option 2 the studio DOM test now renders a HAND-BUILT affordance of this
 * same shape (the file's own established convention, see the community-14
 * test in that file) and this script is the one place left asserting the
 * shape against the real registry — so registry drift is still caught, just
 * from a `scripts/` node:test rather than an apps/studio vitest file.
 *
 * THE SECOND TEST: project-brain's page shape at `briefing`. The kind's row
 * runs on the generic turn runner, so the registry derives a `question-form`
 * for its `briefing` phase, and the session page gives a live question form
 * the transcript pane before the first turn exists. That page does not render
 * the derived form for this kind: the brief is typed in the kind's own panel,
 * which stands beside the artifact with no transcript pane until a turn is
 * recorded. Only this file can follow the chain from the registry row to the
 * page's pane set, because it crosses the same boundary.
 *
 * RUN: node --test --experimental-strip-types scripts/studio-parity-session-kinds.test.ts
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { loadSessionKinds } from '../packages/sessions/studio/session-kinds.ts';
import { deriveSessionAffordances } from '../packages/sessions/studio/session-kinds-affordances.ts';
import { sessionShellState } from '../apps/studio/lib/session-shell-view.ts';

const FORGE_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

test('W8-B3 (sessions-kinds-06): the authoring kind\'s awaiting-review row requires an id, in the real, on-disk registry', () => {
  const descriptor = loadSessionKinds(FORGE_ROOT).find((k) => k.id === 'authoring');
  assert.ok(descriptor, 'the live registry must declare an "authoring" session kind');
  const verdict = deriveSessionAffordances(descriptor!, 'awaiting-review').find((a) => a.kind === 'verdict');
  assert.ok(verdict, 'authoring\'s awaiting-review row must derive a verdict affordance');
  assert.deepEqual(verdict!.meta?.requires ?? [], ['id']);
  // The exact shape apps/studio/tests/contract/SessionInteractivePanel.test.ts
  // hand-builds in its own "a verdict whose row DOES require an id" test —
  // kept in step here so the two never drift apart silently.
  assert.deepEqual(verdict!.meta?.verdicts, ['approve', 'revise', 'reject']);
});

/** A session payload with nothing recorded yet, as the shell route serves it at a kind's first phase. */
function briefingPayload(kind: string) {
  const descriptor = loadSessionKinds(FORGE_ROOT).find((k) => k.id === kind);
  assert.ok(descriptor, `the live registry must declare a "${kind}" session kind`);
  return {
    kind, title: descriptor!.title, sessionId: '2026-06-27T10-00-00', project: 'demoproj', phase: 'briefing',
    stages: [...descriptor!.stages], defaultStage: descriptor!.defaultStage, turns: [],
    artifact: { kind: descriptor!.artifact.kind, label: descriptor!.artifact.label },
    affordances: deriveSessionAffordances(descriptor!, 'briefing'),
    modelTier: null, costUsd: null, sdk: 'claude', terminal: false, legacy: false, transcriptSources: [],
    lifecycle: { state: 'needs-you' }, finalized: null, ceiling: null, transcriptError: null,
  } as unknown as Parameters<typeof sessionShellState>[0];
}

test('a project-brain session at briefing with no turns shows its panel beside the artifact, with no transcript pane; a generic-panel kind at briefing gets the pane', () => {
  const page = readFileSync(resolve(FORGE_ROOT, 'apps/studio/app/sessions/[kind]/[sessionId]/page.tsx'), 'utf8');
  const literal = page.match(/GENERIC_PANEL_KINDS[^=]*=\s*new Set\(\[([^\]]*)\]\)/);
  assert.ok(literal, 'the session page declares GENERIC_PANEL_KINDS');
  const genericPanelKinds = new Set(literal![1].split(',').map((k) => k.trim().replace(/^['"`]|['"`]$/g, '')).filter(Boolean));
  assert.ok(
    page.includes('deriveSessionShellViewState(shellResult, GENERIC_PANEL_KINDS.has(kind))'),
    'the page tells the view whether it renders the derived affordances',
  );

  const projectBrain = briefingPayload('project-brain');
  assert.deepEqual(
    projectBrain.affordances.map((a) => a.id), ['briefing-question-form'],
    'the registry row derives a question form at briefing: the pane decision below is not vacuous',
  );
  const shown = sessionShellState(projectBrain, genericPanelKinds.has('project-brain'));
  assert.deepEqual(shown.panes.ids, ['artifact']);
  assert.equal(shown.panes.transcriptOmittedReason, 'nothing-recorded');
  assert.equal(shown.dataAttrs['data-session-panes'], 'artifact');
  assert.equal(shown.dataAttrs['data-transcript-omitted'], 'nothing-recorded');

  const instructions = sessionShellState(briefingPayload('instructions'), genericPanelKinds.has('instructions'));
  assert.deepEqual(instructions.panes.ids, ['transcript', 'artifact'], 'a kind whose question form the page renders keeps the pane');
});
