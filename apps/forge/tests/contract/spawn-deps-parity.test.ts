/**
 * STRUCTURAL CONTROL for the G1 P1: every agent the bridge can spawn reaches
 * `cmdAgentRun` WITH the dispatch deps.
 *
 * The defect this closes was not a typo, it was a class. The bridge used to
 * spawn four of its session kinds through a verb of their own, and each verb's
 * delegate called `cmdAgentRun(argv, FORGE_ROOT)` with the third argument
 * omitted. Only architect consumed `manifestPorts`, so only architect failed —
 * `POST /api/architect/start` always took the unwired entry and
 * `architect-ports.ts` refused. The other three were the same defect waiting
 * for a consumer.
 *
 * There is one road now: the bridge spawns every agent as `agent run <id>`,
 * so the `case 'agent'` arm is the only place the deps can be dropped, and
 * every key of `SPAWN_AGENT_SPECS` has to be an id that arm resolves.
 *
 * WHY EVERY EXISTING TEST PASSED. `architect-runner-integration` builds the
 * turn and hands it the ports directly, so no test ever drove the argv path the
 * bridge actually spawns. A behavioural test of the architect turn cannot see
 * this; only a test of the WIRING can, which is why the first test reads the
 * source.
 *
 * Both tests run over the SPAWN SPECS rather than a hand-written list of ids,
 * so a spawnable agent added tomorrow is covered without editing this file.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

import { FORGE_ROOT } from '@forge/kernel';
import { SPAWN_AGENT_SPECS } from '../../bridge-agent-dispatch.ts';

// The CLI's verbs live in cli.ts and in the cli-*.ts modules split out of it,
// so the arm is searched across all of them.
const CLI_DIR = join(FORGE_ROOT, 'apps', 'forge');
const CLI_SRC = readdirSync(CLI_DIR)
  .filter((f) => f === 'cli.ts' || /^cli-[\w-]+\.ts$/.test(f))
  .sort()
  .map((f) => readFileSync(join(CLI_DIR, f), 'utf8'))
  .join('\n');
const DEPS_SRC = readFileSync(join(FORGE_ROOT, 'apps', 'forge', 'session-kind-deps.ts'), 'utf8');

/** The `case 'agent'` arm forwarding the shared deps object to `cmdAgent`. */
const AGENT_ARM_WITH_DEPS = /case .agent.:\s*\n\s*return await cmdAgent\([^;]*AGENT_DISPATCH_DEPS\)/;

test('every SPAWN_AGENT_SPECS entry reaches cmdAgentRun WITH the dispatch deps', () => {
  const ids = Object.keys(SPAWN_AGENT_SPECS);
  assert.ok(ids.length > 0, 'the spawn table must not be empty');
  assert.match(CLI_SRC, AGENT_ARM_WITH_DEPS,
    `the 'agent' dispatch arm must forward AGENT_DISPATCH_DEPS (needed by ${ids.join(', ')})`);
});

test('every SPAWN_AGENT_SPECS key is an agent-id `forge agent run` resolves', () => {
  // The bridge spawns `agent run <key> <session-id> --project <name>`. A key the
  // CLI does not know would be born, print "unknown agent-id" to a stderr.log
  // nobody is watching, and exit: a session stuck in its working phase.
  const unknown: string[] = [];
  for (const id of Object.keys(SPAWN_AGENT_SPECS)) {
    const r = spawnSync(
      process.execPath,
      ['--experimental-strip-types', join(CLI_DIR, 'cli.ts'), 'agent', 'run', id],
      { encoding: 'utf8', timeout: 30_000 },
    );
    assert.equal(r.status, 2, `${id}: a call with no <session-id> must stop at the usage guard, got ${r.status}: ${r.stderr}`);
    assert.match(r.stderr, new RegExp(`forge agent run ${id}\\b`), `${id}: the usage must name the road it came in on, got: ${r.stderr}`);
    if (/unknown agent-id/.test(r.stderr)) unknown.push(id);
  }
  assert.deepEqual(unknown, [], 'these spawnable agents are not ids `forge agent run` resolves');
});

test('CONTROL: the assertion REJECTS an arm that drops the deps', () => {
  // The same check against an arm with the deps argument omitted. If this
  // control passes silently, the first test cannot tell a wired arm from an
  // unwired one.
  const unwired = "    case 'agent':\n      return await cmdAgent(args.slice(1), FORGE_ROOT);";
  assert.ok(!AGENT_ARM_WITH_DEPS.test(unwired),
    'an arm omitting the deps argument must NOT satisfy the parity check');
  const wired = "    case 'agent':\n      return await cmdAgent(args.slice(1), FORGE_ROOT, AGENT_DISPATCH_DEPS);";
  assert.ok(AGENT_ARM_WITH_DEPS.test(wired), 'and the wired arm must satisfy it');
});

test('the deps object is defined ONCE, so the arms cannot drift apart', () => {
  // It lives beside the ports it carries (`session-kind-deps.ts`), not in the
  // CLI: the CLI is at its 999-line ceiling and a definition there would have
  // to be paid for in prose someone later trims.
  const defs = (CLI_SRC + DEPS_SRC).match(/^export const AGENT_DISPATCH_DEPS\b/gm) ?? [];
  assert.equal(defs.length, 1,
    'AGENT_DISPATCH_DEPS must have exactly one definition — two would let two callers of cmdAgentRun be ' +
    'wired differently again, which is the defect this file exists to close.');
});
