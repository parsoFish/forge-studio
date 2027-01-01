/**
 * Plan approval starts exactly one architect turn, on the one dispatch road,
 * and that turn holds the session's claim slot.
 *
 * `POST /api/plan-verdict` is the one door a plan verdict comes through. Its
 * approve arm hands the session to the architect's finalize turn through the
 * host's `spawnAgentTurn` — the seam every session turn passes through — so
 * the turn is born as `agent run architect <session-id> --project <name>` and
 * its pid is written to the session's `turn.pid` before the route answers.
 * `applyPlanVerdict` carries no spawn of its own: a turn it started itself
 * would hold no slot, and a second start for the same session would not be
 * refused.
 *
 * REAL SPAWN, deliberately (`FORGE_ARCHITECT_NO_SPAWN` is cleared): a stand-in
 * `apps/forge/cli.ts` that stays alive is the architect runner, the technique
 * `architect-rerun-dispatch-in-flight.test.ts` uses.
 */

import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

import { DispatchInFlight } from '@forge/kernel';
import { spawnAgentTurn } from '../../bridge-agent-dispatch.ts';
import { startBridge } from '../../ui-bridge.ts';

const CSRF = { 'content-type': 'application/json', 'x-forge-csrf': '1' };

let forgeRoot: string;
let url: string;
let close: (() => Promise<void>) | undefined;
const livePids: number[] = [];
const savedNoSpawn = process.env.FORGE_ARCHITECT_NO_SPAWN;
const savedDryBridge = process.env.FORGE_DRY_BRIDGE;

/** A stand-in `apps/forge/cli.ts`: APPENDS one line per process born (its argv
 *  and pid), then stays alive until signalled. Appending is what lets the test
 *  count the children: a second turn would be a second line. */
function writeStubCli(root: string): void {
  mkdirSync(join(root, 'apps', 'forge'), { recursive: true });
  writeFileSync(
    join(root, 'apps', 'forge', 'cli.ts'),
    [
      "import { appendFileSync } from 'node:fs';",
      "import { join } from 'node:path';",
      "appendFileSync(join(import.meta.dirname, '..', '..', 'spawned.jsonl'), JSON.stringify({ argv: process.argv.slice(2), pid: process.pid }) + '\\n');",
      'setInterval(() => {}, 1000);',
      '',
    ].join('\n'),
  );
}

function born(): { argv: string[]; pid: number }[] {
  let raw: string;
  try { raw = readFileSync(join(forgeRoot, 'spawned.jsonl'), 'utf8'); } catch { return []; }
  return raw.split('\n').filter((l) => l.endsWith('}')).map((l) => JSON.parse(l) as { argv: string[]; pid: number });
}

async function waitFor(predicate: () => boolean, timeoutMs = 5000): Promise<void> {
  const start = performance.now();
  while (performance.now() - start < timeoutMs) {
    if (predicate()) return;
    await new Promise((r) => setTimeout(r, 25));
  }
  throw new Error('timed out waiting for condition');
}

after(async () => {
  for (const pid of livePids) {
    try { process.kill(pid, 'SIGKILL'); } catch { /* already gone */ }
  }
  if (close) await close();
  if (savedNoSpawn !== undefined) process.env.FORGE_ARCHITECT_NO_SPAWN = savedNoSpawn; else delete process.env.FORGE_ARCHITECT_NO_SPAWN;
  if (savedDryBridge !== undefined) process.env.FORGE_DRY_BRIDGE = savedDryBridge; else delete process.env.FORGE_DRY_BRIDGE;
  if (forgeRoot) rmSync(forgeRoot, { recursive: true, force: true });
});

test('plan approval (real spawn): POST /api/plan-verdict approve starts exactly one architect turn as `agent run architect`, and that turn holds the claim slot', async () => {
  forgeRoot = mkdtempSync(join(tmpdir(), 'plan-verdict-one-start-'));
  writeStubCli(forgeRoot);
  delete process.env.FORGE_ARCHITECT_NO_SPAWN;
  delete process.env.FORGE_DRY_BRIDGE;

  const sid = '2026-05-29T21-00-00';
  const dir = join(forgeRoot, '_logs', '_sessions', 'demo', '_architect', sid);
  mkdirSync(dir, { recursive: true });
  const projectDir = join(forgeRoot, 'projects', 'demo');
  mkdirSync(projectDir, { recursive: true });
  writeFileSync(
    join(dir, 'status.json'),
    JSON.stringify({
      session_id: sid, project: 'demo', project_repo_path: projectDir,
      phase: 'awaiting-verdict', round: 1, idea: 'an approved idea', updated_at: new Date().toISOString(),
    }),
  );

  ({ url, close } = await startBridge({ forgeRoot, port: 0 }));

  const approve = await fetch(`${url}/api/plan-verdict`, {
    method: 'POST', headers: CSRF, body: JSON.stringify({ project: 'demo', sessionId: sid, kind: 'approve' }),
  });
  assert.equal(approve.status, 200, `approve must be accepted, got ${approve.status}: ${await approve.text()}`);
  assert.equal(
    (JSON.parse(readFileSync(join(dir, 'status.json'), 'utf8')) as { phase: string }).phase,
    'finalizing',
    'approve hands the session to the finalize turn',
  );

  await waitFor(() => born().length > 0, 5000);
  const [turn] = born();
  livePids.push(turn!.pid);
  assert.deepEqual(
    turn!.argv,
    ['agent', 'run', 'architect', sid, '--project', 'demo'],
    `the finalize turn must be born on the one dispatch road, got argv ${JSON.stringify(turn!.argv)}`,
  );

  // The claim slot: the turn's pid is the session's turn.pid ...
  const turnPid = Number.parseInt(readFileSync(join(forgeRoot, '_logs', `_architect-${sid}`, 'turn.pid'), 'utf8').trim(), 10);
  assert.equal(turnPid, turn!.pid, 'the approve-spawned turn must be the holder named in the session\'s turn.pid');

  // ... so a second start for the same session is refused while it lives.
  assert.throws(
    () => spawnAgentTurn(forgeRoot, 'architect', 'demo', sid),
    (err: unknown) => {
      assert.ok(err instanceof DispatchInFlight, `expected a typed DispatchInFlight, got ${err}`);
      assert.equal((err as DispatchInFlight).holderPid, turn!.pid, 'the refusal must name the approve-spawned turn');
      return true;
    },
    'a second architect start while the approve-spawned turn is alive must be refused',
  );

  // Exactly one: give a stray second child the time the first one took, twice over.
  await new Promise((r) => setTimeout(r, 500));
  assert.equal(born().length, 1, `plan approval must start exactly one turn, got ${JSON.stringify(born())}`);

  process.kill(turn!.pid, 'SIGTERM');
});
