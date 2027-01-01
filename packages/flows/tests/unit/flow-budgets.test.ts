/**
 * Tests for packages/flows/flow-budgets.ts (SPEC §2, M3-3).
 *
 * All three budget classes are tested with injected clocks / fake streams.
 * No filesystem, no SDK calls.
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import {
  CostTracker,
  CostCeilingError,
} from '../../flow-budgets.ts';
import type { EventLogEntry } from '@forge/kernel';

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/**
 * Minimal cost-bearing EventLogEntry on a phase that never emits `iteration`
 * (`orchestrator`) — under the event-cost.ts restatement rule, an unlatched
 * phase has EVERY event counted, so feeding one of these per `addCost(N)`
 * call keeps each case's arithmetic identical to the old API.
 */
let costEventSeq = 0;
function costEvent(costUsd: number): EventLogEntry {
  costEventSeq += 1;
  return {
    event_id: `cost-evt-${costEventSeq}`,
    cycle_id: 'test-cycle',
    initiative_id: 'x',
    phase: 'orchestrator',
    skill: 'flow-budgets.test',
    event_type: 'end',
    input_refs: [],
    output_refs: [],
    cost_usd: costUsd,
    started_at: new Date(0).toISOString(),
  };
}

/** Minimal EventLogger spy */
function makeLogger() {
  const events: Array<{ message?: string; metadata?: Record<string, unknown> }> = [];
  return {
    events,
    logFilePath: '/tmp/test.jsonl',
    cycleId: 'test-cycle',
    emit(partial: unknown) {
      events.push(partial as { message?: string; metadata?: Record<string, unknown> });
      return { event_id: `evt-${events.length}` };
    },
  };
}

// ---------------------------------------------------------------------------
// CostTracker tests
// ---------------------------------------------------------------------------

describe('CostTracker', () => {
  it('emits no events when cost stays below 70%', () => {
    const logger = makeLogger();
    const tracker = new CostTracker({ ceilingUsd: 10, initiativeId: 'x', logger: logger as never });

    tracker.noteEvent(costEvent(5)); // 50% — no event
    assert.strictEqual(logger.events.length, 0);
  });

  it('emits exactly ONE cost-warn when crossing 70%', () => {
    const logger = makeLogger();
    const tracker = new CostTracker({ ceilingUsd: 10, initiativeId: 'x', logger: logger as never });

    tracker.noteEvent(costEvent(6)); // 60% — no warn yet
    assert.strictEqual(logger.events.filter(e => e.message === 'flow.cost-warn').length, 0);

    tracker.noteEvent(costEvent(1.5)); // 75% — crosses 70% → ONE warn
    assert.strictEqual(logger.events.filter(e => e.message === 'flow.cost-warn').length, 1);

    tracker.noteEvent(costEvent(1)); // 85% — still only one warn
    assert.strictEqual(logger.events.filter(e => e.message === 'flow.cost-warn').length, 1);
  });

  it('cost-warn event carries correct metadata', () => {
    const logger = makeLogger();
    const tracker = new CostTracker({ ceilingUsd: 10, initiativeId: 'x', logger: logger as never });

    tracker.noteEvent(costEvent(7.5)); // 75%

    const warn = logger.events.find(e => e.message === 'flow.cost-warn');
    assert.ok(warn, 'warn event must be emitted');
    assert.ok(typeof warn.metadata?.spentUsd === 'number');
    assert.ok(typeof warn.metadata?.ceilingUsd === 'number');
    assert.ok(typeof warn.metadata?.pct === 'number');
    assert.ok((warn.metadata?.pct as number) >= 70);
  });

  it('checkCeiling() returns false when under ceiling', () => {
    const logger = makeLogger();
    const tracker = new CostTracker({ ceilingUsd: 10, initiativeId: 'x', logger: logger as never });
    tracker.noteEvent(costEvent(9)); // 90%
    assert.strictEqual(tracker.checkCeiling(), false);
  });

  it('checkCeiling() emits cost-ceiling-stop and returns true when at/over ceiling', () => {
    const logger = makeLogger();
    const tracker = new CostTracker({ ceilingUsd: 10, initiativeId: 'x', logger: logger as never });

    tracker.noteEvent(costEvent(10)); // 100%

    const stopped = tracker.checkCeiling();
    assert.strictEqual(stopped, true);

    const stopEvt = logger.events.find(e => e.message === 'flow.cost-ceiling-stop');
    assert.ok(stopEvt, 'cost-ceiling-stop event must be emitted');
    assert.ok(typeof stopEvt.metadata?.spentUsd === 'number');
    assert.ok(typeof stopEvt.metadata?.ceilingUsd === 'number');
  });

  it('checkCeiling() after exceeding ceiling throws CostCeilingError', () => {
    const logger = makeLogger();
    const tracker = new CostTracker({ ceilingUsd: 10, initiativeId: 'x', logger: logger as never });
    tracker.noteEvent(costEvent(11)); // over ceiling

    assert.throws(() => {
      tracker.checkCeiling({ throw: true });
    }, CostCeilingError);
  });

  it('no enforcement when ceilingUsd is 0 or absent', () => {
    const logger = makeLogger();
    const tracker = new CostTracker({ ceilingUsd: 0, initiativeId: 'x', logger: logger as never });

    tracker.noteEvent(costEvent(1000));
    const stopped = tracker.checkCeiling();
    assert.strictEqual(stopped, false);
    assert.strictEqual(logger.events.filter(e => e.message === 'flow.cost-warn').length, 0);
  });

  it('EQUIVALENCE: forge-cycle config (costCeilingUsd:25) with $5 spend is unaffected', () => {
    // Simulates a run well under the 25 USD ceiling — no events must fire
    const logger = makeLogger();
    const tracker = new CostTracker({ ceilingUsd: 25, initiativeId: 'forge-cycle-init', logger: logger as never });

    tracker.noteEvent(costEvent(5)); // $5 = 20% of $25 — no warn, no stop
    assert.strictEqual(logger.events.length, 0);
    assert.strictEqual(tracker.checkCeiling(), false);
  });
});
