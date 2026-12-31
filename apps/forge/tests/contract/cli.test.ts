/**
 * CLI dispatch surface — S9/DEC-6 "the CLI is retired as the operator surface".
 *
 * The Studio UI bridge is the SOLE operator interaction point now. M7-5 already
 * removed the scheduler-lifecycle verbs (start/stop/pause/resume/status); S9
 * additionally retires the operator cycle-management + recovery verbs
 * (cycle · enqueue · metrics · preflight · review · report · log · demo · requeue) —
 * their replacements are the bridge routes (POST /api/runs, /api/verdict,
 * /api/recovery/:id, /api/initiatives) + the run-detail UI.
 *
 * These tests pin the trimmed surface:
 *   - every retired command hits the unknown-command path (exit 1) so a refactor
 *     can't silently re-add a dead dispatch branch,
 *   - the surviving dispatchable commands (studio lint, agent, brain) still
 *     dispatch (no "unknown command"),
 *   - `forge --help` advertises ONLY studio/studio lint/preflight, never the
 *     retired verbs nor the internal `agent run`,
 *   - `forge studio` scaffolds its own install on first launch, so no separate
 *     setup verb is needed.
 *
 * We spawn the real CLI entrypoint (the dispatch switch only exists there) and only
 * exercise commands with a fast, no-op failure path — never serve/studio
 * (long-lived or side-effecting) against this checkout.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const HOST_DIR = resolve(import.meta.dirname, '..', '..');
const CLI = join(HOST_DIR, 'cli.ts');

type Run = { status: number | null; stdout: string; stderr: string };

function runForge(args: string[], cli = CLI): Run {
  const r = spawnSync(
    process.execPath,
    ['--experimental-strip-types', cli, ...args],
    { encoding: 'utf8', timeout: 30_000 },
  );
  return { status: r.status, stdout: r.stdout ?? '', stderr: r.stderr ?? '' };
}

// M7-5 lifecycle verbs + the S9/DEC-6 retired operator cycle-management/recovery verbs,
// + `init`: the `forge studio` preflight scaffolds the install,
// + the three session-kind verbs: every agent turn starts as `forge agent run <agent-id>`.
const REMOVED = [
  'init',
  'start', 'stop', 'pause', 'resume', 'status',
  'cycle', 'enqueue', 'metrics', 'review', 'report', 'log', 'requeue',
  'architect', 'demo-builder', 'project-brain',
];

// demo + preflight are AGENT/dev tools (the developer-unifier runs `forge demo
// render` every cycle; the onboarding skill runs `forge preflight`), so they stay
// dispatchable + hidden from help — NOT retired.
const KEPT_HIDDEN = [
  { cmd: 'demo', usage: /forge demo: (subcommands|usage)/ },
  { cmd: 'preflight', usage: /forge preflight/ },
];
for (const { cmd } of KEPT_HIDDEN) {
  test(`kept (hidden): 'forge ${cmd}' still dispatches (agent/dev tool, not unknown)`, () => {
    const r = runForge([cmd]);
    assert.doesNotMatch(r.stderr, /unknown command:/, `'${cmd}' should dispatch: ${r.stderr}`);
  });
}

for (const cmd of REMOVED) {
  test(`retired: 'forge ${cmd}' hits the unknown-command path`, () => {
    const r = runForge([cmd]);
    assert.equal(r.status, 1, `expected exit 1 for retired '${cmd}', got ${r.status}`);
    assert.match(
      r.stderr,
      new RegExp(`unknown command: ${cmd}`),
      `expected "unknown command: ${cmd}" on stderr, got: ${r.stderr}`,
    );
  });
}

// Surviving dispatchable commands must NOT hit the unknown-command path. The
// argless missing-arg failure (exit 2) is a hermetic "it dispatched" signal.
test("kept: 'forge brain' (dev/CI integrity gate) still dispatches", () => {
  const r = runForge(['brain']);
  assert.doesNotMatch(r.stderr, /unknown command:/, r.stderr);
  assert.match(r.stderr, /forge brain: subcommands/);
  assert.equal(r.status, 2);
});

test("kept: 'forge instructions' still dispatches, and `compose` is its one subcommand", () => {
  const bare = runForge(['instructions']);
  assert.doesNotMatch(bare.stderr, /unknown command:/, bare.stderr);
  assert.match(bare.stderr, /^forge instructions: subcommands: compose --project <name>$/m);
  assert.equal(bare.status, 2);
  // `instructions run` is not a second road to the instructions turn: it is
  // refused with the same usage, before any session is looked up.
  const run = runForge(['instructions', 'run', 'some-session-id', '--project', '__nonexistent-project__']);
  assert.equal(run.status, 2, run.stderr);
  assert.equal(run.stderr, bare.stderr);
});

test("kept: 'forge studio lint' still dispatches", () => {
  const r = runForge(['studio', 'lint']);
  assert.doesNotMatch(r.stderr, /unknown command:/, r.stderr);
});

test('help: advertises only studio/studio lint/preflight, not the retired verbs', () => {
  const r = runForge(['--help']);
  assert.equal(r.status, 0);
  const help = r.stdout;
  // Retired verbs are gone from the operator help surface.
  for (const cmd of REMOVED) {
    assert.doesNotMatch(
      help,
      new RegExp(`forge ${cmd}\\b`),
      `help should not advertise retired 'forge ${cmd}'`,
    );
  }
  // R2-01-F3a: the agent-run path is an INTERNAL spawn target — hidden.
  assert.doesNotMatch(help, /forge agent\b/, 'agent run must be hidden from help');
  // The surviving operator surface IS advertised.
  assert.match(help, /forge studio \[/, 'help should advertise the launcher');
  assert.match(help, /forge studio lint/, 'help should advertise the studio lint gate');
  // DEC-6 retires cycle management from the CLI, not the contract check: the operator
  // runs `forge preflight <project>` directly, so it must be discoverable.
  assert.match(help, /forge preflight/, 'help should advertise the contract check');
});

// The CLI derives its root from its own location, so an empty install is a copy of the host
// directory alone. `--attach` with no bridge listening is a real launch that stops after the
// preflight (port 1 can never answer).
test('first launch: `forge studio` on an empty root creates the layout and the default config', () => {
  const root = mkdtempSync(join(tmpdir(), 'forge-first-launch-'));
  try {
    cpSync(HOST_DIR, join(root, 'apps', 'forge'), {
      recursive: true, filter: (src) => src !== join(HOST_DIR, 'tests'),
    });
    symlinkSync(resolve(HOST_DIR, '..', '..', 'node_modules'), join(root, 'node_modules'));
    const r = runForge(['studio', '--attach', '--bridge-port', '1'], join(root, 'apps', 'forge', 'cli.ts'));
    assert.equal(r.status, 1, r.stderr);
    assert.match(r.stderr, /no healthy forge bridge is listening on :1/);
    for (const dir of ['_queue/pending', '_queue/in-flight', '_queue/failed', '_worktrees', '_logs', 'projects']) {
      assert.ok(existsSync(join(root, dir)), `expected ${dir} to be created`);
    }
    assert.equal(JSON.parse(readFileSync(join(root, 'forge.config.json'), 'utf8')).projectsDir, './projects');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

/**
 * `forge agent run <agent-id> <session-id> [--project <name>]` is the ONE road
 * to a session-kind turn: `cmdAgentRun` is the parse/resolve/guard/call/print
 * skeleton, and the bridge spawns every turn through it. These tests pin its
 * fast-fail guards for each session kind by their exact text, never
 * invoking a real runner turn (same "fast no-op failure path only" discipline
 * as the rest of this file). `bespoke` marks the kinds with a row in
 * `SESSION_KIND_RUNNERS`: only that road resolves a project root before the
 * turn, so only it has a 'project root not found' refusal. project-brain runs
 * on the generic turn runner, whose sessions live under the logs root.
 */
const AGENT_IDS = [
  { agentId: 'architect', requiresProject: false, bespoke: true },
  { agentId: 'instructions', requiresProject: true, bespoke: true },
  { agentId: 'demo-builder', requiresProject: true, bespoke: true },
  { agentId: 'project-brain', requiresProject: true, bespoke: false },
];

test("kept: 'forge agent' (generic runner path) still dispatches", () => {
  const r = runForge(['agent']);
  assert.doesNotMatch(r.stderr, /unknown command:/, r.stderr);
  assert.match(r.stderr, /forge agent: subcommands/);
  assert.equal(r.status, 2);
});

for (const { agentId, requiresProject, bespoke } of AGENT_IDS) {
  test(`agent run ${agentId}: missing <session-id> → usage naming 'agent run ${agentId}' + exit 2`, () => {
    const r = runForge(['agent', 'run', agentId]);
    assert.equal(r.status, 2, r.stderr);
    assert.match(
      r.stderr,
      new RegExp(`^Usage: forge agent run ${agentId} <session-id> ${requiresProject ? '--project <name>' : '\\[--project <name>\\]'}$`, 'm'),
    );
    assert.doesNotMatch(r.stderr, /unknown agent-id/);
  });

  if (!bespoke) continue;
  test(`agent run ${agentId}: nonexistent --project → 'project root not found' + exit 2`, () => {
    const r = runForge(['agent', 'run', agentId, 'some-session-id', '--project', '__r2-01-f3a-nonexistent-project__']);
    assert.equal(r.status, 2, r.stderr);
    assert.match(r.stderr, new RegExp(`^forge agent run ${agentId}: project root not found: .*__r2-01-f3a-nonexistent-project__$`, 'm'));
  });
}

for (const { agentId } of AGENT_IDS.filter((v) => v.requiresProject)) {
  test(`agent run ${agentId}: missing --project → usage requiring it + exit 2`, () => {
    const r = runForge(['agent', 'run', agentId, 'some-session-id']);
    assert.equal(r.status, 2, r.stderr);
    assert.match(r.stderr, new RegExp(`^Usage: forge agent run ${agentId} <session-id> --project <name>$`, 'm'));
  });
}

test('agent run architect: --project omitted falls back to auto-discovery, and a session no project holds fast-fails', () => {
  const r = runForge(['agent', 'run', 'architect', '__r2-01-f3a-nonexistent-session__']);
  assert.equal(r.status, 2, r.stderr);
  assert.match(
    r.stderr,
    /^forge agent run architect: no project found containing session __r2-01-f3a-nonexistent-session__\. Pass --project <name> to disambiguate\.$/m,
  );
});

test('agent run: unknown agent-id → clear error + exit 2', () => {
  const r = runForge(['agent', 'run', 'not-a-real-agent-id', 'some-session-id']);
  assert.equal(r.status, 2);
  assert.match(r.stderr, /unknown agent-id/);
});

test('agent run: missing <agent-id> → clear error + exit 2', () => {
  const r = runForge(['agent', 'run']);
  assert.equal(r.status, 2);
  assert.match(r.stderr, /unknown agent-id/);
});
