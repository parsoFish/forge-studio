/**
 * `cmdAgentRun` hands `deps.sessionKind` to the generic turn runner.
 *
 * A session kind with a `turnSpec` has no runner of its own: `forge agent run
 * <kind>` walks its row with `runInteractiveTurn`. What the row cannot say
 * arrives as ports on `AgentDispatchDeps.sessionKind`, bound in
 * `apps/forge/session-kind-deps.ts` because that is the one place allowed to
 * import them, and `runTurnSpecAgent` (apps/forge/agent-run.ts) spreads the
 * object into the runner's ctx. The one port the generic turn reads is
 * `turnPlan`: project-brain's analyze turn gets its working directory (the
 * project repo) and its prompt from it. Drop the spread and that turn runs in
 * the session directory with the generic prompt and reads nothing of the
 * project, while
 * `apps/forge/tests/contract/project-brain-turn-plan-wiring.test.ts` stays
 * green: it spreads the deps into `runInteractiveTurn` itself.
 *
 * So this proves the FORWARDING half only, through the real cmdAgentRun ->
 * runTurnSpecAgent -> runInteractiveTurn -> runAgentStyleStep chain, with a
 * fake plan and a fake SDK query. Both ride `deps.sessionKind` (`queryFn` is
 * the runner's own test seam on the same ctx), so nothing is spawned.
 *
 * Checked by replacing `...(deps?.sessionKind ?? {})` in runTurnSpecAgent
 * with nothing: the plan is never asked and this test fails.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import {
  run,
  withCwd,
  TURN_PLAN_ID,
  setupTurnPlanFixture,
} from '../test-fixtures/interactive-runner-log-observer.ts';

// `deps.sessionKind` is opaque at this layer (AgentDispatchDeps's own doc):
// the shapes are mirrored structurally, not imported from @forge/sessions.
type PlanArgs = { descriptor: { id: string }; sessionId: string; forgeRoot: string; logsRoot: string };
type QueryParams = { prompt: unknown; options?: { cwd?: unknown } };

const PLAN_PROMPT = 'PLAN-PROMPT-7c1e: read the project repo and stage what you find.';

test('a turn plan on deps.sessionKind is reachable end-to-end: cmdAgentRun forwards it into runInteractiveTurn, and the agent starts in the plan\'s cwd with the plan\'s prompt', async () => {
  const fx = setupTurnPlanFixture();
  try {
    const planCalls: { kind: string; sessionId: string; forgeRoot: string; logsRoot: string }[] = [];
    const spawns: { prompt: unknown; cwd: unknown }[] = [];
    const turnPlan = (args: PlanArgs) => {
      planCalls.push({ kind: args.descriptor.id, sessionId: args.sessionId, forgeRoot: args.forgeRoot, logsRoot: args.logsRoot });
      return { cwd: fx.projectRoot, prompt: PLAN_PROMPT };
    };
    const queryFn = (params: QueryParams) => {
      spawns.push({ prompt: params.prompt, cwd: params.options?.cwd });
      async function* gen(): AsyncGenerator<unknown> {
        yield { type: 'result', total_cost_usd: 0 };
      }
      return gen();
    };

    const r = await withCwd(fx.forgeRoot, () => run(
      [TURN_PLAN_ID, fx.sessionId, '--project', fx.projectArg],
      fx.forgeRoot,
      { sessionKind: { turnPlan, queryFn } },
    ));

    assert.equal(r.exitCode, null, `expected the agent turn to succeed — got exit(${r.exitCode}), stderr: ${r.err}`);
    assert.deepEqual(
      planCalls,
      [{ kind: TURN_PLAN_ID, sessionId: fx.sessionId, forgeRoot: fx.forgeRoot, logsRoot: join(fx.forgeRoot, '_logs') }],
      'the injected turnPlan must be asked exactly once, for this kind and this session',
    );
    assert.deepEqual(
      spawns,
      [{ prompt: PLAN_PROMPT, cwd: fx.projectRoot }],
      'the agent must start where the plan says, with the prompt the plan wrote — not in the session dir with the generic prompt',
    );
    const status = JSON.parse(readFileSync(join(fx.sessionDir, 'status.json'), 'utf8')) as { phase?: string };
    assert.equal(status.phase, 'awaiting-review', 'the turn ran to its declared next phase');
  } finally {
    rmSync(fx.forgeRoot, { recursive: true, force: true });
  }
});
