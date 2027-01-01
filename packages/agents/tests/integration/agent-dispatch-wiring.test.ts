/**
 * `dispatchAgentRun` — the wiring, against a real filesystem.
 *
 * Two halves, both about what actually HAPPENS rather than what renders. The
 * first is the no-spawn seam: a dispatch goes through `runAgent`, is suppressed
 * under `FORGE_ARCHITECT_NO_SPAWN`, and an unsafe or empty runId is rejected
 * before any I/O. The second is the WIRING proof: the prompt that reaches the
 * spawn is the one `buildStandaloneRunPrompt` assembles.
 *
 * It uses the `queryFn` test-injection seam plus a one-shot clone — the
 * spawn-capture technique `integration/run-agent-spawn-capture.test.ts`
 * already establishes.
 *
 * SPLIT FROM `agent-dispatch.test.ts` (863 lines) along its declared seams;
 * the rendering half is `unit/agent-dispatch-prompt`, the boundary rejections
 * are `contract/agent-dispatch-resolve`.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { dispatchAgentRun, buildStandaloneRunPrompt } from '../../agent-dispatch.ts';
import { listAgentDefinitions } from '../../studio/agent-registry.ts';
import { FORGE_ROOT } from '../../studio/derive.ts';
import type { AgentDefinition } from '@forge/contracts';
import type { StreamQueryFn } from '../../pinned-sdk-query.ts';

const ROOT = FORGE_ROOT;
const SKILLS = join(ROOT, 'skills');

/** Read one shipped agent definition off the REAL roster. Duplicated into each
 *  part of this split rather than exported from a `.test.ts` — the precedent
 *  this package already set in `regression/failure-classifier.rate-limit.test.ts`:
 *  a test file that exports a helper becomes an import target and starts
 *  constraining what it may assert. Five lines is the cheaper side of that. */
function getDef(slug: string): AgentDefinition {
  const def = listAgentDefinitions(SKILLS).find((d) => d.slug === slug);
  assert.ok(def, `expected the ${slug} library fixture in the roster`);
  return def;
}

// ---------------------------------------------------------------------------
// dispatchAgentRun — wiring under the no-spawn seam (no real SDK spawn)
// ---------------------------------------------------------------------------

test('dispatchAgentRun: dispatches through runAgent; suppressed under FORGE_ARCHITECT_NO_SPAWN', async () => {
  const prior = process.env.FORGE_ARCHITECT_NO_SPAWN;
  process.env.FORGE_ARCHITECT_NO_SPAWN = '1';
  const logsRoot = mkdtempSync(join(tmpdir(), 'agent-dispatch-'));
  try {
    const runId = '_agent-project-scoped-review-test';
    const out = await dispatchAgentRun({
      slug: 'project-scoped-review',
      skillsDir: SKILLS,
      runId,
      logsRoot,
      project: { name: 'gitpulse', repoPath: '/x/projects/gitpulse' },
      inputs: { northStar: 'audit drift' },
    });
    assert.equal(out.slug, 'project-scoped-review');
    assert.equal(out.runId, runId);
    assert.equal(out.result.suppressed, true);
    assert.equal(out.result.costUsd, 0);

    const events = readFileSync(join(logsRoot, runId, 'events.jsonl'), 'utf8')
      .trim().split('\n').map((l) => JSON.parse(l) as Record<string, unknown>);
    assert.equal(events[0]?.event_type, 'start');
    assert.equal(events[0]?.skill, 'project-scoped-review');
    assert.ok(
      events.some((e) => e.message === 'run-agent.spawn-suppressed'),
      'emits the spawn-suppressed event under the no-spawn seam',
    );
  } finally {
    if (prior === undefined) delete process.env.FORGE_ARCHITECT_NO_SPAWN;
    else process.env.FORGE_ARCHITECT_NO_SPAWN = prior;
    rmSync(logsRoot, { recursive: true, force: true });
  }
});

test('dispatchAgentRun: rejects an unsafe runId before any I/O', async () => {
  await assert.rejects(
    () => dispatchAgentRun({ slug: 'project-scoped-review', skillsDir: SKILLS, runId: '../escape' }),
    /unsafe runId/,
  );
});

test('dispatchAgentRun: rejects an empty runId', async () => {
  await assert.rejects(
    () => dispatchAgentRun({ slug: 'project-scoped-review', skillsDir: SKILLS, runId: '' }),
    /runId is required/,
  );
});

// ---------------------------------------------------------------------------
// WIRING proof: the prompt the real spawn call receives is the one
// buildStandaloneRunPrompt assembles, nothing added on the way. Uses the
// `queryFn` test-injection seam + one-shot-clone technique of
// packages/agents/tests/integration/run-agent-spawn-capture.test.ts.
// ---------------------------------------------------------------------------

function withoutSpawnSuppressionEnv(): () => void {
  const priorNoSpawn = process.env.FORGE_ARCHITECT_NO_SPAWN;
  const priorDryBridge = process.env.FORGE_DRY_BRIDGE;
  delete process.env.FORGE_ARCHITECT_NO_SPAWN;
  delete process.env.FORGE_DRY_BRIDGE;
  return () => {
    if (priorNoSpawn === undefined) delete process.env.FORGE_ARCHITECT_NO_SPAWN;
    else process.env.FORGE_ARCHITECT_NO_SPAWN = priorNoSpawn;
    if (priorDryBridge === undefined) delete process.env.FORGE_DRY_BRIDGE;
    else process.env.FORGE_DRY_BRIDGE = priorDryBridge;
  };
}

function oneShotClone(def: AgentDefinition): AgentDefinition {
  return {
    ...def,
    runtime: { ...def.runtime, loopStrategy: 'one-shot' },
    budgets: { maxTurns: 25, maxBudgetUsd: 3.5 },
  };
}

function capturingQueryFn(captured: { value: { prompt: string; options: Record<string, unknown> } | null }): StreamQueryFn {
  return ((params: { prompt: string; options: Record<string, unknown> }) => {
    captured.value = { prompt: params.prompt, options: params.options };
    async function* gen(): AsyncGenerator<unknown> {
      yield { type: 'result', subtype: 'success', total_cost_usd: 0.01, duration_ms: 1, usage: { input_tokens: 1, output_tokens: 1 } };
    }
    return gen();
  }) as unknown as StreamQueryFn;
}

test('dispatchAgentRun WIRING: the spawned agent receives exactly the prompt buildStandaloneRunPrompt assembles', async () => {
  const restoreEnv = withoutSpawnSuppressionEnv();
  const dir = mkdtempSync(join(tmpdir(), 'agent-dispatch-prompt-wiring-'));
  try {
    const base = getDef('project-scoped-review');
    const captured: { value: { prompt: string; options: Record<string, unknown> } | null } = { value: null };

    await dispatchAgentRun({
      slug: 'project-scoped-review',
      skillsDir: SKILLS,
      runId: 'PROMPT-WIRING-TEST',
      logsRoot: join(dir, '_logs'),
      loadDefs: () => [oneShotClone(base)],
      queryFn: capturingQueryFn(captured),
    });

    assert.ok(captured.value, 'queryFn must have been invoked');
    assert.equal(captured.value!.prompt, buildStandaloneRunPrompt(oneShotClone(base), {}));
  } finally {
    rmSync(dir, { recursive: true, force: true });
    restoreEnv();
  }
});
