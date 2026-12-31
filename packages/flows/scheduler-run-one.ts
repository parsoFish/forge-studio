/**
 * Scheduler per-initiative dispatch: `runOne` runs ONE claimed initiative
 * end to end (bead forge-8vfn.15 size split — see design.md).
 */

import { readFileSync, writeFileSync, existsSync, mkdirSync, lstatSync, symlinkSync, readdirSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { setInterval, clearInterval } from 'node:timers';

import { getPaths, moveTo, writeHeartbeat } from './queue.ts';
import * as worktree from './worktree.ts';
import { runCycle } from './cycle.ts';
import { flowPathForId } from './flow-runner.ts';
import type { PhaseWiring } from './phase-wiring.ts';
import { parseManifest as parseFullManifest, type InitiativeManifest } from './manifest.ts';
import { defaultConfigPath, FORGE_ROOT, loadConfig, resolveProjectsDir, type EventLogEntry } from '@forge/kernel';
import { notify, type NotifyConfig } from './notify.ts';
import { dispatchTerminalStatus } from './scheduler-dispatch.ts';
import { runDrainSweep } from './scheduler-sweeps.ts';
import { emitOrchestratorEvent } from './orchestrator-event.ts';
import { readPendingFixWorkItems } from './fix-work-items.ts';
import { endMetaIndicatesFailure } from './run-model-derive-status.ts';
import { validateClaimable } from './claim-validator.ts';
import { pruneStaleWiWorktrees } from './wi-worktree.ts';
import { probeRemoteBranch, shouldRefuseFreshAttempt } from './stale-remote-branch-guard.ts';
import { ensureResumeBranch } from './resume-branch.ts';
import { currentBranch } from './pr-branch-sync.ts';
import {
  decideRequeueResume,
  branchHasCommittedWork,
  summarizeWorkItemStatuses,
  readPriorFailureSignalFromLog,
} from './requeue-resume.ts';
import type { SchedulerConfig } from './scheduler.ts'; // type-only: erased, no runtime cycle

/**
 * F-24: link gitignored dependency directories from the source repo into the
 * worktree so `npm test` / `pytest` etc. can actually resolve their imports.
 * Symlinks (not copies) keep this fast — install once at the project level,
 * every cycle's worktree shares it. Idempotent; a missing source is a no-op
 * — row 133 (bead forge-8vfn.8.1.57): the caller must still record that,
 * never let it vanish (see `DepsLinkResult.skipped`).
 *
 * Currently links Node's `node_modules`. Generalise here when forge picks up
 * Python (`.venv`) or Rust (`target`) projects that need similar.
 */
/**
 * What linking a worktree's deps did. `problems`: something it tried and
 * failed at (a symlink or git-exclude write threw) — never swallowed.
 * `skipped`: a dep dir with no source to link — a benign no-op (the ground
 * may not use that dep system, or just isn't provisioned yet), but row 133
 * (bead forge-8vfn.8.1.57): recorded now instead of vanishing silently.
 */
export type DepsLinkResult = { problems: string[]; skipped: string[] };

export function linkProjectDeps(projectRepoPath: string, worktreePath: string): DepsLinkResult {
  const problems: string[] = [];
  const skipped: string[] = [];
  for (const dir of ['node_modules']) {
    const src = resolve(projectRepoPath, dir);
    const dst = resolve(worktreePath, dir);
    if (!existsSync(src)) {
      skipped.push(`${dir} not found at ${src} — nothing to link`);
      continue;
    }
    // Skip if `git worktree add` somehow already produced this path (shouldn't,
    // since it's gitignored, but defend against it). lstatSync, not statSync,
    // so an existing symlink doesn't follow.
    let alreadyExists = false;
    try {
      lstatSync(dst);
      alreadyExists = true;
    } catch {
      /* missing — proceed */
    }
    if (alreadyExists) continue;
    try {
      symlinkSync(src, dst, 'dir');
    } catch (err) {
      problems.push(`could not link ${dst} → ${src}: ${(err as NodeJS.ErrnoException).code ?? (err as Error).message}`);
    }
  }
  // 2026-05-18 fix: forge itself creates the `node_modules` symlink above.
  // A project `.gitignore` of `node_modules/` (trailing slash = directory)
  // does NOT match a *symlink* named `node_modules`, so `git add -A` (the
  // dev-loop boundary commit, and any per-WI agent commit) would sweep the
  // symlink into the PR and merge it to main. Add `node_modules` to THIS
  // worktree's git exclude so no commit path in the worktree can ever stage
  // it — forge-side, non-invasive (does not touch the project's tracked
  // .gitignore), and independent of how the project wrote its rule.
  try {
    const excludePath = execFileSync(
      'git',
      ['-C', worktreePath, 'rev-parse', '--git-path', 'info/exclude'],
      { encoding: 'utf8', stdio: 'pipe' },
    ).trim();
    const abs = resolve(worktreePath, excludePath);
    // A repo initialised without templates has no .git/info/ (forge-1rk5.3 row 137).
    mkdirSync(dirname(abs), { recursive: true });
    const existing = existsSync(abs) ? readFileSync(abs, 'utf8') : '';
    if (!existing.split('\n').some((l) => l.trim() === 'node_modules')) {
      writeFileSync(
        abs,
        existing + (existing && !existing.endsWith('\n') ? '\n' : '') + 'node_modules\n',
      );
    }
  } catch (err) {
    // Never swallowed: without this exclude a `git add -A` in the worktree stages the symlink.
    problems.push(`could not write node_modules into the worktree's git exclude: ${(err as NodeJS.ErrnoException).code ?? (err as Error).message}`);
  }
  return { problems, skipped };
}

/**
 * Build a tee function that prints interesting cycle events to stdout. Filters
 * the firehose down to phase-transition + per-WI signals — enough to know what
 * the system is doing, not so much that it drowns the terminal.
 */
export function makeProgressTee(): (entry: EventLogEntry) => void {
  return (e) => {
    const ts = new Date(e.started_at).toISOString().slice(11, 19);
    const id = e.initiative_id;
    const md = (e.metadata ?? {}) as Record<string, unknown>;
    const cost =
      typeof e.cost_usd === 'number' && e.cost_usd > 0 ? ` · $${e.cost_usd.toFixed(2)}` : '';
    const dur =
      typeof e.duration_ms === 'number' && e.duration_ms > 0
        ? ` · ${formatDur(e.duration_ms)}`
        : '';

    // Cycle boundary
    if (e.phase === 'orchestrator' && e.skill === 'cycle') {
      if (e.event_type === 'start') console.log(`[${ts}] ${id} · cycle started`);
      else if (e.event_type === 'error')
        console.log(`[${ts}] ${id} · cycle ERROR: ${e.message ?? '(no message)'}`);
      return;
    }

    // PM phase
    if (e.phase === 'project-manager' && e.skill === 'project-manager') {
      if (e.event_type === 'start') console.log(`[${ts}] ${id} · PM started`);
      else if (e.event_type === 'error')
        console.log(
          `[${ts}] ${id} · PM FAILED${cost}${dur} · subtype=${md.result_subtype ?? '?'} · WIs=${md.work_item_count ?? '?'}`,
        );
      return;
    }

    // Developer-loop per-WI Ralph
    if (e.phase === 'developer-loop' && e.skill === 'developer-ralph') {
      const wi = md.work_item_id ?? '?';
      if (e.message === 'ralph.start') console.log(`[${ts}] ${id} · ${wi} dev started`);
      else if (e.message === 'ralph.skipped')
        console.log(`[${ts}] ${id} · ${wi} dev skipped (${md.reason ?? '?'})`);
      else if (e.message === 'ralph.end') {
        const status = md.status ?? '?';
        const iters = md.iterations ?? '?';
        const reason = md.stop_reason ? ` · ${md.stop_reason}` : '';
        console.log(`[${ts}] ${id} · ${wi} dev ${status}${cost} · iters=${iters}${reason}`);
      }
      return;
    }

    // Developer-loop phase summary
    if (e.phase === 'developer-loop' && e.event_type === 'end' && md.work_item_count) {
      console.log(
        `[${ts}] ${id} · dev-loop summary · ${md.complete}/${md.work_item_count} complete · ${md.failed} failed${cost}${dur}`,
      );
      return;
    }

    // Review phase
    if (e.phase === 'review-loop') {
      if (e.event_type === 'start') console.log(`[${ts}] ${id} · review started`);
      else if (e.event_type === 'end')
        console.log(
          `[${ts}] ${id} · review ${md.verdict ?? md.status ?? 'done'}${cost}${dur}`,
        );
      else if (e.event_type === 'error')
        console.log(`[${ts}] ${id} · review ERROR: ${e.message ?? '(no message)'}`);
      return;
    }

    // Reflection phase
    if (e.phase === 'reflection') {
      if (e.event_type === 'start') console.log(`[${ts}] ${id} · reflection started`);
      else if (e.event_type === 'end') // row 207: a lost reflection's own end is marked failed
        console.log(`[${ts}] ${id} · reflection ${endMetaIndicatesFailure(e.metadata) ? 'FAILED' : 'done'}${cost}${dur}`);
      else if (e.event_type === 'error')
        console.log(`[${ts}] ${id} · reflection FAILED: ${e.message ?? '(no message)'}`);
      return;
    }
  };
}

function formatDur(ms: number): string {
  if (ms < 1000) return `${ms}ms`;
  const s = Math.round(ms / 1000);
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  const r = s % 60;
  return r === 0 ? `${m}m` : `${m}m${r}s`;
}

/** True iff `dir` exists and contains at least one entry (a directory artifact). */
function nonEmptyDir(dir: string): boolean {
  try {
    return existsSync(dir) && readdirSync(dir).length > 0;
  } catch {
    return false;
  }
}

export async function runOne(
  manifestPath: string,
  filename: string,
  // logsRoot (forge-8vfn.8.1.10): ABSOLUTE; omitted ⇒ `<forgeRoot>/_logs`.
  cfg: Required<Omit<SchedulerConfig, 'notify' | 'logsRoot'>> & { notify: NotifyConfig; logsRoot?: string },
  tee: ((entry: EventLogEntry) => void) | undefined,
  wiring: PhaseWiring,
  isStopping: () => boolean = () => false, // forge-mfv5.1.27: the scheduler's SIGTERM stop flag
): Promise<void> {
  const paths = getPaths(cfg.queueRoot);
  const heartbeat = setInterval(() => {
    writeHeartbeat(filename, paths);
  }, cfg.heartbeatIntervalMs);
  // Hoisted so the stale-branch guard and its cleanup can reach it.
  const forgeRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
  const logsRoot = cfg.logsRoot ? resolve(cfg.logsRoot) : resolve(forgeRoot, '_logs');
  // Hold the handle outside the try so the finally block can clean it up
  // regardless of which path produced the result (success, failed, threw).
  let wtHandle: worktree.WorktreeHandle | null = null;
  // F-28: track whether the cycle landed in a "human-resolves-this" state so
  // the finally block can preserve the worktree + branch instead of deleting
  // the only surviving copy of the work. Set inside the try after runCycle
  // returns; defaults to false (clean up like before for thrown errors).
  let preserveWorktree = false;
  // bead forge-8vfn.8.1.8: set only when the branch was absent on origin before this attempt.
  let staleBranchOwnedByThisAttempt: {
    branch: string;
    projectRepoPath: string;
    initiativeId: string;
  } | null = null;
  let cycleFailed = false; // a 'failed' result, or a thrown exception
  // row 163 (S10 run 42, ruling 1899): the just-finished cycle's own log path
  // (CycleResult.log_path — the exact file `createLogger` wrote), so the
  // cleanup below can read its `failure_classification` event and decide
  // resumability via the SAME predicate `forge requeue` uses. Null when the
  // attempt never reached a `runCycle` result at all (claim refused, or an
  // exception thrown from this function's own scaffolding).
  let cycleLogPath: string | null = null;
  try {
    const manifest = parseManifest(manifestPath);
    if (tee) console.log(`[serve] claimed: ${manifest.initiativeId} (${manifest.project})`);

    // Hoisted above the worktree-strategy block below (which also needs it):
    // validateClaimable reads any work items the architect cycle's `pm` node
    // already preserved here (S9/DEC-3 hand-off) — forge-8vfn.8.5.18.
    const expectedWtPath = resolve(cfg.worktreesRoot, manifest.initiativeId);

    // SPEC §2 (M3-6): claim-time validation — refuse before worktree/cycle.
    // S8/DEC-3: pass the flow the manifest names (forge-cycle default retired);
    // a manifest with no flow_id is refused by validateClaimable.
    const claimCheck = validateClaimable(
      manifest.initiativeId,
      manifest.projectRepoPath,
      forgeRoot,
      manifest.changeClass,
      manifest.flowId ? flowPathForId(manifest.flowId) : undefined,
      expectedWtPath,
    );
    if (!claimCheck.ok) {
      emitOrchestratorEvent(logsRoot, manifest.initiativeId, 'error', 'claim.refused', {
        reason: claimCheck.reason,
        terminal: claimCheck.terminal,
      });
      if (claimCheck.terminal) {
        // Terminal refusals (invalid/locked flow) → move to failed/ permanently.
        console.error(
          `[serve] ${manifest.initiativeId} — claim refused (terminal): ${claimCheck.reason}`,
        );
        moveTo(filename, 'failed', paths);
        await notify(
          {
            type: 'failed',
            title: `Claim refused (terminal): ${manifest.initiativeId}`,
            body: claimCheck.reason,
          },
          cfg.notify,
        );
        return; // runOne done — no worktree, no cycle
      } else {
        // Non-terminal (project not contract-ready): move back to pending/ and
        // log once. validateClaimable already recorded this initiativeId in the
        // skip-set (bounded by NON_TERMINAL_RECHECK_MS) so tick() will not
        // re-claim it on the next few polls — no inFlight slot churn. Past that
        // window the next claim attempt re-checks on its own; no restart needed.
        moveTo(filename, 'pending', paths);
        // 7.6.18: the surfaces read the MANIFEST, not this log. Clause NAMES only — the prose has colons, and `annotateManifest` writes raw.
        annotateManifest(join(paths.pending, filename), { claim_blocked_clauses: claimCheck.blockedClauses ?? '' });
        console.warn(`[serve] ${manifest.initiativeId} — claim refused (non-terminal, left in pending): ${claimCheck.reason}`);
        return; // runOne done — isNonTerminalRefused() guards polls within the window
      }
    }

    // Record the flow version at claim time (edit-lock seam, SPEC §2).
    // If the on-disk flow version changes mid-run the runner warns (M4 will enforce).
    annotateManifest(manifestPath, { flow_version: String(claimCheck.flowVersion), claim_blocked_clauses: '' });

    const branch = `forge/${manifest.initiativeId}`;
    // D-06 + S9: reuse a PRESERVED worktree rather than `worktree.add`, which
    // self-heals by rm-rf'ing the path — wiping the gitignored `.forge/work-items/`
    // + `.forge/unifier-items/` + per-WI commits that live untracked there. Two
    // cases need the preserved tree:
    //   - a resume marker: 'integrate' crash recovery (D-06) or 'develop'
    //     fix-loop re-entry (D-20) — both run against the per-WI commits.
    //   - architect→develop hand-off (S9/DEC-3): the forge-architect cycle parked
    //     at ready-for-review with pm's `.forge/work-items/`; the develop run's
    //     dev node consumes them. `resume_from` is cleared on the hand-off, so this
    //     case is detected by the preserved work-items, not the resume marker.
    // A fresh cycle (no preserved worktree) falls through to `worktree.add`.
    const worktreePresent = worktree
      .list(manifest.projectRepoPath)
      .some((w) => resolve(w.path) === expectedWtPath);
    const handoffWorkItemsPresent =
      worktreePresent && nonEmptyDir(resolve(expectedWtPath, '.forge', 'work-items'));
    const strategy = worktree.decideWorktreeStrategy({
      resumeMarkerPresent: manifest.resumeFrom !== undefined,
      worktreePresent,
      handoffWorkItemsPresent,
    });
    // bead forge-8vfn.8.1.8: probe origin for EVERY attempt, 'reuse' included —
    // a hand-off/resume can still be the FIRST attempt to push this branch (row
    // 93(b): the architect never pushed it), so ownership for cleanup below must
    // not depend on strategy. Record ownership only when the branch was ABSENT
    // before this attempt; never on one merely found (it may legitimately be
    // the hand-off's/a resume's own prior push).
    const probe = probeRemoteBranch(manifest.projectRepoPath, branch);
    // row 93 fail-closed: ownership only on a confirmed ABSENT, never UNKNOWN.
    if (probe.status === 'absent') {
      staleBranchOwnedByThisAttempt = {
        branch,
        projectRepoPath: manifest.projectRepoPath,
        initiativeId: manifest.initiativeId,
      };
    }
    // forge-mfv5.1.47 (D-06): a RESUME settles its branch before any worktree step (resume-branch.ts)
    // and reuses only a worktree that is ON that branch; a refusal names why and runs nothing.
    if (manifest.resumeFrom !== undefined) {
      const settled = ensureResumeBranch({ projectRepoPath: manifest.projectRepoPath, branch });
      const wtBranch = settled.ok && strategy === 'reuse' ? currentBranch(expectedWtPath) : branch;
      const reason = !settled.ok ? settled.reason : wtBranch !== branch ? `the preserved worktree ${expectedWtPath} is on ${wtBranch ?? 'a detached HEAD'}, not ${branch} — refusing to resume on it` : null;
      if (reason !== null) {
        emitOrchestratorEvent(logsRoot, manifest.initiativeId, 'error', 'resume-branch.refused', { branch, resume_from: manifest.resumeFrom, reason });
        moveTo(filename, 'failed', paths);
        await notify({ type: 'failed', title: `Resume refused: ${manifest.initiativeId}`, body: reason }, cfg.notify);
        return;
      }
      if (settled.ok) emitOrchestratorEvent(logsRoot, manifest.initiativeId, 'log', 'resume-branch.settled', { branch, action: settled.action, sha: settled.sha, origin_unknown: settled.originUnknown ?? null });
    }
    if (strategy === 'reuse') {
      const why = manifest.resumeFrom ? `resume-from-${manifest.resumeFrom}` : 'architect→develop hand-off';
      if (tee) console.log(`[serve] ${why}: reusing preserved worktree ${expectedWtPath}`);
      wtHandle = { path: expectedWtPath, branch, projectRepoPath: manifest.projectRepoPath };
    } else if (probe.status === 'unknown') {
      // row 93 fail-closed: refuse on UNKNOWN too, rather than assume absent
      // (the defect this reopened for) — an environment failure, retryable.
      const reason = `could not determine whether refs/heads/${branch} exists on origin (${probe.lookup} lookup failed: ${probe.reason}) — refusing rather than assuming absent.`;
      emitOrchestratorEvent(logsRoot, manifest.initiativeId, 'error', 'stale-remote-branch.probe-failed', {
        branch,
        lookup: probe.lookup,
        reason: probe.reason,
      });
      console.error(`[serve] ${manifest.initiativeId} — attempt refused (probe failed, retryable): ${reason}`);
      moveTo(filename, 'failed', paths);
      await notify(
        { type: 'failed', title: `Stale-branch probe failed for ${manifest.initiativeId}`, body: reason },
        cfg.notify,
      );
      return; // runOne done — no worktree, no cycle, zero agent spend, no ownership recorded
    } else {
      // bead forge-8vfn.8.1.8: fail fast, before any spend — fresh ('add') only; 'reuse' owns its own branch,
      // and so does a resume (forge-mfv5.1.47: its origin branch is the pushed work it was just settled onto).
      if (manifest.resumeFrom === undefined && shouldRefuseFreshAttempt(probe)) {
        const sha = probe.sha;
        const reason = `refs/heads/${branch} (${sha.slice(0, 8)}) already exists on origin from a prior, abandoned attempt and no PR is open for it. Delete or rename the remote branch, then re-dispatch — never auto-retried, never force-pushed.`;
        emitOrchestratorEvent(logsRoot, manifest.initiativeId, 'error', 'stale-remote-branch.refused', {
          branch,
          sha,
        });
        console.error(`[serve] ${manifest.initiativeId} — claim refused (terminal): ${reason}`);
        moveTo(filename, 'failed', paths);
        await notify(
          { type: 'failed', title: `Stale remote branch blocks ${manifest.initiativeId}`, body: reason },
          cfg.notify,
        );
        return; // runOne done — no worktree, no cycle, zero agent spend
      }
      wtHandle = worktree.add({
        projectRepoPath: manifest.projectRepoPath,
        branch,
        worktreesRoot: cfg.worktreesRoot,
        initiativeId: manifest.initiativeId,
        resume: manifest.resumeFrom !== undefined,
      });
    }
    // F-24: link the project's installed dependencies into the worktree.
    // `git worktree add` only checks out tracked files, but `node_modules/`
    // is gitignored — without this, `npm test` fails at module resolution
    // before any test runs, and the dev-loop wedges trying to "fix" what
    // looks like a broken codebase. Idempotent — a missing source is a no-op.
    const depsLink = linkProjectDeps(manifest.projectRepoPath, wtHandle.path);
    if (depsLink.problems.length > 0) {
      emitOrchestratorEvent(logsRoot, manifest.initiativeId, 'error', 'deps.link-problem', { problems: depsLink.problems, worktree: wtHandle.path });
    }
    // row 133 (bead forge-8vfn.8.1.57): `validateClaimable` above already
    // refuses a claim whose declared gate NEEDS node_modules and finds none
    // (the DEPS clause, claim-validator.ts via runPreflight's
    // requireRunnableGate) — that case never reaches here. A skip reaching
    // this point means the gate does not need node_modules: a benign no-op,
    // but no longer silent — it is now named.
    if (depsLink.skipped.length > 0) {
      emitOrchestratorEvent(logsRoot, manifest.initiativeId, 'log', 'deps.link-skipped', {
        skipped: depsLink.skipped,
        worktree: wtHandle.path,
      });
    }
    annotateManifest(manifestPath, { worktree_path: wtHandle.path });

    // Phase 4 step 9 (plan risk R7): before this attempt dispatches any of
    // its OWN per-WI worktrees, sweep any left behind by a PRIOR attempt of
    // the SAME initiative — a mid-fan-out crash, or an operator `forge
    // requeue` (which only ever preserves/wipes the CYCLE worktree; it has
    // no notion of per-WI scratch). Per-WI worktrees are pure scratch
    // (D-06 preserves only the cycle worktree), so it is always safe to
    // sweep them here, before any WI has been dispatched for this fresh
    // attempt — regardless of whether `strategy` above was 'reuse' or
    // 'add'. `createWiWorktree`'s own per-call self-heal (wi-worktree.ts)
    // stays as the second line of defense for anything this sweep misses.
    const wiSweep = pruneStaleWiWorktrees({
      projectRepoPath: manifest.projectRepoPath,
      worktreesRoot: cfg.worktreesRoot,
      initiativeId: manifest.initiativeId,
      logsRoot,
    });
    if (tee && (wiSweep.prunedPaths.length > 0 || wiSweep.prunedBranches.length > 0)) {
      console.log(
        `[serve] ${manifest.initiativeId} — pruned ${wiSweep.prunedPaths.length} leftover per-WI worktree(s) and ${wiSweep.prunedBranches.length} branch(es) from a prior attempt`,
      );
    }

    const result = await runCycle({
      initiativeId: manifest.initiativeId,
      manifestPath,
      projectRepoPath: manifest.projectRepoPath,
      worktreePath: wtHandle.path,
      logsRoot,
      // D-06: thread the resume marker into the cycle so it skips PM +
      // per-WI dev-loop and runs only the unifier + downstream phases.
      resumeFrom: manifest.resumeFrom,
      // forge-mfv5.1.37: a reused branch (the Kickoff hand-off) is rebased onto main at entry.
      reusesPreservedWorktree: strategy === 'reuse',
      eventTee: tee,
      // No verdict provider is threaded in: the review verdict arrives
      // out-of-band as a UI action. D-20: a send-back appends UWIs the drain
      // runs in place; the cycle never blocks waiting on an operator. The
      // review phase opens the PR and stops at ready-for-review.
    }, wiring);

    cycleLogPath = result.log_path;
    if (tee) console.log(`[serve] ${manifest.initiativeId} · cycle ${result.status}`);
    // F-28 + Phase 6: any cycle outcome that ends with the manifest in
    // `ready-for-review/` means a human will look at the work next.
    // Deleting the worktree + branch here would erase the only copy of the
    // changes (the report has the diff text but not a working tree).
    // Preserve in those states; cleanup happens when the operator merges
    // the PR (closure aligns local↔remote) or resolves via the review CLI.
    // `pr-open` (G9: review gate passed, PR awaiting the operator's merge)
    // MUST preserve — the operator needs the branch/worktree until they
    // merge in GitHub; the next cycle re-trigger confirms + aligns.
    // 2026-05-25 (claude-harness overnight run): `failed` also preserves.
    // The common failure mode in cycles 6/8/9 was dev-loop completed
    // successfully but the unifier wedged at iteration-budget. Cleaning
    // up the worktree wiped the dev-loop's committed work, forcing a
    // full retry from scratch. Preserving on `failed` lets `forge
    // requeue` salvage the work (the per-WI commits + tests stay on
    // the branch). `forge requeue --reset-retries` is the operator's
    // explicit cleanup signal — preserved worktrees only get garbage-
    // collected when the operator decides.
    preserveWorktree =
      result.status === 'pr-open' ||
      result.status === 'ready-for-review' ||
      result.status === 'awaiting-kickoff' ||
      result.status === 'failed';
    cycleFailed = result.status === 'failed';
    await dispatchTerminalStatus(
      {
        filename,
        manifest: { initiativeId: manifest.initiativeId, project: manifest.project },
        result,
      },
      {
        paths,
        notifyFn: (event) => notify(event, cfg.notify),
      },
    );
    // forge-mfv5.1.27: a fix round parked by a red merge gate re-enters NOW through
    // the D-20 drain (this manifest only), never waiting on the 5-min sweep timer.
    // Never while serve is stopping (SIGTERM); an unreadable fix-WI queue skips it, never failing the attempt.
    const fixPending = result.status === 'ready-for-review' && !isStopping() ? readPendingFixWorkItems(wtHandle.path) : [];
    if (Array.isArray(fixPending) && fixPending.length > 0) {
      await runDrainSweep(wiring, cfg.queueRoot, { only: filename, logsRoot });
    }
  } catch (err) {
    cycleFailed = true;
    // A throw outside `runCycle` (e.g. `worktree.add`) reaches no cycle log: this event is its only record.
    const reason = err instanceof Error ? err.message : String(err);
    emitOrchestratorEvent(logsRoot, filename.replace(/\.md$/, ''), 'error', 'attempt.threw', { reason });
    console.error(`[serve] ${filename} — attempt threw: ${reason}`);
    if (existsSync(join(paths.inFlight, filename))) {
      try {
        moveTo(filename, 'failed', paths);
      } catch {
        /* best-effort — manifest may have moved during throw */
      }
    }
    await notify(
      {
        type: 'failed',
        title: `Failed: ${filename}`,
        body: err instanceof Error ? err.message : String(err),
      },
      cfg.notify,
    );
  } finally {
    clearInterval(heartbeat);
    // row 163 (S10 run 42, ruling 1899): a branch this attempt pushed is kept
    // whenever its own failure is RESUMABLE. The remote branch is the sole
    // backup of the pushed WI work once the worktree is lost — S10 run 42
    // survived a stop-mid-flight only because the resumed attempt re-pushed
    // WI-1; deleting the branch of a run that is ABOUT to be resumed
    // (operator-stop, a cost ceiling, or any other halt `forge requeue` would
    // resume) throws that work away for nothing. Reuse `decideRequeueResume`,
    // the SAME predicate `forge requeue` uses, rather than a second, ad hoc
    // "was this a clean halt" detector here.
    let resumableHalt = false;
    if (cycleFailed && staleBranchOwnedByThisAttempt) {
      const { branch, projectRepoPath, initiativeId } = staleBranchOwnedByThisAttempt;
      const priorFailure = cycleLogPath
        ? readPriorFailureSignalFromLog(cycleLogPath)
        : { environment: false, cleanBoundaryHalt: false };
      const resumeDecision = decideRequeueResume({
        environmentFailure: priorFailure.environment,
        cleanBoundaryHalt: priorFailure.cleanBoundaryHalt,
        resumeFromPlan: priorFailure.resumeFrom === 'plan',
        resumeFromPrOpen: priorFailure.resumeFrom === 'pr-open',
        resumeFromReview: priorFailure.resumeFrom === 'review',
        worktreePresent: wtHandle !== null && existsSync(wtHandle.path),
        branchHasWork: branchHasCommittedWork(projectRepoPath, branch),
        workItems: wtHandle !== null ? summarizeWorkItemStatuses(wtHandle.path) : null,
        pendingFixWorkItems: wtHandle === null ? 0 : [readPendingFixWorkItems(wtHandle.path)].map((p) => (Array.isArray(p) ? p.length : 1))[0], // unreadable keeps the branch
      });
      resumableHalt = resumeDecision.resume;
      if (resumableHalt) {
        emitOrchestratorEvent(logsRoot, initiativeId, 'log', 'stale-remote-branch.kept-resumable', {
          branch,
          reason: resumeDecision.reason,
        });
        if (tee) {
          const msg = `kept remote branch ${branch} (resumable): ${resumeDecision.reason}`;
          console.log(`[serve] ${initiativeId} — ${msg}`);
        }
      }
    }
    // bead forge-8vfn.8.1.8: delete ONLY a branch this attempt pushed, never a force-push. Best-effort.
    if (cycleFailed && staleBranchOwnedByThisAttempt && !resumableHalt) {
      const { branch, projectRepoPath, initiativeId } = staleBranchOwnedByThisAttempt;
      try {
        const probe = probeRemoteBranch(projectRepoPath, branch);
        if (probe.status === 'unknown') {
          // row 93 fail-closed: never delete on UNKNOWN — it may hide an open PR.
          emitOrchestratorEvent(logsRoot, initiativeId, 'error', 'stale-remote-branch.cleanup-failed', {
            branch,
            lookup: probe.lookup,
            reason: probe.reason,
          });
        } else if (probe.status === 'present' && probe.openPr === 'none') {
          execFileSync('git', ['-C', projectRepoPath, 'push', 'origin', '--delete', branch], { stdio: 'pipe' });
          emitOrchestratorEvent(logsRoot, initiativeId, 'log', 'stale-remote-branch.cleaned-up', {
            branch,
            sha: probe.sha,
          });
          if (tee) {
            console.log(`[serve] ${initiativeId} — deleted remote branch ${branch} (pushed by this failed attempt, no open PR)`);
          }
        }
      } catch (err) {
        // row 93 fail-closed: never swallow silently — stays visible.
        emitOrchestratorEvent(logsRoot, initiativeId, 'error', 'stale-remote-branch.cleanup-failed', {
          branch,
          reason: err instanceof Error ? err.message : String(err),
        });
      }
    }
    // F-09 + F-28: clean up the worktree + scratch branch on terminal states
    // only. `merged` (cycle.ts already deleted the branch via gh pr merge),
    // `failed`, or thrown errors all clean up. `ready-for-review` preserves
    // the worktree for the operator's next step in Studio.
    if (wtHandle && !preserveWorktree) {
      try {
        worktree.cleanup(wtHandle);
      } catch {
        /* best-effort — the cleanup helper itself swallows; this catches any unexpected throw */
      }
    }
    if (wtHandle && preserveWorktree && tee) {
      console.log(
        `[serve] preserved worktree: ${wtHandle.path} (branch ${wtHandle.branch}) — the next step is on the initiative's card on the project roadmap in Studio`,
      );
    }
  }
}

type ParsedManifest = {
  initiativeId: string;
  project: string;
  projectRepoPath: string;
  /** D-34's manifest `class` — checked against the resolved flow's
   *  `accepts` list at claim time (seam F6 half 1, spec §5 item 8). */
  changeClass: InitiativeManifest['class'];
  /** The Studio flow this manifest runs under (S8/DEC-3 — required; no default). */
  flowId?: string;
  /**
   * D-06 (successor develop flow, R4-10-F6) / D-20: resume the cycle
   * against the preserved worktree — 'integrate' skips PM + the per-WI dev-loop and
   * re-enters at the post-develop `integrate` node (WI commits already present);
   * 'develop' (D-20 send-back re-entry) rebase-skips PM and RUNS the dev loop.
   * 'plan' (row 157) rebases and STILL RUNS PM — it is the phase that failed.
   * 'pr-open' (row 122) skips PM, the dev-loop AND the whole post-develop band
   * (integrate, adversarial-review) — only the review node re-runs.
   */
  resumeFrom?: 'integrate' | 'develop' | 'plan' | 'pr-open' | 'review';
};

function parseManifest(path: string): ParsedManifest {
  const m = parseFullManifest(readFileSync(path, 'utf8'));
  return {
    initiativeId: m.initiative_id,
    project: m.project,
    // No `project_repo_path`: the project lives in the configured projects dir —
    // the one resolver Studio's roster and the claim gate read — not a cwd-relative `projects/`.
    projectRepoPath: m.project_repo_path || resolve(resolveProjectsDir(FORGE_ROOT, loadConfig(defaultConfigPath(FORGE_ROOT))), m.project),
    changeClass: m.class,
    flowId: m.flow_id,
    resumeFrom: m.resume_from,
  };
}

export function annotateManifest(path: string, fields: Record<string, string>): void {
  const content = readFileSync(path, 'utf8');
  const fmMatch = content.match(/^---\n([\s\S]*?)\n---/);
  if (!fmMatch) return;
  let fm = fmMatch[1];
  for (const [k, v] of Object.entries(fields)) {
    // Consume the key line AND any indented continuation lines: serializeManifest
    // (js-yaml) folds long values into `key: >-\n  value` block scalars, and a
    // single-line replace would leave the continuation behind — the manifest then
    // parses as the value doubled ("path path").
    const re = new RegExp(`^${k}:[^\\n]*(?:\\n[ \\t]+[^\\n]*)*`, 'm');
    if (re.test(fm)) {
      fm = fm.replace(re, `${k}: ${v}`);
    } else {
      fm += `\n${k}: ${v}`;
    }
  }
  const updated = content.replace(/^---\n[\s\S]*?\n---/, `---\n${fm}\n---`);
  writeFileSync(path, updated);
}
