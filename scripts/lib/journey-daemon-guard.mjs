/**
 * journey-daemon-guard — daemon/queue isolation check for a `_queue/` seeder.
 *
 * No script calls it. Its one importer is
 * packages/flows/tests/integration/trigger-harness-guard.test.ts, which pins
 * the stray flow-run refusal; it does not protect a story or verify run.
 */
import { daemonPaths, readPid, isAlive } from '@forge/flows';
import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

/**
 * Refuse to proceed if a live `forge serve` daemon is running, or if the queue
 * already has stray manifests sitting in `pending`/`in-flight` (leftovers from a
 * prior run, or — worse — real work a live scheduler is mid-claim on).
 *
 * @param {string} forgeRoot — absolute path to the forge install root.
 * @throws {Error} if a live daemon or a stray manifest is found.
 */
export async function assertNoLiveDaemon(forgeRoot) {
  const { pidFile } = daemonPaths(forgeRoot);
  const pid = readPid(pidFile);
  if (pid !== null && isAlive(pid)) {
    if (process.env.FORGE_E2E_AUTOKILL_DAEMON === '1') {
      process.kill(pid, 'SIGTERM');
      // A dying daemon can still claim a manifest — wait for it to actually
      // exit before letting the harness seed anything.
      const deadline = Date.now() + 5000;
      while (isAlive(pid) && Date.now() < deadline) {
        await new Promise((r) => setTimeout(r, 200));
      }
      if (isAlive(pid)) {
        throw new Error(
          `[e2e] REFUSING to seed: daemon (pid ${pid}) survived SIGTERM — stop it manually before seeding.`
        );
      }
    } else {
      throw new Error(
        `[e2e] REFUSING to seed: live forge daemon (pid ${pid}, ${pidFile}) could claim seeded queue ` +
        `manifests and run a REAL cycle. Stop it first, or set ` +
        `FORGE_E2E_AUTOKILL_DAEMON=1 to have this guard SIGTERM it before seeding.`
      );
    }
  }

  const strays = ['pending', 'in-flight'].flatMap((q) => {
    const dir = join(forgeRoot, '_queue', q);
    return existsSync(dir)
      ? readdirSync(dir).filter((f) => f.endsWith('.md')).map((f) => `${q}/${f}`)
      : [];
  });
  // R2-04 (D-23): staged flow-run requests are dispatch fuel — a live drain
  // would claim them exactly like stray manifests (cron/webhook fires from a
  // prior run must not leak into a harness's seeded state).
  const flowRunsDir = join(forgeRoot, '_queue', 'flow-runs');
  if (existsSync(flowRunsDir)) {
    for (const f of readdirSync(flowRunsDir).filter((f) => f.endsWith('.json'))) {
      strays.push(`flow-runs/${f}`);
    }
  }
  if (strays.length) {
    throw new Error(
      `[e2e] REFUSING to seed: stray queue manifest(s)/request(s) already present: ${strays.join(', ')} — ` +
      `inspect/clear _queue before seeding.`
    );
  }
}
