/**
 * kb-job-state.ts (W7-B2, knowledge-05) — the ONE derivation of "is any
 * KB-mutating job currently running for this kb?", and the per-KB queue those
 * jobs run on.
 *
 * Both sides read the SAME per-KB active-job fact:
 *   - the bridge routes 409 a second mutating dispatch while one is running
 *     (enforced end-to-end, never UI-only — declared-data-fails-open);
 *   - the UI's action group disables the other buttons with the reason.
 *
 * Standalone on purpose: imports NOTHING from the other knowledge modules,
 * so `packages/knowledge/bridge-studio-kbs.ts` (which `packages/knowledge/bridge-studio-kb-drain.ts`
 * imports from) and the drain module can BOTH use it without an import
 * cycle. The reader below mirrors an on-disk format owned elsewhere —
 * `_logs/_kb-drain-<runId>/status.json` (written by kb-drain-store's
 * `writeKbDrainStatus`).
 */

import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

/** A 'running' drain status whose `updatedAt` stopped moving past this is a
 *  DEAD run — the drain loop heartbeats `updatedAt` every
 *  KB_DRAIN_HEARTBEAT_MS (packages/knowledge/bridge-studio-kb-drain.ts), so 45s of silence
 *  means the in-process loop is gone (bridge restarted mid-drain). Shared by
 *  the cancel route's forced-terminal branch and the active-job derivation
 *  below. */
export const KB_DRAIN_STALE_MS = 45_000;

export type KbActiveJob = { kind: 'drain'; runId: string } | null;

function readJsonFile(path: string): Record<string, unknown> | null {
  try {
    if (!existsSync(path)) return null;
    return JSON.parse(readFileSync(path, 'utf8')) as Record<string, unknown>;
  } catch {
    return null;
  }
}

function listLogDirs(forgeRoot: string): string[] {
  const logsRoot = join(forgeRoot, '_logs');
  try {
    return existsSync(logsRoot) ? readdirSync(logsRoot) : [];
  } catch {
    return [];
  }
}

// Why: design.md § Brain-lint truthfulness axis (forge-mfv5.3.4)
export function kbDrainRunIdsFor(forgeRoot: string, kbId: string): string[] {
  const dirPrefix = '_kb-drain-';
  const runIdPrefix = `${kbId}-drain-`;
  const ids: string[] = [];
  for (const name of listLogDirs(forgeRoot)) {
    if (!name.startsWith(dirPrefix)) continue;
    const runId = name.slice(dirPrefix.length);
    if (runId.startsWith(runIdPrefix)) ids.push(runId);
  }
  return ids;
}

/** The active drain run for `kbId`, if a LIVE one exists (state 'running'
 *  with a heartbeat-fresh `updatedAt`). A stale 'running' status is reported
 *  separately so the cancel route can force-terminate it. */
export function findLiveDrain(
  forgeRoot: string,
  kbId: string,
  nowMs: number = Date.now(),
): { runId: string; live: boolean } | null {
  for (const runId of kbDrainRunIdsFor(forgeRoot, kbId)) {
    const status = readJsonFile(join(forgeRoot, '_logs', `_kb-drain-${runId}`, 'status.json'));
    if (!status || status['state'] !== 'running') continue;
    const updatedMs = typeof status['updatedAt'] === 'string' ? new Date(status['updatedAt']).getTime() : NaN;
    const live = Number.isFinite(updatedMs) && nowMs - updatedMs <= KB_DRAIN_STALE_MS;
    return { runId, live };
  }
  return null;
}

/**
 * The one KB-mutating job currently running for `kbId`, or null.
 */
export function deriveKbActiveJob(forgeRoot: string, kbId: string, nowMs: number = Date.now()): KbActiveJob {
  const drain = findLiveDrain(forgeRoot, kbId, nowMs);
  return drain?.live ? { kind: 'drain', runId: drain.runId } : null;
}

/** The operator-facing reason a mutating dispatch is refused while `job` is
 *  active — ONE wording shared by every 409 and the UI's disabled-button
 *  hint, so the two can never drift. */
export function activeJobReason(job: NonNullable<KbActiveJob>): string {
  return `a drain-to-green run is active for this kb (${job.runId}) — wait for it to finish or cancel it`;
}

// ---------------------------------------------------------------------------
// Per-KB serialization of the jobs that write a KB's files
// ---------------------------------------------------------------------------

/**
 * One `Promise` chain per kbId is the queue. A drain run and the write of an
 * approved kb-cleanup draft both go through it, so two of them against the
 * same KB never edit the same on-disk file at once.
 */
const kbWriteQueues = new Map<string, Promise<unknown>>();

/** Fire-and-forget dispatch defer: long enough that a queued run never lands
 *  inline with (and complete before) the dispatching request's own HTTP
 *  response finishes round-tripping — a same-turn completion (a bare
 *  `.then()` is only a MICROtask, which drains before the response is even
 *  flushed) would let a run's on-disk mutations race ahead of both the
 *  response that reports its `runId` and any other in-flight request against
 *  the same KB. */
const CONSOLIDATE_DISPATCH_DEFER_MS = 50;

function deferToNextTick(): Promise<void> {
  return new Promise((resolveTick) => setTimeout(resolveTick, CONSOLIDATE_DISPATCH_DEFER_MS));
}

/**
 * Queue `run` behind whatever is already queued for `kbId`. Returns the queued
 * run's own `Promise<void>`, which always RESOLVES and never rejects: `run`
 * handles its own errors, and the queue continuation swallows a rejection so
 * one failed run cannot stop the next. A caller that must know when its own
 * run has finished awaits it (the draft apply writes `phase: applied` only
 * afterwards); the drain route does not.
 */
export function enqueueConsolidate(kbId: string, run: () => Promise<void>): Promise<void> {
  const prior = kbWriteQueues.get(kbId) ?? Promise.resolve();
  const next = prior.then(() => deferToNextTick().then(run), () => deferToNextTick().then(run));
  const queued = next.catch(() => { /* queue continuation only; each run's own errors are already handled inside it */ });
  kbWriteQueues.set(kbId, queued);
  return queued;
}
