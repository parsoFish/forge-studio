/**
 * R4-19-F2 — THE CONSTRAINT TEST (dispatch-table half). SPEC §5's entire reason
 * for existing: a new interactive session kind is authored as turnSpec DATA
 * riding the EXISTING generic `runInteractiveTurn` spine — NEVER a new
 * orchestrator runner, NEVER a new row in the bespoke dispatch table
 * `cmdAgentRun` consults (`SESSION_KIND_RUNNERS`). Asserted against the REAL
 * table and its REAL source file, not a fixture or a hand-built registry
 * snapshot — this is the test that kills a "just add a fifth runner"
 * implementation, the exact per-kind re-invention SPEC §5 dissolves.
 *
 * It lives in the assembly's tests because the constraint is about what the
 * CLI verb dispatches to. The sibling `FINALIZER_IDS` check is in
 * `packages/sessions/tests/contract/session-kinds-panel.test.ts`.
 *
 * This check is ALREADY TRUE today (GREEN, not RED) — a regression ratchet
 * pinning an invariant a correct kb-cleanup implementation must never
 * violate, not a not-yet-built capability.
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { FORGE_ROOT } from '@forge/kernel';
import { SESSION_KIND_RUNNERS } from '@forge/sessions';

describe('R4-19-F2 — the constraint: no new orchestrator runner for kb-cleanup', () => {
  it('the bespoke dispatch table gains NO "kb-cleanup" key — the session rides the existing turnSpec dispatch fork in cmdAgentRun, not a new bespoke runner', () => {
    assert.ok(Object.keys(SESSION_KIND_RUNNERS).length > 0, 'arrange: the bespoke dispatch table must load with its rows');
    assert.ok(
      !Object.prototype.hasOwnProperty.call(SESSION_KIND_RUNNERS, 'kb-cleanup'),
      `SESSION_KIND_RUNNERS must not gain a "kb-cleanup" entry — got keys: ${Object.keys(SESSION_KIND_RUNNERS).join(', ')}. A turnSpec-bearing descriptor is dispatched by cmdAgentRun's SPEC §5 fork BEFORE the bespoke table is ever consulted (apps/forge/agent-run.ts); adding a key here re-opens the exact per-runner cap park SPEC §5.`,
    );
    // Belt-and-suspenders grep on the real source TEXT of both files a runner
    // row could be declared in (not just the imported object's own keys) —
    // catches a "kb-cleanup" entry added under a shape the plain object-key
    // check above might not observe (e.g. a computed-key assignment appended
    // after the object literal).
    for (const rel of ['apps/forge/agent-run.ts', 'packages/sessions/kinds/registry.ts']) {
      assert.doesNotMatch(
        readFileSync(join(FORGE_ROOT, rel), 'utf8'),
        /['"]kb-cleanup['"]\s*:/,
        `the real ${rel} source text must not declare a "kb-cleanup" key anywhere`,
      );
    }
  });
});
