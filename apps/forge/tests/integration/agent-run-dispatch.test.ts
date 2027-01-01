/**
 * Tests for `cmdAgentDispatch` (R2-01-F3) — the `forge agent dispatch <slug>`
 * generic-run CLI the bridge spawns detached. Arg parsing + the no-spawn-seam
 * happy path; `process.exit` + console are stubbed so exit codes are asserted
 * without tearing down the test runner.
 */

import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

import { cmdAgentDispatch } from '../../agent-dispatch-cmd.ts';
import { FORGE_ROOT } from '@forge/kernel';

const ROOT = FORGE_ROOT;

// Bead forge-8vfn.5.64 — ONE hermetic `forgeRoot` for the whole file, so
// nothing below ever plants into the live repository tree (`node --test`
// runs test files concurrently; a real `<ROOT>/projects/…` or `<ROOT>/
// _logs/…` write races every other scanner reading the tree at that
// moment). It contains exactly what `cmdAgentDispatch`'s dispatch path
// needs:
//   - `skills/` — SYMLINKED from the real tree (a READ-only reference, the
//     same established pattern the AT-D7-9/c6h fixtures below already use
//     for their own separate `configForgeRoot`s). `dispatch()`'s
//     `skillsDir(forgeRoot)` -> `listAgentDefinitions` needs a real skills
//     tree to find "project-scoped-review" (or any other real slug the
//     tests below dispatch) at all.
//   - `projects/` — pre-created empty (so the "unknown --project" test sees
//     it regardless of test order).
//   - `_logs/_sessions/` — `makeSessionDirFixture` plants each test's session
//     dir here, in the exact shape the ONE real caller (`POST /api/studio/
//     onboarding/start`) builds: `<logsRoot>/_sessions/<project>/_onboarding/
//     <sessionId>` (apps/forge/ui-bridge.ts) — never inside the project.
//   - `_logs/` — where `cmdAgentDispatch` itself writes its own run log
//     (`createLogger` self-creates the directory on first write).
const FIXTURE_FORGE_ROOT = mkdtempSync(join(tmpdir(), 'agent-run-dispatch-forgeroot-'));
symlinkSync(join(ROOT, 'skills'), join(FIXTURE_FORGE_ROOT, 'skills'), 'dir');
mkdirSync(join(FIXTURE_FORGE_ROOT, 'projects'), { recursive: true });

after(() => {
  rmSync(FIXTURE_FORGE_ROOT, { recursive: true, force: true });
});

// `forgeRoot` defaults to `FIXTURE_FORGE_ROOT` above — every pre-existing
// call site in this file that omits the second argument gets it via this
// default, so none of them ever touch the live repository tree. AT-D7-9
// (pin 6 fixture fix, below) and the two bead forge-c6h tests are the
// callers that pass a DIFFERENT, self-contained `forgeRoot` explicitly
// (their own `configForgeRoot`), instead of relying on a `process.chdir`
// side effect this helper never actually consulted.
async function run(args: string[], forgeRoot: string = FIXTURE_FORGE_ROOT): Promise<{ exitCode: number | null; out: string; err: string }> {
  const origExit = process.exit;
  const origLog = console.log;
  const origErr = console.error;
  let exitCode: number | null = null;
  const out: string[] = [];
  const err: string[] = [];
  // Throw a sentinel from the stub so control returns immediately (the real
  // handler expects process.exit to end the process).
  process.exit = ((code?: number) => { exitCode = code ?? 0; throw new Error(`__exit__${exitCode}`); }) as typeof process.exit;
  console.log = (...a: unknown[]) => { out.push(a.join(' ')); };
  console.error = (...a: unknown[]) => { err.push(a.join(' ')); };
  try {
    await cmdAgentDispatch(args, forgeRoot);
  } catch (e) {
    if (!/^__exit__/.test((e as Error).message)) throw e;
  } finally {
    process.exit = origExit;
    console.log = origLog;
    console.error = origErr;
  }
  return { exitCode, out: out.join('\n'), err: err.join('\n') };
}

test('cmdAgentDispatch: missing slug → exit 2', async () => {
  const r = await run([]);
  assert.equal(r.exitCode, 2);
  assert.match(r.err, /missing <slug>/);
});

test('cmdAgentDispatch: missing --run-id → exit 2', async () => {
  const r = await run(['project-scoped-review']);
  assert.equal(r.exitCode, 2);
  assert.match(r.err, /--run-id/);
});

test('cmdAgentDispatch: malformed --input (no =) → exit 2', async () => {
  const r = await run(['project-scoped-review', '--run-id', '_agent-cli', '--input', 'novalue']);
  assert.equal(r.exitCode, 2);
  assert.match(r.err, /--input expects k=v/);
});

test('cmdAgentDispatch: unknown --project → exit 2', async () => {
  const r = await run(['project-scoped-review', '--run-id', '_agent-cli', '--project', 'no-such-project-xyz']);
  assert.equal(r.exitCode, 2);
  assert.match(r.err, /project root not found/);
});

test('cmdAgentDispatch: happy path under the no-spawn seam → suppressed, no exit', async () => {
  const prior = process.env.FORGE_ARCHITECT_NO_SPAWN;
  process.env.FORGE_ARCHITECT_NO_SPAWN = '1';
  const runId = '_agent-cli-suppressed-test';
  try {
    const r = await run(['project-scoped-review', '--run-id', runId]);
    assert.equal(r.exitCode, null, 'no exit on a successful (suppressed) dispatch');
    assert.match(r.out, /spawn suppressed/);
  } finally {
    if (prior === undefined) delete process.env.FORGE_ARCHITECT_NO_SPAWN;
    else process.env.FORGE_ARCHITECT_NO_SPAWN = prior;
    rmSync(join(FIXTURE_FORGE_ROOT, '_logs', runId), { recursive: true, force: true });
  }
});

// A band-guard agent runs only through the flow that carries its band: a direct
// dispatch would spawn the bare SKILL.md with none of the pipeline's checks and
// report success, so it must stop, by name, and leave a terminus for the bridge.
test('cmdAgentDispatch: a band-guard agent (adversarial-review) is refused by name with a terminal marker, never spawned bare', async () => {
  const prior = process.env.FORGE_ARCHITECT_NO_SPAWN;
  process.env.FORGE_ARCHITECT_NO_SPAWN = '1';
  const runId = '_agent-cli-band-refused-test';
  try {
    const r = await run(['adversarial-review', '--run-id', runId, '--input', 'initiative=INIT-x']);
    assert.equal(r.exitCode, 1);
    assert.match(r.err, /agent "adversarial-review" declares band guard "review-band"/);
    assert.doesNotMatch(r.out, /spawn suppressed/, 'the dispatch never reached the spawn');
    const events = readFileSync(join(FIXTURE_FORGE_ROOT, '_logs', runId, 'events.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l) as { message?: string; metadata?: { outcome?: string } });
    assert.deepEqual(events.map((e) => e.metadata?.outcome), ['failed'], 'one terminal failure marker and no start event');
  } finally {
    if (prior === undefined) delete process.env.FORGE_ARCHITECT_NO_SPAWN;
    else process.env.FORGE_ARCHITECT_NO_SPAWN = prior;
    rmSync(join(FIXTURE_FORGE_ROOT, '_logs', runId), { recursive: true, force: true });
  }
});

// ---------------------------------------------------------------------------
// Bead forge-8vfn.8.3.3 (M7-C G2a follow-up to forge-8vfn.5.64) —
// `dispatchAgentRun`'s OWN run record (packages/agents/agent-dispatch.ts's
// `logsRoot`) used to default to the module-level `FORGE_ROOT` constant
// regardless of the `forgeRoot` its caller, `cmdAgentDispatch`, was given —
// so a dispatch against ANY other forge root still wrote `_logs/<runId>`
// into the REAL repository, a live-tree-plant hazard `node --test`'s
// concurrent file execution makes real (bead forge-8vfn.5.64's incident).
// This test uses its OWN standalone tmp forgeRoot (deliberately NOT
// `FIXTURE_FORGE_ROOT`, so a regression back to the module-level default
// cannot accidentally satisfy it) and asserts the run directory on the
// FILESYSTEM: it must exist under the CALLER's forgeRoot, and must NOT
// exist under the real repo root.
// ---------------------------------------------------------------------------

test('cmdAgentDispatch: bead forge-8vfn.8.3.3 — a dispatch run\'s own record lands under the CALLER\'s forgeRoot/_logs/, never the real repo\'s _logs/, when forgeRoot differs from the default', async () => {
  const prior = process.env.FORGE_ARCHITECT_NO_SPAWN;
  process.env.FORGE_ARCHITECT_NO_SPAWN = '1';
  const ownForgeRoot = mkdtempSync(join(tmpdir(), 'agent-run-dispatch-logsroot-'));
  symlinkSync(join(ROOT, 'skills'), join(ownForgeRoot, 'skills'), 'dir');
  const runId = '_agent-cli-logsroot-threading-test';
  try {
    const r = await run(['project-scoped-review', '--run-id', runId], ownForgeRoot);
    assert.equal(r.exitCode, null, 'no exit on a successful (suppressed) dispatch');
    assert.equal(
      existsSync(join(ownForgeRoot, '_logs', runId)), true,
      `the run's own record must be written under the forgeRoot cmdAgentDispatch was actually given (${join(ownForgeRoot, '_logs', runId)})`,
    );
    assert.equal(
      existsSync(join(ROOT, '_logs', runId)), false,
      `the run must NOT plant its record into the real repository's _logs/ — got ${join(ROOT, '_logs', runId)} exists`,
    );
  } finally {
    if (prior === undefined) delete process.env.FORGE_ARCHITECT_NO_SPAWN;
    else process.env.FORGE_ARCHITECT_NO_SPAWN = prior;
    rmSync(ownForgeRoot, { recursive: true, force: true });
  }
});

// ---------------------------------------------------------------------------
// R4-17, D7 — `--session-dir <abs>`: the process that OBSERVES the run
// writes the terminal phase (complete/failed) into that session dir's
// status.json when the run ends. D6: WITHOUT the flag, behaviour is
// byte-identical to today (the 5 tests above, all still passing unmodified,
// ARE that regression pin — this block only adds NEW, additive coverage for
// the NEW flag).
// ---------------------------------------------------------------------------

// The only REAL caller of `--session-dir`, `POST /api/studio/
// onboarding/start`, always builds `<logsRoot>/_sessions/<project>/_onboarding/
// <sessionId>` (apps/forge/ui-bridge.ts). This constant + helper mirror
// the real shape exactly, and (bead forge-8vfn.5.64) live under
// `FIXTURE_FORGE_ROOT/_logs/_sessions/…`, never the live repository tree — swept
// by the module-level `after()` above, which removes the whole
// `FIXTURE_FORGE_ROOT`, regardless of individual test outcome.
const FIXTURE_PROJECT_DIR = join(FIXTURE_FORGE_ROOT, '_logs', '_sessions', '_r4-17-dispatch-fixture-proj');

function makeSessionDirFixture(name: string): string {
  const dir = join(FIXTURE_PROJECT_DIR, '_onboarding', `_r4-17-session-dir-fixture-${name}`);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'status.json'), JSON.stringify({ phase: 'running' }), 'utf8');
  return dir;
}

test('cmdAgentDispatch: R4-17 AT-D7-1 — with --session-dir, a SUCCESSFUL dispatch (suppressed under the no-spawn seam still counts as "the run ended") writes phase:"complete" into that dir\'s status.json', async () => {
  const prior = process.env.FORGE_ARCHITECT_NO_SPAWN;
  process.env.FORGE_ARCHITECT_NO_SPAWN = '1';
  const runId = '_agent-cli-sessiondir-complete-test';
  const sessionDir = makeSessionDirFixture('complete');
  try {
    const r = await run(['project-scoped-review', '--run-id', runId, '--session-dir', sessionDir]);
    assert.equal(r.exitCode, null, 'a successful (even if suppressed) dispatch must not exit non-zero');
    const status = JSON.parse(readFileSync(join(sessionDir, 'status.json'), 'utf8')) as { phase: string };
    assert.equal(status.phase, 'complete', `--session-dir must write the terminal phase when the run ends, got status.json: ${JSON.stringify(status)}`);
  } finally {
    if (prior === undefined) delete process.env.FORGE_ARCHITECT_NO_SPAWN;
    else process.env.FORGE_ARCHITECT_NO_SPAWN = prior;
    rmSync(join(FIXTURE_FORGE_ROOT, '_logs', runId), { recursive: true, force: true });
    rmSync(sessionDir, { recursive: true, force: true });
  }
});

test('cmdAgentDispatch: R4-17 AT-D7-2 — with --session-dir, a FAILED dispatch (unknown slug) writes phase:"failed" into that dir\'s status.json', async () => {
  const runId = '_agent-cli-sessiondir-failed-test';
  const sessionDir = makeSessionDirFixture('failed');
  try {
    const r = await run(['totally-unknown-slug-does-not-exist', '--run-id', runId, '--session-dir', sessionDir]);
    assert.equal(r.exitCode, 1, 'an unknown-slug dispatch must still exit 1, exactly as before this flag existed');
    const status = JSON.parse(readFileSync(join(sessionDir, 'status.json'), 'utf8')) as { phase: string };
    assert.equal(status.phase, 'failed', `--session-dir must write phase:"failed" on a failed run, got status.json: ${JSON.stringify(status)}`);
  } finally {
    rmSync(join(FIXTURE_FORGE_ROOT, '_logs', runId), { recursive: true, force: true });
    rmSync(sessionDir, { recursive: true, force: true });
  }
});

test('cmdAgentDispatch: R4-17 AT-D7-3 (D6 — byte-identical without the flag) — omitting --session-dir on a successful dispatch touches NO session status.json anywhere; a pre-existing fixture dir\'s status.json is left completely untouched', async () => {
  const prior = process.env.FORGE_ARCHITECT_NO_SPAWN;
  process.env.FORGE_ARCHITECT_NO_SPAWN = '1';
  const runId = '_agent-cli-nosessiondir-test';
  const untouchedDir = makeSessionDirFixture('untouched');
  const before = readFileSync(join(untouchedDir, 'status.json'), 'utf8');
  try {
    const r = await run(['project-scoped-review', '--run-id', runId]);
    assert.equal(r.exitCode, null);
    const after = readFileSync(join(untouchedDir, 'status.json'), 'utf8');
    assert.equal(after, before, 'a dispatch run with NO --session-dir flag must never guess at or touch ANY session status.json — D6\'s "byte-identical without the flag" claim');
  } finally {
    if (prior === undefined) delete process.env.FORGE_ARCHITECT_NO_SPAWN;
    else process.env.FORGE_ARCHITECT_NO_SPAWN = prior;
    rmSync(join(FIXTURE_FORGE_ROOT, '_logs', runId), { recursive: true, force: true });
    rmSync(untouchedDir, { recursive: true, force: true });
  }
});

// ---------------------------------------------------------------------------
// R4-17 pin 3, item 3 (NEW — T2 ruling, binding): the containment root for
// `writeSessionTerminalPhase` must be the LOGS root (`<forgeRoot>/_logs`, where
// every session dir lives), not `forgeRoot`. The round-1 fix widened the boundary to `forgeRoot`
// solely to keep the D7-1/2/3 fixtures above passing while they still lived
// under `<ROOT>/_logs/…` — disclosed honestly in that function's own header,
// but the precedent is exact and settled: R2-10's gate found
// `validateSessionKinds` fail-closing on a missing registry broke a
// synthetic `tmpRoot()` fixture, and T2 ruled the RULE stands, the fixture
// was the incomplete thing. Same call here — `forgeRoot` accepts a
// `status.json` write anywhere in the forge tree (`brain/`, `skills/`,
// `studio/`, `docs/`, `.git/`, `_logs/`…), a materially wider write surface
// than any real caller needs: the ONE real sender, `POST /api/studio/
// onboarding/start`, always builds `sessionDir` under `<logsRoot>/_sessions/
// <project>/_onboarding/<sessionId>` — a strict subset of `forgeRoot`. The
// D7-1/2/3 fixtures sit on that real logs-root-shaped path
// (`FIXTURE_PROJECT_DIR`), so the tight guard costs those tests nothing.
//
// AT-D7-4 kills a guard whose containment root was widened to accommodate a
// TEST FIXTURE'S location rather than any real caller's — the shipped
// `forgeRoot` boundary is exactly that shape, and this AT is RED against it
// right now (verified below — see the T3 report for the raw run output).
// ---------------------------------------------------------------------------

test('cmdAgentDispatch: R4-17 AT-D7-4 (item 3, REJECT — must be RED against a forgeRoot boundary): a --session-dir INSIDE forgeRoot but OUTSIDE the logs root (under <forgeRoot>/projects/, i.e. in the ground) must be REFUSED — asserted on the FILESYSTEM (status.json still reads its pre-run phase), never on exit code alone, because an exit code cannot distinguish "refused" from "wrote it and carried on"', async () => {
  const runId = '_agent-cli-outside-projectsroot-test';
  const outsideDir = join(FIXTURE_FORGE_ROOT, 'projects', '_r4-17-outside-logsroot-fixture');
  mkdirSync(outsideDir, { recursive: true });
  const statusPath = join(outsideDir, 'status.json');
  writeFileSync(statusPath, JSON.stringify({ phase: 'running' }), 'utf8');
  const before = readFileSync(statusPath, 'utf8');
  try {
    const r = await run(['totally-unknown-slug-does-not-exist', '--run-id', runId, '--session-dir', outsideDir]);
    assert.equal(r.exitCode, 1, 'an unknown-slug dispatch must still exit 1 regardless of the session-dir guard outcome');
    const afterStatus = readFileSync(statusPath, 'utf8');
    assert.equal(
      afterStatus, before,
      `a --session-dir INSIDE forgeRoot but OUTSIDE the logs root must be refused by writeSessionTerminalPhase's containment check — got status.json overwritten to: ${afterStatus}. A forgeRoot-wide guard would accept this write; the root must be the logs root`,
    );
  } finally {
    rmSync(join(FIXTURE_FORGE_ROOT, '_logs', runId), { recursive: true, force: true });
    rmSync(outsideDir, { recursive: true, force: true });
  }
});

test('cmdAgentDispatch: R4-17 AT-D7-5 (item 3, ACCEPT control): a --session-dir under <logsRoot>/_sessions/<project>/_onboarding/<sid> — the REAL shape the one real caller uses — must still be written, proving the guard is logs-root CONTAINMENT, not a blanket refusal', async () => {
  const prior = process.env.FORGE_ARCHITECT_NO_SPAWN;
  process.env.FORGE_ARCHITECT_NO_SPAWN = '1';
  const runId = '_agent-cli-inside-projectsroot-control-test';
  const sessionDir = makeSessionDirFixture('inside-projectsroot-control');
  try {
    const r = await run(['project-scoped-review', '--run-id', runId, '--session-dir', sessionDir]);
    assert.equal(r.exitCode, null, 'a successful (even if suppressed) dispatch must not exit non-zero');
    const status = JSON.parse(readFileSync(join(sessionDir, 'status.json'), 'utf8')) as { phase: string };
    assert.equal(status.phase, 'complete', `a --session-dir under the REAL logs-root-shaped location must still be written — got status.json: ${JSON.stringify(status)}`);
  } finally {
    if (prior === undefined) delete process.env.FORGE_ARCHITECT_NO_SPAWN;
    else process.env.FORGE_ARCHITECT_NO_SPAWN = prior;
    rmSync(join(FIXTURE_FORGE_ROOT, '_logs', runId), { recursive: true, force: true });
    rmSync(sessionDir, { recursive: true, force: true });
  }
});

// ---------------------------------------------------------------------------
// W7-FIX-A2 (W7A2-01, HIGH) — the terminal `cancelled` phase is STICKY: a
// dispatch that ends AFTER the operator cancelled its session (onboarding's
// child was never pid-tracked before this fix; and even a tracked child can
// outlive its SIGTERM long enough to reach this write) must NOT resurrect
// the session into complete/failed. `writeSessionTerminalPhase` used to spread
// `{...existing, phase}` unconditionally through guardedWriteFile; it now
// rides the ONE status-write seam (`guardedWriteSessionStatus`), which
// refuses to overwrite `cancelled` (packages/sessions/interactive-session.ts).
// Asserted on the FILESYSTEM, on BOTH outcomes.
// ---------------------------------------------------------------------------

test('cmdAgentDispatch: W7-FIX-A2 sticky-cancel — a SUCCESSFUL dispatch whose --session-dir status.json was cancelled meanwhile leaves phase:"cancelled" (never "complete")', async () => {
  const prior = process.env.FORGE_ARCHITECT_NO_SPAWN;
  process.env.FORGE_ARCHITECT_NO_SPAWN = '1';
  const runId = '_agent-cli-sticky-cancel-complete-test';
  const sessionDir = makeSessionDirFixture('sticky-cancel-complete');
  // The operator cancelled while the run was in flight (the generic cancel
  // route's exact write shape).
  writeFileSync(join(sessionDir, 'status.json'), JSON.stringify({ phase: 'cancelled', cancelled_from: 'running', cancelled_at: '2026-08-19T10:00:00.000Z' }), 'utf8');
  try {
    const r = await run(['project-scoped-review', '--run-id', runId, '--session-dir', sessionDir]);
    assert.equal(r.exitCode, null, 'the dispatch outcome itself is unchanged (a suppressed dispatch still "ends")');
    const status = JSON.parse(readFileSync(join(sessionDir, 'status.json'), 'utf8')) as { phase: string; cancelled_from?: string };
    assert.equal(status.phase, 'cancelled', `a late completion must NOT resurrect a cancelled session — got status.json: ${JSON.stringify(status)}`);
    assert.equal(status.cancelled_from, 'running', 'the cancel transition facts must survive');
  } finally {
    if (prior === undefined) delete process.env.FORGE_ARCHITECT_NO_SPAWN;
    else process.env.FORGE_ARCHITECT_NO_SPAWN = prior;
    rmSync(join(FIXTURE_FORGE_ROOT, '_logs', runId), { recursive: true, force: true });
    rmSync(sessionDir, { recursive: true, force: true });
  }
});

test('cmdAgentDispatch: W7-FIX-A2 sticky-cancel — a FAILED dispatch (unknown slug) whose --session-dir status.json was cancelled meanwhile leaves phase:"cancelled" (never "failed")', async () => {
  const runId = '_agent-cli-sticky-cancel-failed-test';
  const sessionDir = makeSessionDirFixture('sticky-cancel-failed');
  writeFileSync(join(sessionDir, 'status.json'), JSON.stringify({ phase: 'cancelled', cancelled_from: 'running' }), 'utf8');
  try {
    const r = await run(['no-such-agent-slug-xyz', '--run-id', runId, '--session-dir', sessionDir]);
    assert.equal(r.exitCode, 1, 'the dispatch still fails as before');
    const status = JSON.parse(readFileSync(join(sessionDir, 'status.json'), 'utf8')) as { phase: string };
    assert.equal(status.phase, 'cancelled', `a late failure must NOT resurrect a cancelled session — got status.json: ${JSON.stringify(status)}`);
  } finally {
    rmSync(join(FIXTURE_FORGE_ROOT, '_logs', runId), { recursive: true, force: true });
    rmSync(sessionDir, { recursive: true, force: true });
  }
});

// ---------------------------------------------------------------------------
// R4-17 pin 4, item 1 (BLOCKER, round-2 adversarial review) — HISTORICAL: this
// block was written when session dirs lived under the (configurable) projects
// root. They now live under `<forgeRoot>/_logs/_sessions`, so a configured
// projects root (env or forge.config.json) must have NO effect on the guard:
// the ACCEPT controls below keep a configured projects root in place while
// the session dir sits under the logs root. Original text follows.
// `writeSessionTerminalPhase`
// (agent-run.ts:194, exercised here via `cmdAgentDispatch`) resolves
// `projectsRoot` via `resolveProjectsDir(resolve(forgeRoot), loadConfig())`
// (apps/forge/agent-run.ts:201) — config-aware, honouring BOTH `FORGE_PROJECTS_DIR`
// (env) and `forge.config.json`'s `projectsDir` (file), per
// `packages/kernel/config.ts:106-121`'s documented precedence. The BLOCKER is
// that `apps/forge/ui-bridge.ts:222` — `POST /api/studio/onboarding/start`, the ONE
// real producer of `--session-dir` — does NOT: it hardcodes `resolve(forgeRoot,
// 'projects')`, never consulting either mechanism. When an operator
// configures a custom projects root, the producer keeps building sessions
// under the OLD hardcoded literal while this guard now checks containment
// against the CONFIGURED root, and the two disagree.
//
// `apps/forge/tests/integration/ui-bridge-onboarding-start.test.ts`'s AT-10 kills the PRODUCER half
// directly (RED now: the route can't even find a project that only exists
// under a configured root, so it 404s instead of placing the session there).
// The tests below pin the CONSUMER half this function owns: fed a
// `--session-dir` that legitimately sits under WHATEVER root is configured —
// the shape the route will build once AT-10's finding is fixed — the guard
// must still write the terminal phase, on both outcomes (AT-D7-6/7), and a
// dir OUTSIDE the configured root must still be refused (AT-D7-8) — the
// containment invariant has to survive a configured root, not just hold for
// the default. These pin the CORRECT, forward-looking target shape (not the
// current mismatched one), so — unlike AT-10 — they are expected to be GREEN
// already: this guard was never the broken half. They stay in the suite as
// the ACCEPT/REJECT controls the "guard that cannot fail is not a guard"
// brief requires, and as the regression pin that keeps this half correct
// once AT-10's producer-side fix lands.
//
// Two mechanisms, because `resolveProjectsDir` honours both:
//   - `FORGE_PROJECTS_DIR` (env, cwd-independent) — AT-D7-6/7/8.
//   - `forge.config.json`'s `projectsDir` (file) — AT-D7-9, below.
//
// PIN 6 FIXTURE FIX (T2 ruling — the rule stands, the fixture was the
// incomplete thing): AT-D7-9 originally exercised the file mechanism by
// `process.chdir()`-ing into a `forgeRoot` that owns the file, on the theory
// that `loadConfig()`'s bare cwd-relative default (`agent-run.ts:201`,
// pre-round-3) would pick it up. That theory was already stale by the time
// this test ran: round-3's own BLOCKER fix (pin 5, item 2) replaced the bare
// `loadConfig()` call with `loadConfig(defaultConfigPath(forgeRoot))` —
// FORGE-ROOT-ANCHORED, not cwd-relative (`packages/kernel/config.ts:119`'s
// `defaultConfigPath`). But this file's `run()` helper (above) always called
// `cmdAgentDispatch(args, ROOT)` — `ROOT = process.cwd()` captured ONCE at
// module load — so `forgeRoot` was ALWAYS the real repo, never
// `configForgeRoot`, regardless of any `process.chdir()` the test performed.
// The `chdir` moved the PROCESS's cwd; `writeSessionTerminalPhase` never
// reads `process.cwd()` at all once anchored — it only reads the `forgeRoot`
// argument it was called with. AT-D7-9 passed anyway, but only because
// `configForgeRoot` happened to ALSO be a valid (if wrong) `forgeRoot` for a
// bare, cwd-relative `loadConfig()` — the exact cwd-fragility round 3 was
// ruled to remove. Once the anchored fix landed, that accident stopped
// working: the test started failing (`expected: 'complete', actual:
// 'running'`) because it kept calling `cmdAgentDispatch(args, ROOT)`,
// checking the REAL repo's `forge.config.json` (absent/irrelevant), never
// `configForgeRoot`'s.
//
// The fix is to thread `configForgeRoot` into `cmdAgentDispatch` DIRECTLY
// (via `run()`'s new optional `forgeRoot` parameter, above) rather than
// depend on a `chdir` side effect the production code no longer consults.
// AT-D7-9 now ALSO asserts the claim this fixture accident was silently
// hiding: the outcome must be IDENTICAL regardless of the process's own
// cwd — proven by running the same dispatch once from an unrelated cwd and
// once from `configForgeRoot` itself, both times passing `configForgeRoot`
// as the explicit `forgeRoot` argument. This kills the wrong implementation
// this AT used to accidentally validate: a config load that silently
// returns `{}` (or picks up the WRONG file) because the process happened to
// be started from another directory.
// ---------------------------------------------------------------------------

test('cmdAgentDispatch: R4-17 AT-D7-6 (pin 4, item 1, ACCEPT — FORGE_PROJECTS_DIR, success path): a --session-dir under the logs root still gets phase:"complete" written when a CONFIGURED (non-default) projects root exists — the projects root does not move the guard', async () => {
  const priorSpawn = process.env.FORGE_ARCHITECT_NO_SPAWN;
  const priorProjectsDir = process.env.FORGE_PROJECTS_DIR;
  process.env.FORGE_ARCHITECT_NO_SPAWN = '1';
  const customProjectsRoot = mkdtempSync(join(tmpdir(), 'r4-17-configured-projects-root-'));
  process.env.FORGE_PROJECTS_DIR = customProjectsRoot;
  const runId = '_agent-cli-configured-root-complete-test';
  const sessionDir = join(FIXTURE_FORGE_ROOT, '_logs', '_sessions', 'someproj', '_onboarding', '_r4-17-configured-root-fixture-complete');
  mkdirSync(sessionDir, { recursive: true });
  writeFileSync(join(sessionDir, 'status.json'), JSON.stringify({ phase: 'running' }), 'utf8');
  try {
    const r = await run(['project-scoped-review', '--run-id', runId, '--session-dir', sessionDir]);
    assert.equal(r.exitCode, null, 'a successful (even if suppressed) dispatch must not exit non-zero');
    const status = JSON.parse(readFileSync(join(sessionDir, 'status.json'), 'utf8')) as { phase: string };
    assert.equal(
      status.phase, 'complete',
      `a --session-dir under the logs root must still get its terminal phase written with FORGE_PROJECTS_DIR configured — got: ${JSON.stringify(status)}`,
    );
  } finally {
    if (priorSpawn === undefined) delete process.env.FORGE_ARCHITECT_NO_SPAWN;
    else process.env.FORGE_ARCHITECT_NO_SPAWN = priorSpawn;
    if (priorProjectsDir === undefined) delete process.env.FORGE_PROJECTS_DIR;
    else process.env.FORGE_PROJECTS_DIR = priorProjectsDir;
    rmSync(join(FIXTURE_FORGE_ROOT, '_logs', runId), { recursive: true, force: true });
    rmSync(sessionDir, { recursive: true, force: true });
    rmSync(customProjectsRoot, { recursive: true, force: true });
  }
});

test('cmdAgentDispatch: R4-17 AT-D7-7 (pin 4, item 1, ACCEPT — FORGE_PROJECTS_DIR, failure path): a --session-dir under the logs root still gets phase:"failed" written on a failed dispatch when a CONFIGURED projects root exists', async () => {
  const priorProjectsDir = process.env.FORGE_PROJECTS_DIR;
  const customProjectsRoot = mkdtempSync(join(tmpdir(), 'r4-17-configured-projects-root-'));
  process.env.FORGE_PROJECTS_DIR = customProjectsRoot;
  const runId = '_agent-cli-configured-root-failed-test';
  const sessionDir = join(FIXTURE_FORGE_ROOT, '_logs', '_sessions', 'someproj', '_onboarding', '_r4-17-configured-root-fixture-failed');
  mkdirSync(sessionDir, { recursive: true });
  writeFileSync(join(sessionDir, 'status.json'), JSON.stringify({ phase: 'running' }), 'utf8');
  try {
    const r = await run(['totally-unknown-slug-does-not-exist', '--run-id', runId, '--session-dir', sessionDir]);
    assert.equal(r.exitCode, 1, 'an unknown-slug dispatch must still exit 1');
    const status = JSON.parse(readFileSync(join(sessionDir, 'status.json'), 'utf8')) as { phase: string };
    assert.equal(
      status.phase, 'failed',
      `a --session-dir under the logs root must still get phase:"failed" written with FORGE_PROJECTS_DIR configured on a failed dispatch — got: ${JSON.stringify(status)}`,
    );
  } finally {
    if (priorProjectsDir === undefined) delete process.env.FORGE_PROJECTS_DIR;
    else process.env.FORGE_PROJECTS_DIR = priorProjectsDir;
    rmSync(join(FIXTURE_FORGE_ROOT, '_logs', runId), { recursive: true, force: true });
    rmSync(sessionDir, { recursive: true, force: true });
    rmSync(customProjectsRoot, { recursive: true, force: true });
  }
});

test('cmdAgentDispatch: R4-17 AT-D7-8 (pin 4, item 1, REJECT control): with FORGE_PROJECTS_DIR configured, a --session-dir OUTSIDE the logs root must still be refused — asserted on the FILESYSTEM, never on exit code alone', async () => {
  const priorProjectsDir = process.env.FORGE_PROJECTS_DIR;
  const customProjectsRoot = mkdtempSync(join(tmpdir(), 'r4-17-configured-projects-root-'));
  process.env.FORGE_PROJECTS_DIR = customProjectsRoot;
  const outsideConfiguredRoot = mkdtempSync(join(tmpdir(), 'r4-17-outside-configured-root-'));
  const statusPath = join(outsideConfiguredRoot, 'status.json');
  writeFileSync(statusPath, JSON.stringify({ phase: 'running' }), 'utf8');
  const before = readFileSync(statusPath, 'utf8');
  const runId = '_agent-cli-outside-configured-root-test';
  try {
    const r = await run(['totally-unknown-slug-does-not-exist', '--run-id', runId, '--session-dir', outsideConfiguredRoot]);
    assert.equal(r.exitCode, 1, 'an unknown-slug dispatch must still exit 1 regardless of the session-dir guard outcome');
    const after = readFileSync(statusPath, 'utf8');
    assert.equal(
      after, before,
      `a --session-dir OUTSIDE the logs root must still be refused — got status.json overwritten to: ${after}. The containment invariant must hold regardless of any configured projects root`,
    );
  } finally {
    if (priorProjectsDir === undefined) delete process.env.FORGE_PROJECTS_DIR;
    else process.env.FORGE_PROJECTS_DIR = priorProjectsDir;
    rmSync(join(FIXTURE_FORGE_ROOT, '_logs', runId), { recursive: true, force: true });
    rmSync(customProjectsRoot, { recursive: true, force: true });
    rmSync(outsideConfiguredRoot, { recursive: true, force: true });
  }
});

test('cmdAgentDispatch: R4-17 AT-D7-9 (pin 4, item 1, ACCEPT — forge.config.json mechanism) [pin 6, fixture fix]: a --session-dir under the logs root still gets its terminal phase written (with a projects root configured via forge.config.json) when the real forgeRoot is threaded into cmdAgentDispatch directly — and the outcome is IDENTICAL whether the process happens to be running from an unrelated cwd or from configForgeRoot itself, proving the guard no longer depends on process.cwd() at all', async () => {
  const priorSpawn = process.env.FORGE_ARCHITECT_NO_SPAWN;
  process.env.FORGE_ARCHITECT_NO_SPAWN = '1';
  const originalCwd = process.cwd();
  const configForgeRoot = mkdtempSync(join(tmpdir(), 'r4-17-configfile-forgeroot-'));
  const configuredProjectsRoot = mkdtempSync(join(tmpdir(), 'r4-17-configfile-projectsroot-'));
  const unrelatedCwd = mkdtempSync(join(tmpdir(), 'r4-17-configfile-unrelated-cwd-'));
  writeFileSync(
    join(configForgeRoot, 'forge.config.json'),
    JSON.stringify({ projectsDir: configuredProjectsRoot }),
    'utf8',
  );
  // `cmdAgentDispatch`'s `forgeRoot` is used for TWO things: (a) the config/
  // containment boundary this AT is actually pinning (`writeSessionTerminalPhase`'s
  // `resolveProjectsDir` + `defaultConfigPath`), and (b) resolving the roster
  // agent itself (`skillsDir(forgeRoot)` -> `listAgentDefinitions`, which needs
  // a REAL `skills/` tree to find "project-scoped-review" at all). `configForgeRoot`
  // is otherwise a bare temp dir, so it needs the real skills tree symlinked in
  // for (b) — this does not touch the real repo, only reads through it.
  symlinkSync(join(ROOT, 'skills'), join(configForgeRoot, 'skills'), 'dir');

  function makeConfigFileSessionDir(name: string): string {
    const dir = join(configForgeRoot, '_logs', '_sessions', 'someproj', '_onboarding', `_r4-17-configfile-root-fixture-${name}`);
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'status.json'), JSON.stringify({ phase: 'running' }), 'utf8');
    return dir;
  }

  const runIdFromUnrelatedCwd = '_agent-cli-configfile-root-unrelated-cwd-test';
  const runIdFromConfigForgeRoot = '_agent-cli-configfile-root-own-cwd-test';
  const sessionDirFromUnrelatedCwd = makeConfigFileSessionDir('unrelated-cwd');
  const sessionDirFromConfigForgeRoot = makeConfigFileSessionDir('own-cwd');
  try {
    // Run 1: process cwd is UNRELATED to configForgeRoot (a third, unrelated
    // temp dir) — forgeRoot is still threaded in explicitly.
    process.chdir(unrelatedCwd);
    const rUnrelated = await run(
      ['project-scoped-review', '--run-id', runIdFromUnrelatedCwd, '--session-dir', sessionDirFromUnrelatedCwd],
      configForgeRoot,
    );
    assert.equal(rUnrelated.exitCode, null, 'a successful (even if suppressed) dispatch must not exit non-zero, run from an unrelated cwd');
    const statusFromUnrelatedCwd = JSON.parse(readFileSync(join(sessionDirFromUnrelatedCwd, 'status.json'), 'utf8')) as { phase: string };

    // Run 2: process cwd IS configForgeRoot — same explicit forgeRoot
    // argument, only the process's own cwd differs from run 1.
    process.chdir(configForgeRoot);
    const rOwnCwd = await run(
      ['project-scoped-review', '--run-id', runIdFromConfigForgeRoot, '--session-dir', sessionDirFromConfigForgeRoot],
      configForgeRoot,
    );
    assert.equal(rOwnCwd.exitCode, null, 'a successful (even if suppressed) dispatch must not exit non-zero, run from configForgeRoot itself');
    const statusFromConfigForgeRoot = JSON.parse(readFileSync(join(sessionDirFromConfigForgeRoot, 'status.json'), 'utf8')) as { phase: string };

    assert.equal(
      statusFromUnrelatedCwd.phase, 'complete',
      `a --session-dir under the logs root must still get its terminal phase written when run from an UNRELATED cwd — got: ${JSON.stringify(statusFromUnrelatedCwd)}`,
    );
    assert.equal(
      statusFromConfigForgeRoot.phase, 'complete',
      `a --session-dir under the logs root must still get its terminal phase written when run from configForgeRoot's OWN cwd — got: ${JSON.stringify(statusFromConfigForgeRoot)}`,
    );
    assert.equal(
      statusFromUnrelatedCwd.phase, statusFromConfigForgeRoot.phase,
      'the outcome must be identical regardless of the process\'s own cwd — this is the assertion this AT could not make before pin 6: it is only meaningful now that forgeRoot is threaded explicitly rather than inferred from a chdir side effect',
    );
  } finally {
    process.chdir(originalCwd);
    if (priorSpawn === undefined) delete process.env.FORGE_ARCHITECT_NO_SPAWN;
    else process.env.FORGE_ARCHITECT_NO_SPAWN = priorSpawn;
    rmSync(configForgeRoot, { recursive: true, force: true });
    rmSync(configuredProjectsRoot, { recursive: true, force: true });
    rmSync(unrelatedCwd, { recursive: true, force: true });
  }
});

// ---------------------------------------------------------------------------
// Bead forge-c6h / R4-17 round-4 — `--logs-root <abs>`. The bridge
// creates a session dir under its `ctx.logsRoot` and spawns this dispatch
// detached; `--logs-root` hands that root to the dispatch so it is honoured
// VERBATIM (round-4 ruling — "the root is PASSED, not re-derived"). Unlike the
// old projects-root shape, the default (`<forgeRoot>/_logs`) cannot drift with
// `forge.config.json`'s `projectsDir`, so a mismatched config is harmless and
// the flag is only needed for a logs root that is NOT the default.
// ---------------------------------------------------------------------------

test('cmdAgentDispatch: bead forge-c6h CHARACTERIZATION — a session dir under a NON-default logs root (not <forgeRoot>/_logs): WITHOUT --logs-root, the guard falls back to <forgeRoot>/_logs and the terminal phase is NOT written (status.json keeps its pre-run "running" phase)', async () => {
  const priorSpawn = process.env.FORGE_ARCHITECT_NO_SPAWN;
  process.env.FORGE_ARCHITECT_NO_SPAWN = '1';
  const configForgeRoot = mkdtempSync(join(tmpdir(), 'r4-c6h-forgeroot-'));
  // A logs root that is contained within forgeRoot but is NOT `<forgeRoot>/_logs`.
  const realLogsRoot = join(configForgeRoot, 'custom-logs');
  const sessionDir = join(realLogsRoot, '_sessions', 'someproj', '_onboarding', '_r4-c6h-mismatch-fixture');
  mkdirSync(sessionDir, { recursive: true });
  writeFileSync(join(sessionDir, 'status.json'), JSON.stringify({ phase: 'running' }), 'utf8');
  symlinkSync(join(ROOT, 'skills'), join(configForgeRoot, 'skills'), 'dir');

  const runId = '_agent-cli-c6h-characterization-test';
  try {
    const r = await run(['project-scoped-review', '--run-id', runId, '--session-dir', sessionDir], configForgeRoot);
    assert.equal(r.exitCode, null, 'a successful (even if suppressed) dispatch must not exit non-zero');
    const status = JSON.parse(readFileSync(join(sessionDir, 'status.json'), 'utf8')) as { phase: string };
    assert.equal(
      status.phase, 'running',
      `characterizing the default: without --logs-root, writeSessionTerminalPhase contains against <forgeRoot>/_logs and refuses a session dir elsewhere — got status.json: ${JSON.stringify(status)}`,
    );
  } finally {
    if (priorSpawn === undefined) delete process.env.FORGE_ARCHITECT_NO_SPAWN;
    else process.env.FORGE_ARCHITECT_NO_SPAWN = priorSpawn;
    rmSync(configForgeRoot, { recursive: true, force: true });
  }
});

test('cmdAgentDispatch: bead forge-c6h FIX — the SAME non-default-logs-root setup, but WITH --logs-root <the real logs root>: the terminal phase IS written, because the passed root is honoured verbatim instead of re-derived', async () => {
  const priorSpawn = process.env.FORGE_ARCHITECT_NO_SPAWN;
  process.env.FORGE_ARCHITECT_NO_SPAWN = '1';
  const configForgeRoot = mkdtempSync(join(tmpdir(), 'r4-c6h-forgeroot-fix-'));
  const realLogsRoot = join(configForgeRoot, 'custom-logs');
  const sessionDir = join(realLogsRoot, '_sessions', 'someproj', '_onboarding', '_r4-c6h-mismatch-fix-fixture');
  mkdirSync(sessionDir, { recursive: true });
  writeFileSync(join(sessionDir, 'status.json'), JSON.stringify({ phase: 'running' }), 'utf8');
  symlinkSync(join(ROOT, 'skills'), join(configForgeRoot, 'skills'), 'dir');

  const runId = '_agent-cli-c6h-fix-test';
  try {
    const r = await run(
      ['project-scoped-review', '--run-id', runId, '--session-dir', sessionDir, '--logs-root', realLogsRoot],
      configForgeRoot,
    );
    assert.equal(r.exitCode, null, 'a successful (even if suppressed) dispatch must not exit non-zero');
    const status = JSON.parse(readFileSync(join(sessionDir, 'status.json'), 'utf8')) as { phase: string };
    assert.equal(
      status.phase, 'complete',
      `--logs-root must be honoured VERBATIM (never re-derived) — got status.json: ${JSON.stringify(status)}`,
    );
  } finally {
    if (priorSpawn === undefined) delete process.env.FORGE_ARCHITECT_NO_SPAWN;
    else process.env.FORGE_ARCHITECT_NO_SPAWN = priorSpawn;
    rmSync(configForgeRoot, { recursive: true, force: true });
  }
});

test('cmdAgentDispatch: --logs-root RELATIVE path is refused loudly (exit 2) — status.json keeps its pre-run phase, never touched', async () => {
  const runId = '_agent-cli-projectsroot-relative-test';
  const sessionDir = makeSessionDirFixture('projectsroot-relative');
  try {
    const r = await run(['project-scoped-review', '--run-id', runId, '--session-dir', sessionDir, '--logs-root', 'relative/not/allowed']);
    assert.equal(r.exitCode, 2, 'a relative --logs-root must fail the dispatch loudly, never fall back silently');
    assert.match(r.err, /--logs-root/);
    assert.match(r.err, /absolute/i);
    const status = JSON.parse(readFileSync(join(sessionDir, 'status.json'), 'utf8')) as { phase: string };
    assert.equal(status.phase, 'running', 'a rejected --logs-root must never reach writeSessionTerminalPhase at all');
  } finally {
    rmSync(join(FIXTURE_FORGE_ROOT, '_logs', runId), { recursive: true, force: true });
    rmSync(sessionDir, { recursive: true, force: true });
  }
});

test('cmdAgentDispatch: --logs-root OUTSIDE forgeRoot is refused — the most important test: nothing under that outside directory is EVER written, proven with a planted sentinel file that must stay byte-unchanged', async () => {
  const runId = '_agent-cli-projectsroot-outside-test';
  const sessionDir = makeSessionDirFixture('projectsroot-outside-session');
  const outsideDir = mkdtempSync(join(tmpdir(), 'r4-c6h-outside-forgeroot-'));
  const sentinelPath = join(outsideDir, 'sentinel.txt');
  writeFileSync(sentinelPath, 'do-not-touch', 'utf8');
  const sentinelBefore = readFileSync(sentinelPath, 'utf8');
  try {
    const r = await run(['project-scoped-review', '--run-id', runId, '--session-dir', sessionDir, '--logs-root', outsideDir]);
    assert.equal(r.exitCode, 2, 'a --logs-root outside forgeRoot must fail the dispatch loudly');
    assert.match(r.err, /--logs-root/);
    assert.match(r.err, /forgeRoot/i);
    const sentinelAfter = readFileSync(sentinelPath, 'utf8');
    assert.equal(sentinelAfter, sentinelBefore, 'a --logs-root pointing outside forgeRoot must never become a containment bypass — nothing under it may ever be written');
    const status = JSON.parse(readFileSync(join(sessionDir, 'status.json'), 'utf8')) as { phase: string };
    assert.equal(status.phase, 'running', 'the legitimate session dir must also be left untouched — the whole dispatch is refused before it runs');
  } finally {
    rmSync(join(FIXTURE_FORGE_ROOT, '_logs', runId), { recursive: true, force: true });
    rmSync(sessionDir, { recursive: true, force: true });
    rmSync(outsideDir, { recursive: true, force: true });
  }
});

test('cmdAgentDispatch: --logs-root naming a NON-EXISTENT path is refused loudly (exit 2) — status.json keeps its pre-run phase', async () => {
  const runId = '_agent-cli-projectsroot-nonexistent-test';
  const sessionDir = makeSessionDirFixture('projectsroot-nonexistent');
  const nonExistentRoot = join(FIXTURE_FORGE_ROOT, '_logs', `_r4-c6h-does-not-exist-${Date.now()}`);
  try {
    const r = await run(['project-scoped-review', '--run-id', runId, '--session-dir', sessionDir, '--logs-root', nonExistentRoot]);
    assert.equal(r.exitCode, 2, 'a non-existent --logs-root must fail the dispatch loudly');
    assert.match(r.err, /--logs-root/);
    const status = JSON.parse(readFileSync(join(sessionDir, 'status.json'), 'utf8')) as { phase: string };
    assert.equal(status.phase, 'running');
  } finally {
    rmSync(join(FIXTURE_FORGE_ROOT, '_logs', runId), { recursive: true, force: true });
    rmSync(sessionDir, { recursive: true, force: true });
  }
});

test('cmdAgentDispatch: --logs-root ACCEPT control — a valid absolute, existing, forgeRoot-contained root (the default location a session dir already lives under) still writes the terminal phase normally, proving the new flag is not a blanket refusal', async () => {
  const prior = process.env.FORGE_ARCHITECT_NO_SPAWN;
  process.env.FORGE_ARCHITECT_NO_SPAWN = '1';
  const runId = '_agent-cli-projectsroot-accept-test';
  const sessionDir = makeSessionDirFixture('projectsroot-accept');
  try {
    const r = await run(['project-scoped-review', '--run-id', runId, '--session-dir', sessionDir, '--logs-root', join(FIXTURE_FORGE_ROOT, '_logs')]);
    assert.equal(r.exitCode, null, 'a valid --logs-root must not fail the dispatch');
    const status = JSON.parse(readFileSync(join(sessionDir, 'status.json'), 'utf8')) as { phase: string };
    assert.equal(status.phase, 'complete', `a valid, contained --logs-root must still result in the terminal phase being written — got status.json: ${JSON.stringify(status)}`);
  } finally {
    if (prior === undefined) delete process.env.FORGE_ARCHITECT_NO_SPAWN;
    else process.env.FORGE_ARCHITECT_NO_SPAWN = prior;
    rmSync(join(FIXTURE_FORGE_ROOT, '_logs', runId), { recursive: true, force: true });
    rmSync(sessionDir, { recursive: true, force: true });
  }
});
