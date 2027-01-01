/**
 * The head of a generic agent turn's prompt is the agent's WHOLE SKILL.md.
 *
 * `runAgentStyleStep` (interactive-agent-step.ts) reads
 * `skills/<descriptor.agent>/SKILL.md` and hands the file to
 * `buildTurnPrompt` unless `ctx.turnPlan` answers with a prompt of its own.
 * The shipped authoring, project-brain (curate) and kb-cleanup kinds all take
 * that road, so a read that returned nothing would start their agents with no
 * instructions and every test that only counts files would stay green.
 *
 * Proven against the REAL `skills/instructions-creator/SKILL.md`, which has
 * more than one turn section: text of two different sections must both reach
 * the model. The test keeps the name it had when a second seam (`ctx.turnId`,
 * a per-turn section selector no caller bound) sat beside it; that seam is
 * gone and this is the behaviour that was left.
 */
import { loadFixtureDescriptor, logger, setup } from './test-fixtures/interactive-runner-fixtures.ts';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { runInteractiveTurn } from '../../interactive-runner.ts';
import { writeSessionStatus, type QueryFn } from '../../interactive-session.ts';

type Status = { session_id: string; phase: string; updated_at: string };

function captureQueryFn(): { queryFn: QueryFn; captured: () => { prompt: string } | undefined } {
  let captured: { prompt: string } | undefined;
  const queryFn: QueryFn = (params) => {
    captured = params;
    async function* gen(): AsyncGenerator<unknown> {
      yield { type: 'result', total_cost_usd: 0.01 };
    }
    return gen();
  };
  return { queryFn, captured: () => captured };
}

test('ctx.turnId ABSENT keeps the unchanged whole-SKILL.md read (both turn sections\' text present)', async () => {
  const { forgeRoot, logsRoot } = setup();
  const sessionId = '2026-09-25T00-00-02';
  const sessionDir = join(logsRoot, '_sessions', 'proj', '_interactivetest-turnid', sessionId);
  mkdirSync(sessionDir, { recursive: true });
  writeSessionStatus<Status>(sessionDir, { session_id: sessionId, phase: 'analyzing', updated_at: new Date().toISOString() });

  const descriptor = loadFixtureDescriptor(forgeRoot, 'test-kind-turnid');
  const { queryFn, captured } = captureQueryFn();

  await runInteractiveTurn(descriptor, { sessionId, project: 'proj', forgeRoot, logsRoot, queryFn, logger: logger(logsRoot, sessionId) });

  assert.ok(captured(), 'queryFn must have been invoked');
  assert.ok(captured()!.prompt.includes('You are UPDATING the existing AGENTS.md'), 'whole-file read must still include the edit section');
  assert.ok(captured()!.prompt.includes('## Your task this turn: draft AGENTS.md'), 'whole-file read must still include the draft section');
});
