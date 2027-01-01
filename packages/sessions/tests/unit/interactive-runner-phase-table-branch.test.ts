/**
 * One `step: agent` phase row is one turn: the runner spawns once and lands on
 * the row's `next`.
 */
import { loadFixtureDescriptor, logger, setup } from './test-fixtures/interactive-runner-fixtures.ts';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { runInteractiveTurn } from '../../interactive-runner.ts';
import { writeSessionStatus, type QueryFn } from '../../interactive-session.ts';

test('a phase with NO doneField behaves exactly as before — a single turn, no fall-through machinery touched', async () => {
  const { forgeRoot, logsRoot, sessionDir, sessionId } = setup();
  mkdirSync(sessionDir, { recursive: true });
  writeSessionStatus(sessionDir, { session_id: sessionId, phase: 'analyzing', updated_at: new Date().toISOString() });

  const descriptor = loadFixtureDescriptor(forgeRoot, 'test-kind');
  let n = 0;
  const queryFn: QueryFn = () => {
    n += 1;
    async function* gen(): AsyncGenerator<unknown> {
      mkdirSync(join(sessionDir, 'staging'), { recursive: true });
      writeFileSync(join(sessionDir, 'staging', 'output.md'), '# staged output\n');
      yield { type: 'result', total_cost_usd: 0.01 };
    }
    return gen();
  };

  const result = await runInteractiveTurn(descriptor, { sessionId, project: 'proj', forgeRoot, logsRoot, queryFn, logger: logger(logsRoot, sessionId) });

  assert.equal(n, 1, 'a kind with no doneField/nextOnDone must spawn exactly ONE turn, as before this bead');
  assert.equal(result.phase, 'awaiting-review');
});
