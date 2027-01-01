/**
 * `Run.trigger` provenance (run-model.ts `deriveTrigger`).
 *
 * A merged dispatch runs inline within the SAME initiative, so the trigger a
 * run fired is derived from its own `finalize.trigger-firing` event — never
 * stored, never authored. A run that fired none exposes no `trigger` member.
 *
 * RUN: node --test --experimental-strip-types packages/flows/tests/integration/trigger-provenance.test.ts
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { aggregateRun } from '../../run-model.ts';
import { normalizeProjectId } from '@forge/kernel';

// ---------------------------------------------------------------------------
// Fixture helpers
// ---------------------------------------------------------------------------

function makeTmp(): string {
  return mkdtempSync(join(tmpdir(), 'trigger-provenance-test-'));
}

function cleanup(dir: string): void {
  rmSync(dir, { recursive: true, force: true });
}

/** Write a minimal valid manifest markdown with the given fields (mirrors run-model.test.ts). */
function writeManifestFixture(dir: string, state: string, initId: string, extra: Record<string, unknown> = {}): string {
  const queueDir = join(dir, '_queue', state);
  mkdirSync(queueDir, { recursive: true });
  const fields: Record<string, unknown> = {
    initiative_id: initId,
    project: 'test-project',
    project_repo_path: '/tmp/test',
    created_at: '2026-01-01T00:00:00Z',
    iteration_budget: 10,
    cost_budget_usd: 5,
    class: 'code',
    phase: state,
    origin: 'architect',
    ...extra,
  };
  let frontmatter = '---\n';
  for (const [k, v] of Object.entries(fields)) {
    if (v === undefined || v === null) continue;
    if (typeof v === 'string') {
      frontmatter += `${k}: '${v}'\n`;
    } else {
      frontmatter += `${k}: ${JSON.stringify(v)}\n`;
    }
  }
  frontmatter += '---\n\n## Body\n\nTest initiative.\n';
  const manifestPath = join(queueDir, `${initId}.md`);
  writeFileSync(manifestPath, frontmatter);
  return manifestPath;
}

/** Write a minimal events.jsonl at _logs/<cycleId>/events.jsonl (mirrors run-model.test.ts). */
function writeCycleLog(root: string, cycleId: string, lines: object[]): void {
  const logDir = join(root, '_logs', cycleId);
  mkdirSync(logDir, { recursive: true });
  writeFileSync(join(logDir, 'events.jsonl'), lines.map((l) => JSON.stringify(l)).join('\n') + '\n');
}

/** A minimal event for a phase start/end (mirrors run-model.test.ts's ev()). */
function ev(phase: string, event_type: string, msg?: string, meta?: Record<string, unknown>, extra: Record<string, unknown> = {}): object {
  return {
    event_id: `EV_${Math.random().toString(36).slice(2)}`,
    cycle_id: 'synthetic',
    initiative_id: 'INIT-2026-01-01-test',
    phase,
    skill: phase,
    event_type,
    input_refs: [],
    output_refs: [],
    started_at: new Date().toISOString(),
    ...(msg !== undefined ? { message: msg } : {}),
    ...(meta !== undefined ? { metadata: meta } : {}),
    ...extra,
  };
}

// ---------------------------------------------------------------------------
// The trigger a run fired
// ---------------------------------------------------------------------------

test('trigger.kind === "merged" for a run whose own log carries the real finalize.trigger-firing event', () => {
  const root = makeTmp();
  try {
    const initId = 'INIT-2026-01-01-merged';
    const cycleId = '2026-01-01T00-00-00_INIT-2026-01-01-merged';
    const manifestPath = writeManifestFixture(root, 'done', initId, { cycle_id: cycleId, flow_id: 'forge-develop', project: 'test-project' });
    writeCycleLog(root, cycleId, [
      ev('orchestrator', 'start', 'cycle.start', { origin: 'architect' }),
      // The event shape finalize-merged.ts's onFire callback emits.
      ev('orchestrator', 'log', 'finalize.trigger-firing', {
        on: 'merged',
        target: { kind: 'agent', ref: 'reflector' },
        source_flow: 'forge-develop',
      }),
      ev('orchestrator', 'end', 'cycle.end', { status: 'done' }),
    ]);
    const run = aggregateRun({ root, queueState: 'done', manifestPath, nowMs: Date.now() });
    assert.equal(run.trigger?.kind, 'merged', `expected trigger.kind 'merged', got ${JSON.stringify(run.trigger)}`);
  } finally {
    cleanup(root);
  }
});

test('merged: trigger.source is the declaring flow and trigger.scope is the run\'s own project, null when the manifest names none', () => {
  const root = makeTmp();
  try {
    const firing = ev('orchestrator', 'log', 'finalize.trigger-firing', {
      on: 'merged',
      target: { kind: 'agent', ref: 'reflector' },
      source_flow: 'forge-develop',
    });
    const scopedId = 'INIT-2026-01-01-merged-scoped';
    const scopedCycle = `2026-01-01T00-00-00_${scopedId}`;
    const scopedPath = writeManifestFixture(root, 'done', scopedId, { cycle_id: scopedCycle, flow_id: 'forge-develop', project: 'My_Project' });
    writeCycleLog(root, scopedCycle, [ev('orchestrator', 'start', 'cycle.start', { origin: 'architect' }), firing]);
    const scoped = aggregateRun({ root, queueState: 'done', manifestPath: scopedPath, nowMs: Date.now() });
    assert.deepEqual(scoped.trigger, { kind: 'merged', source: 'forge-develop', scope: normalizeProjectId('My_Project') });

    const bareId = 'INIT-2026-01-01-merged-no-project';
    const bareCycle = `2026-01-01T00-00-00_${bareId}`;
    const barePath = writeManifestFixture(root, 'done', bareId, { cycle_id: bareCycle, flow_id: 'forge-develop', project: '' });
    writeCycleLog(root, bareCycle, [ev('orchestrator', 'start', 'cycle.start', { origin: 'architect' }), firing]);
    const bare = aggregateRun({ root, queueState: 'done', manifestPath: barePath, nowMs: Date.now() });
    assert.equal(bare.trigger?.scope, null, 'no project on the manifest is reported as null, never a fabricated default');
  } finally {
    cleanup(root);
  }
});

// ---------------------------------------------------------------------------
// No provenance: no fabricated default
// ---------------------------------------------------------------------------

test('a plain architect-originated run (no trigger provenance) exposes trigger as absent, and is still a valid Run', () => {
  const root = makeTmp();
  try {
    // Path 1: buildRun (a real, executed run with events).
    const initId = 'INIT-2026-01-01-no-trigger';
    const cycleId = '2026-01-01T00-00-00_INIT-2026-01-01-no-trigger';
    const manifestPath = writeManifestFixture(root, 'done', initId, { cycle_id: cycleId, flow_id: 'forge-develop' });
    writeCycleLog(root, cycleId, [
      ev('orchestrator', 'start', 'cycle.start', { origin: 'architect' }),
      ev('architect', 'start'), ev('architect', 'end'),
      ev('orchestrator', 'end', 'cycle.end', { status: 'done' }),
    ]);
    const run = aggregateRun({ root, queueState: 'done', manifestPath, nowMs: Date.now() });
    assert.equal(run.trigger, undefined, `expected NO trigger member (a fabricated default would fail this), got ${JSON.stringify(run.trigger)}`);
    assert.equal('trigger' in run, false, 'trigger key must not even be present (not merely undefined-valued)');
    // Still a valid Run — sanity on the surrounding shape.
    assert.equal(run.id, cycleId);
    assert.equal(run.status, 'complete');
    assert.equal(run.origin, 'architect');

    // Path 2: makePlannedRun (a pre-run, pending manifest — a different code
    // branch than buildRun; both independently carry the "no fabricated
    // default" obligation).
    const plannedId = 'INIT-2026-01-01-no-trigger-planned';
    const plannedPath = writeManifestFixture(root, 'pending', plannedId);
    const plannedRun = aggregateRun({ root, queueState: 'pending', manifestPath: plannedPath, nowMs: Date.now() });
    assert.equal(plannedRun.status, 'planned');
    assert.equal(plannedRun.trigger, undefined, `expected NO trigger member on a planned run either, got ${JSON.stringify(plannedRun.trigger)}`);
    assert.equal('trigger' in plannedRun, false);
  } finally {
    cleanup(root);
  }
});

// ---------------------------------------------------------------------------
// origin: 'triggered' survives the run model, never coerced to 'architect'
// ---------------------------------------------------------------------------

test('a manifest with origin: "triggered" is reported as origin "triggered", not silently coerced to "architect"', () => {
  const root = makeTmp();
  try {
    // Path 1: buildRun — origin resolution prefers the cycle.start event's
    // metadata.origin (findOrigin) over manifest.origin; set both so either
    // resolution strategy is pinned.
    const initId = 'INIT-2026-01-01-triggered-origin';
    const cycleId = '2026-01-01T00-00-00_INIT-2026-01-01-triggered-origin';
    const manifestPath = writeManifestFixture(root, 'done', initId, {
      cycle_id: cycleId,
      flow_id: 'forge-develop',
      origin: 'triggered',
    });
    writeCycleLog(root, cycleId, [
      ev('orchestrator', 'start', 'cycle.start', { origin: 'triggered' }),
      ev('orchestrator', 'end', 'cycle.end', { status: 'done' }),
    ]);
    const run = aggregateRun({ root, queueState: 'done', manifestPath, nowMs: Date.now() });
    assert.equal(
      run.origin,
      'triggered',
      `today VALID_ORIGINS silently coerces this to 'architect' — a triggered run must stay honestly distinguishable from an architect run; got ${run.origin}`,
    );

    // Path 2: makePlannedRun — origin read straight off manifest frontmatter,
    // no events at all.
    const plannedId = 'INIT-2026-01-01-triggered-origin-planned';
    const plannedPath = writeManifestFixture(root, 'pending', plannedId, { origin: 'triggered' });
    const plannedRun = aggregateRun({ root, queueState: 'pending', manifestPath: plannedPath, nowMs: Date.now() });
    assert.equal(
      plannedRun.origin,
      'triggered',
      `makePlannedRun's independent VALID_ORIGINS check has the SAME bug — got ${plannedRun.origin}`,
    );
  } finally {
    cleanup(root);
  }
});
