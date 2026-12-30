/**
 * The unattended scheduler (D-04): `serve`'s daemon loop + admission.
 * Size split across this file + scheduler-sweeps.ts + scheduler-run-one.ts — see design.md.
 */

import { readFileSync, existsSync, mkdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { setInterval, clearInterval } from 'node:timers';
import {
  claim,
  counts,
  getPaths,
  listPending,
  recover,
  type QueuePaths,
} from './queue.ts';
import * as worktree from './worktree.ts';
import type { PhaseWiring } from './phase-wiring.ts';
import { stopAllCronTriggers } from './cron-triggers.ts';
import { parseManifest as parseFullManifest } from './manifest.ts';
import { DEVELOP_FLOW_ID } from './enqueue-develop-run.ts';
import type { NotifyConfig } from './notify.ts';
import { defaultConfigPath, forgeQueueRoot, loadConfig, resolveProjectsDir } from '@forge/kernel';
import { isNonTerminalRefused } from './claim-validator.ts';
import { runOne, makeProgressTee } from './scheduler-run-one.ts';
import {
  runFinalizeSweep,
  runDrainSweep,
  runFlowTriggerSweep,
  runCronSync,
  runRecoverySweep,
  announceRecovery,
  recoveryLogsRoot,
} from './scheduler-sweeps.ts';
import { createHaltWatch } from './halt-watch.ts';

export type SchedulerConfig = {
  queueRoot?: string;
  logsRoot?: string; // ABSOLUTE `_logs` root for claimed runs (runOne); omitted ⇒ `<forgeRoot>/_logs`
  worktreesRoot?: string; // where git worktrees live
  maxConcurrentInitiatives?: number;
  heartbeatIntervalMs?: number;
  staleHeartbeatMs?: number;
  notify?: NotifyConfig;
  pollIntervalMs?: number;
  /**
   * F-08: how often to re-run the crash-recovery sweep in forever mode.
   * Defaults to 5 minutes (per D-05). Ignored in `once` mode.
   */
  recoverIntervalMs?: number;
};

const DEFAULTS: Required<Omit<SchedulerConfig, 'notify' | 'recoverIntervalMs' | 'queueRoot' | 'logsRoot'>> & {
  recoverIntervalMs: number;
} = {
  worktreesRoot: '_worktrees',
  maxConcurrentInitiatives: 2,
  heartbeatIntervalMs: 30_000,
  staleHeartbeatMs: 5 * 60_000,
  pollIntervalMs: 5_000,
  // F-08 / D-05: periodic crash-recovery sweep (forever-mode only).
  recoverIntervalMs: 5 * 60_000,
};

const DEFAULT_NOTIFY: NotifyConfig = { desktop: true, webhook_url: null };

export type RunMode = 'forever' | 'once';

export async function serve(opts: { mode: RunMode; phaseWiring: PhaseWiring } & SchedulerConfig): Promise<void> {
  // F-10 / F-18: layer per-machine config from forge.config.json under
  // explicit opts. Order: opts > forge.config.json > DEFAULTS. Missing
  // config file is fine — empty object falls through to DEFAULTS.
  const userConfig = loadConfig();
  const cfg = {
    ...DEFAULTS,
    ...opts,
    // The same resolver the dispatch claim and the bridge use (serve runs with cwd = forge root).
    queueRoot: opts.queueRoot ?? forgeQueueRoot(process.cwd()),
    notify:
      opts.notify ??
      (userConfig.notify
        ? {
            desktop: userConfig.notify.desktop ?? DEFAULT_NOTIFY.desktop,
            webhook_url: userConfig.notify.webhook_url ?? DEFAULT_NOTIFY.webhook_url,
          }
        : DEFAULT_NOTIFY),
    maxConcurrentInitiatives:
      opts.maxConcurrentInitiatives ??
      userConfig.scheduler?.maxConcurrentInitiatives ??
      DEFAULTS.maxConcurrentInitiatives,
  };
  // The projects root is `resolveProjectsDir` over the forge root `serve` runs in
  // (the root the queue default is built from) — the resolver Studio's roster
  // and the claim gate read, never a path derived from the queue root.
  ensureLayout(cfg, resolveProjectsDir(process.cwd(), loadConfig(defaultConfigPath(process.cwd()))));

  // Recovery sweep at startup — deliberately NOT `runRecoverySweep`
  // (scheduler-sweeps.ts), which try/catch-wraps everything for the
  // interval timer; a startup failure should stay loud.
  // forge-mfv5.1.47: a stranded in-flight manifest is CLASSIFIED into failed/ —
  // never re-dispatched, its branch/worktree/scratch never cleaned (D-06, D-11).
  const bootPaths = getPaths(cfg.queueRoot);
  const recoveries = recover({
    paths: bootPaths,
    staleHeartbeatMs: cfg.staleHeartbeatMs,
    worktreeExists: worktree.exists,
  });
  for (const r of recoveries) await announceRecovery(r, bootPaths, cfg.notify, recoveryLogsRoot(bootPaths, cfg.logsRoot));

  // F-W5-7: at startup, finalize any ready-for-review cycle whose PR was merged
  // while the daemon was down (operator merged, nothing re-confirmed it).
  await runFinalizeSweep(opts.phaseWiring);
  // D-20: at startup, drain any review work-items appended while the daemon
  // was down (the operator sent back; the cycle must re-run them in place).
  await runDrainSweep(opts.phaseWiring, cfg.queueRoot);
  // Stage C: dispatch any flow-trigger run-requests staged while down.
  runFlowTriggerSweep();
  // R2-04 (D-23): arm the cron triggers declared across studio/flows/*.
  runCronSync();

  const inFlight = new Map<string, Promise<void>>();
  let stop = false;

  // F-22: live stdout in interactive mode. The scheduler-level `notify` calls
  // already print cycle-boundary events; the per-cycle event tee surfaces
  // intra-cycle progress (PM start/end, per-WI dev-loop start/end, review,
  // reflection). Quiet enough to leave running, loud enough to trust.
  // Enabled in both modes — once-mode is the typical validation entry point.
  const tee = makeProgressTee();

  // F-25: track which initiative IDs we've already announced as "blocked" so
  // the idle stdout doesn't repeat the same line every poll cycle (5s).
  const announcedBlocked = new Set<string>();

  const haltWatch = createHaltWatch(cfg.queueRoot, { log: (l) => console.log(l), now: () => Date.now() });

  const tick = async (): Promise<boolean> => {
    // The emergency halt (D-03): claim nothing; in-flight work is untouched.
    if (haltWatch()) return inFlight.size > 0;
    while (inFlight.size < cfg.maxConcurrentInitiatives) {
      const pending = listPending(getPaths(cfg.queueRoot));
      if (pending.length === 0) return false;
      // F-25: walk pending files in order, picking the first whose
      // initiative-level dependencies are all in `_queue/done/`. A blocked
      // initiative stays in pending; we just skip past it.
      let claimed: string | null = null;
      let claimedFilename: string | null = null;
      for (const filename of pending) {
        const initiativeId = filename.replace(/\.md$/, '');
        const blockedBy = checkInitiativeDeps(filename, getPaths(cfg.queueRoot));
        if (blockedBy.length > 0) {
          if (!announcedBlocked.has(initiativeId)) {
            console.log(
              `[serve] skipping ${initiativeId} — blocked by ${blockedBy.join(', ')}`,
            );
            announcedBlocked.add(initiativeId);
          }
          continue;
        }
        announcedBlocked.delete(initiativeId);
        // M3-6: skip initiatives refused as non-contract-ready, within the
        // bounded re-check window (NON_TERMINAL_RECHECK_MS) — re-claiming every
        // 5 s would churn an inFlight slot and spam stdout. The manifest stays
        // in pending/; the next claim attempt past the window re-validates, no
        // restart required.
        if (isNonTerminalRefused(initiativeId)) continue;
        const c = claim(filename, getPaths(cfg.queueRoot));
        if (c) {
          claimed = c;
          claimedFilename = filename;
          break;
        }
      }
      if (!claimed || !claimedFilename) return inFlight.size > 0;
      // Capture the filename for the closure so a later loop iteration's
      // reassignment of `claimedFilename` can't shadow this entry's cleanup.
      const fn: string = claimedFilename;
      const promise = runOne(claimed, fn, cfg, tee, opts.phaseWiring, () => stop).finally(() => {
        inFlight.delete(fn);
      });
      inFlight.set(fn, promise);
      if (cfg.mode === 'once') break;
    }
    return inFlight.size > 0;
  };

  if (cfg.mode === 'once') {
    await tick();
    await Promise.allSettled(inFlight.values());
    stopAllCronTriggers();
    return;
  }

  // F-22: signal handlers wire the existing `stop` flag so Ctrl+C drains
  // in-flight cycles cleanly instead of hard-killing the Node process. A
  // second signal force-exits — recovers the operator's intent if the drain
  // hangs (e.g., a wedged SDK call). Heartbeat + queue state is recoverable
  // either way thanks to the recovery sweep, but a clean drain is cheaper.
  const startedAt = performance.now(); // monotonic — forge-8vfn.7.6.50
  let signalCount = 0;
  const onSignal = (sig: NodeJS.Signals): void => {
    signalCount += 1;
    if (signalCount === 1) {
      stop = true;
      const n = inFlight.size;
      console.log(
        `\n[serve] received ${sig} — ${n === 0 ? 'idle, exiting' : `draining ${n} in-flight cycle(s); send ${sig} again to force-quit`}`,
      );
    } else {
      console.log(`[serve] received second ${sig} — force-quitting`);
      process.exit(130);
    }
  };
  process.on('SIGINT', onSignal);
  process.on('SIGTERM', onSignal);

  // F-22: idle tick — once a minute, print a one-liner showing queue depth
  // and uptime so the operator knows the process is alive when nothing is
  // happening. Suppressed when stdout isn't a TTY (CI, file capture) so we
  // don't spam log files.
  const showIdle = process.stdout.isTTY && cfg.mode === 'forever';
  const idleTimer = showIdle
    ? setInterval(() => {
        if (stop) return;
        if (inFlight.size > 0) return; // not idle if work is in flight
        const c = counts(getPaths(cfg.queueRoot));
        const upMins = Math.floor((performance.now() - startedAt) / 60_000);
        console.log(
          `[idle] ${inFlight.size} in-flight · ${c.pending} pending · uptime ${upMins}m`,
        );
      }, 60_000)
    : null;

  // F-08 / D-05: periodic crash-recovery sweep. The startup sweep above
  // catches state from prior crashes; this catches a manifest no live runOne
  // of THIS process owns (a wedged own run is the flow's wedge-kill's, never a sweep's).
  // Cleared at shutdown so the process can exit cleanly.
  const recoverTimer = setInterval(() => {
    void runRecoverySweep(cfg, (filename) => inFlight.has(filename));
    // F-W5-7: also re-confirm ready-for-review cycles the operator has merged,
    // then (D-20) drain any review work-items appended since the last sweep.
    void runFinalizeSweep(opts.phaseWiring).then(() => runDrainSweep(opts.phaseWiring, cfg.queueRoot)).then(() => runCronSync());
    // Stage C: dispatch any flow-trigger run-requests (on:complete chaining).
    runFlowTriggerSweep();
  }, cfg.recoverIntervalMs);

  console.log(
    `[serve] forever-mode · maxConcurrent=${cfg.maxConcurrentInitiatives} · poll=${cfg.pollIntervalMs}ms · Ctrl+C to drain`,
  );

  try {
    // Forever loop.
    for (;;) {
      if (stop) break;
      const hasWork = await tick();
      if (!hasWork) {
        await sleep(cfg.pollIntervalMs);
      } else {
        await Promise.race([sleep(cfg.pollIntervalMs), Promise.all(inFlight.values())]);
      }
    }
  } finally {
    clearInterval(recoverTimer);
    if (idleTimer) clearInterval(idleTimer);
    process.off('SIGINT', onSignal);
    process.off('SIGTERM', onSignal);
    stopAllCronTriggers();
  }

  if (inFlight.size > 0) {
    console.log(`[serve] waiting on ${inFlight.size} in-flight cycle(s) before exit…`);
  }
  await Promise.allSettled(inFlight.values());
  console.log('[serve] exited cleanly');
}

/**
 * Sentinel blocker returned by `checkInitiativeDeps` when a manifest's
 * frontmatter cannot be parsed. Fail SAFE: an unreadable manifest must never
 * be treated as ungated/claimable — the scheduler skips it (blocked) and the
 * roadmap shows it as not-ready until the operator repairs it.
 */
export const UNPARSEABLE_MANIFEST_BLOCKER = '<unparseable-manifest>';

/**
 * F-25: the subset of a manifest's `depends_on_initiatives` NOT yet in
 * `done/` ∪ `merged/` (R4-11-F1: `merged` is the same finished dependency on
 * its way to `done/`). An unparseable manifest returns the blocking
 * `UNPARSEABLE_MANIFEST_BLOCKER` sentinel with a loud log (fail safe — never
 * dispatch, never offer, what we cannot read). THE one dependency derivation:
 * the claim gate and the kickoff readiness below both read it.
 */
function unmetDepsAt(manifestPath: string, filename: string, paths: QueuePaths, claimGate: boolean): string[] {
  let deps: string[];
  try {
    const full = parseFullManifest(readFileSync(manifestPath, 'utf8'));
    // plan-everything-before-kickoff: the CLAIM gate holds builds only (no flow_id = a build); a
    // decompose run (forge-architect) drafts its roadmap ahead of its deps.
    if (claimGate && (full.flow_id ?? DEVELOP_FLOW_ID) !== DEVELOP_FLOW_ID) return [];
    deps = full.depends_on_initiatives ?? [];
  } catch (err) {
    console.error(`[scheduler] ${filename}: manifest frontmatter failed to parse — blocking (fail safe): ${err instanceof Error ? err.message : String(err)}`);
    return [UNPARSEABLE_MANIFEST_BLOCKER];
  }
  return deps.filter((depId) => !existsSync(join(paths.done, `${depId}.md`)) && !existsSync(join(paths.merged, `${depId}.md`)));
}

/** The scheduler's CLAIM gate for a `pending/` manifest (exported for tests; the scheduler is the caller). */
export function checkInitiativeDeps(filename: string, paths: QueuePaths): string[] {
  const p = parkedAt(filename, [paths.pending]);
  return p === null ? [] : unmetDepsAt(p, filename, paths, true);
}

/** The first of `dirs` holding `filename`, or null. */
function parkedAt(filename: string, dirs: readonly string[]): string | null {
  return dirs.map((d) => join(d, filename)).find((p) => existsSync(p)) ?? null;
}

/**
 * forge-nk1y.38: READINESS — the deps the NEXT claim waits on. In `pending/`, the claim gate
 * itself. At the Kickoff gate (`ready-for-review/`) the next claim is the BUILD, whatever flow
 * the manifest last ran (it still carries forge-architect). Elsewhere: nothing to judge.
 */
export function unmetBuildDeps(filename: string, paths: QueuePaths): string[] {
  if (parkedAt(filename, [paths.pending]) !== null) return checkInitiativeDeps(filename, paths);
  const p = parkedAt(filename, [paths.readyForReview]);
  return p === null ? [] : unmetDepsAt(p, filename, paths, false);
}

function ensureLayout(cfg: { queueRoot: string; worktreesRoot: string }, projectsRoot: string): void {
  // SEC-02: the projects root is a containment root for manifest
  // `project_repo_path`, and a containment root
  // that does not exist fails CLOSED. `forge studio`'s `layoutDirs` creates the
  // default one, but the DAEMON has its own layout bootstrap and an install that
  // predates this change never had it — so create it here too. The caller
  // passes the CONFIGURED root (`resolveProjectsDir`, the one Studio's roster
  // and the guard read), so the directory created is provably the directory
  // checked against. Direction matters: the gap is a FALSE-REJECTION risk
  // (legitimate manifests refused), never a hole — a missing root can only
  // ever reject.
  for (const p of [cfg.queueRoot, cfg.worktreesRoot, projectsRoot]) {
    if (!existsSync(resolve(p))) mkdirSync(resolve(p), { recursive: true });
  }
  const paths = getPaths(cfg.queueRoot);
  for (const p of [paths.pending, paths.inFlight, paths.readyForReview, paths.merged, paths.done, paths.failed]) {
    if (!existsSync(p)) mkdirSync(p, { recursive: true });
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

// Lightweight status helper: manifest counts per queue state.
export function status(queueRoot = '_queue'): { counts: Record<string, number> } {
  return { counts: counts(getPaths(queueRoot)) };
}

// Terminal-status dispatch + F-27 bounded auto-retry live in
// ./scheduler-dispatch.ts (Phase 3 size split). Re-exported here so the
// public API + test imports are unchanged.
export { dispatchTerminalStatus, decideAutoRetry, MAX_AUTO_RETRIES } from './scheduler-dispatch.ts';
export type {
  DispatchInput,
  DispatchDeps,
  DispatchOutcome,
  AutoRetryDecision,
} from './scheduler-dispatch.ts';

// SPEC §2 (M3-6): re-export claim validator + version-seam utilities
// so tests can import them from the scheduler module without reaching into
// the implementation detail.
export { validateClaimable, isNonTerminalRefused, clearPendingRefusalLog, clearAllPendingRefusalLogs } from './claim-validator.ts';
export type { ClaimValidationResult } from './claim-validator.ts';

// bead forge-8vfn.15: linkProjectDeps + annotateManifest moved to
// scheduler-run-one.ts; re-exported so deep-importers of this module
// (and scheduler.test.ts's dynamic import) keep resolving both names.
export { linkProjectDeps, annotateManifest } from './scheduler-run-one.ts';
