/**
 * The KB MAINTENANCE routes: the agent-fix run state GET and the two-op
 * maintenance POST — plus the brain-fix helpers (`spawnBrainFix`,
 * `readBrainFixState`) they are the only callers of.
 *
 * Split out of `bridge-studio-kbs.ts` in M4 PR 4b.
 *
 * THE ONE-ROW DECISION lives here and is recorded on `handleKbMaintenance`:
 * two ops, one URL, one table row classified `stub-actions` (T1 ruling 29).
 * `cli/dry-bridge.ts`'s manifest KEEPS its two finer-grained op rows — it
 * CLASSIFIES, it does not DISPATCH — and the coverage test pairs this one
 * table row to both of them.
 */
import { type IncomingMessage, type ServerResponse } from 'node:http';
import { mkdirSync, readFileSync, openSync, closeSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { join, relative, resolve, sep } from 'node:path';
import { resolveGuardedPath, guardedWriteFile, decodeUrlPart } from '@forge/kernel';
import { claimDispatchSlot, releaseDispatchSlot, randomRunSuffix, sendIfDispatchRefused } from '@forge/kernel';
import { tryGetKbBackend } from './kb-backend.ts';
import { applyAutoFixesUntilStable, type Finding } from './brain-lint.ts';
import { regenerateBrainIndex } from './brain-index.ts';
import { isDryBridge, refuseDryBridge } from '@forge/kernel';
import { deriveKbActiveJob, activeJobReason } from './kb-job-state.ts';
import { collectKbFindings, runBrainLintFullFresh } from './kb-lint-summary.ts';
import { EXACT_ID_RE, KB_ID_RE, sendJson, allowedOrigin, sanitizeError, pathOnly, type RouteContext } from '@forge/kernel';
import { applyDeterministicConsolidateFixes, isDeterministicNotListedFinding, type AgentFinding } from './bridge-studio-kb-consolidate.ts';

/** Spawn ONE detached `forge brain fix` agent turn; events stream to
 *  _logs/_brainfix-<runId>/events.jsonl. Mirrors spawnArchitectTurn. */
export function spawnBrainFix(
  forgeRoot: string,
  p: { kbId: string; file: string; check: string; kind: string; fixHint?: string; message: string; runId: string },
  isAlive: (pid: number, ownershipMark: string) => boolean,
): void {
  const logDirName = `_brainfix-${p.runId}`;
  // HIGH-1 — the SAME claim the agent-dispatch seam uses, before anything
  // spawns; throws DispatchInFlight, uncaught here so the route's own catch
  // (mapped via `sendIfDispatchRefused`) sees it.
  claimDispatchSlot(forgeRoot, logDirName, p.runId, isAlive);
  const logDir = join(forgeRoot, '_logs', logDirName);
  mkdirSync(logDir, { recursive: true });
  const stderrFd = openSync(join(logDir, 'stderr.log'), 'a');
  const argv = [
    '--experimental-strip-types', 'apps/forge/cli.ts', 'brain', 'fix',
    '--kb', p.kbId, '--file', p.file, '--check', p.check, '--kind', p.kind,
    '--run-id', p.runId, '--message', p.message,
  ];
  if (p.fixHint) argv.push('--hint', p.fixHint);
  try {
    const proc = spawn(process.execPath, argv, { cwd: forgeRoot, detached: true, stdio: ['ignore', 'ignore', stderrFd] });
    closeSync(stderrFd);
    if (typeof proc.pid !== 'number') {
      throw new Error(`spawnBrainFix: spawn returned no pid for run ${p.runId}`);
    }
    guardedWriteFile(join(forgeRoot, '_logs'), [logDirName, 'turn.pid'], `${proc.pid}\n`);
    proc.unref();
  } catch (err) {
    // MEDIUM-2 — release on a routine spawn failure too: a kept stale claim
    // would permanently brick every future dispatch for this runId.
    releaseDispatchSlot(forgeRoot, logDirName);
    throw err;
  }
}

/** Read a brain-fix run's terminal state from its event log. `total`/
 *  `clearedCount` are genuinely OPTIONAL: only a `consolidate` run's terminal
 *  event (`writeConsolidateTerminalEvent`) carries those counters in its
 *  metadata — the per-finding `op=fix-agent` runs never write them, and this
 *  reader must not fabricate them for those (they stay absent, unchanged
 *  from before this function threaded them through). */
export function readBrainFixState(
  forgeRoot: string,
  runId: string,
): { state: 'running' | 'cleared' | 'not-cleared' | 'failed'; cleared: boolean; total?: number; clearedCount?: number; ceilingHit?: true; spendUnknown?: true } {
  // Containment (forge-2zz): `runId` reaching here is only EXACT_ID_RE-gated
  // (charset only, never realpath) at the calling routes — route it through
  // the shared resolveGuardedPath so a symlinked `_logs/_brainfix-<runId>`
  // cannot be read through. `_brainfix-<runId>` and 'events.jsonl' are each
  // single, separator-free components, so this is a legal segments[] list —
  // the fixed `<forgeRoot>/_logs` stays the trusted root; runId only ever
  // enters as its OWN segment, never folded into root (see
  // studio-path-guard.ts's CONTRACT section).
  const guarded = resolveGuardedPath(join(forgeRoot, '_logs'), [`_brainfix-${runId}`, 'events.jsonl']);
  // Fail-soft by design, unchanged: this helper has no error channel to its
  // callers (both GET routes above spread its return straight into a 200
  // response), so a guard rejection collapses into the SAME 'running' shape
  // a not-yet-started run reports — never a distinct error, which would
  // leak an oracle for exactly the attacker iterating on this guard.
  if (!guarded.ok || !guarded.exists) return { state: 'running', cleared: false };
  const evPath = guarded.realPath;
  let raw: string;
  try { raw = readFileSync(evPath, 'utf8'); } catch { return { state: 'running', cleared: false }; }
  for (const line of raw.split('\n').reverse()) {
    if (!line.trim()) continue;
    let ev: { event_type?: string; message?: string; metadata?: { status?: string; cleared?: boolean; total?: number; clearedCount?: number; ceilingHit?: unknown; spendUnknown?: unknown } };
    try { ev = JSON.parse(line); } catch { continue; }
    if (ev.event_type === 'end' || ev.message?.startsWith('brain-fix.end')) {
      // HIGH-7 — the crash path's `end` (after its `error` event) now
      // arrives FIRST in this reversed scan; read its `status: 'failed'`
      // marker before the cleared/not-cleared shape below, or a crash
      // misreads as completed-but-unresolved.
      if (ev.metadata?.status === 'failed') return { state: 'failed', cleared: false };
      const cleared = ev.metadata?.cleared === true;
      const total = ev.metadata?.total;
      const clearedCount = ev.metadata?.clearedCount;
      return {
        state: cleared ? 'cleared' : 'not-cleared',
        cleared,
        ...(typeof total === 'number' ? { total } : {}),
        ...(typeof clearedCount === 'number' ? { clearedCount } : {}),
        // Row 199 (T1 1973gz) — a consolidate batch that stopped on its budget,
        // or on a turn whose spend is UNKNOWN, says so on the wire; absent
        // otherwise. Studio copy for it is row 201.
        ...(ev.metadata?.ceilingHit === true ? { ceilingHit: true as const } : {}),
        ...(ev.metadata?.spendUnknown === true ? { spendUnknown: true as const } : {}),
      };
    }
    if (ev.event_type === 'error' || ev.message === 'brain-fix.crashed') {
      return { state: 'failed', cleared: false };
    }
  }
  return { state: 'running', cleared: false };
}

/**
 * GET /api/studio/kbs/:id/fix-agent/:runId — one agent-fix run's state, read
 * from `_logs/_brainfix-<runId>/events.jsonl`.
 *
 * Returns false for a non-matching URL (passthrough), never throws.
 */
export async function handleKbFixAgentStatus(
  req: IncomingMessage,
  res: ServerResponse,
  ctx: RouteContext,
  rawUrl: string,
  method: string,
): Promise<boolean> {
  // Normalisation rationale: `bridge-studio-kb-routes-lifecycle.ts`'s first copy.
  const url = pathOnly(rawUrl);
  const origin = allowedOrigin(req);

  // ---- GET /api/studio/kbs/:id/fix-agent/:runId — agent-fix run state ----
  const fixStatusMatch = url.match(/^\/api\/studio\/kbs\/([^/]+)\/fix-agent\/([^/]+)$/);
  if (fixStatusMatch && method === 'GET') {
    const runId = decodeUrlPart(fixStatusMatch[2]);
    if (!EXACT_ID_RE.test(runId)) { sendJson(res, 400, { error: 'invalid run id' }, origin); return true; }
    sendJson(res, 200, { ok: true, runId, ...readBrainFixState(ctx.forgeRoot, runId) }, origin);
    return true;
  }

  return false;
}

/**
 * POST /api/studio/kbs/:id/maintenance — manual brain maintenance (K3).
 *
 * TWO ops behind ONE url, discriminated by a BODY field: fix-agent | index.
 * That is why the route table carries ONE row for this URL and not one per op
 * (T1 ruling 29): `RouteEntry.matches` is
 * `(url) => boolean` and the body is a consumable stream, so `op` is not a
 * matcher-visible discriminator the way a path, method or query is.
 *
 * The row is classified `stub-actions`, which is what this handler actually
 * does under `FORGE_DRY_BRIDGE=1`: the inline `isDryBridge()` guard refuses
 * the one op that spawns (`fix-agent`) and `index` proceeds with its local
 * bookkeeping. `tests/contract/routes-table.test.ts` pins that guard
 * with a positive control in both directions, because a classification that
 * no longer matches the handler is exactly the declared-data-fails-open shape
 * this campaign exists to kill.
 *
 * Returns false for a non-matching URL (passthrough), never throws.
 */
/**
 * The maintenance route is reached through a FACTORY: `spawnBrainFix`'s
 * dispatch claim needs the real `isTurnAlive` (`@forge/sessions`, rank 4),
 * which the assembly supplies (`apps/forge/routes.ts` via
 * `knowledgeRoutes(deps)`). Same shape and reason as `createKbCreateHandler`.
 */
export function createKbMaintenanceHandler(deps: {
  /** HIGH-1 — threaded to `spawnBrainFix`'s claim; required, so no caller
   *  can dispatch without the liveness check. */
  isTurnAlive: (pid: number, ownershipMark: string) => boolean;
}) {
  return (req: IncomingMessage, res: ServerResponse, ctx: RouteContext, rawUrl: string, method: string) =>
    handleKbMaintenance(req, res, ctx, rawUrl, method, deps.isTurnAlive);
}

export async function handleKbMaintenance(
  req: IncomingMessage,
  res: ServerResponse,
  ctx: RouteContext,
  rawUrl: string,
  method: string,
  isTurnAlive: (pid: number, ownershipMark: string) => boolean,
): Promise<boolean> {
  // Normalisation rationale: `bridge-studio-kb-routes-lifecycle.ts`'s first copy.
  const url = pathOnly(rawUrl);
  const origin = allowedOrigin(req);

  // ---- POST /api/studio/kbs/:id/maintenance (K3) — manual brain maintenance --
  const maintMatch = url.match(/^\/api\/studio\/kbs\/([^/]+)\/maintenance$/);
  if (maintMatch && method === 'POST') {
    const kbId = decodeUrlPart(maintMatch[1]);
    try {
      if (!KB_ID_RE.test(kbId)) { sendJson(res, 400, { error: 'invalid kb id' }, origin); return true; }
      let body: unknown;
      try { body = await ctx.readBody(); } catch { sendJson(res, 400, { error: 'invalid JSON body' }, origin); return true; }
      const op = (body as Record<string, unknown>)?.['op'];

      if (op === 'fix-agent') {
        if (isDryBridge()) {
          refuseDryBridge(res, origin, {
            route: '/api/studio/kbs/:id/maintenance (op=fix-agent)', method, action: 'spawn-agent', logsRoot: ctx.logsRoot,
          });
          return true;
        }
        // Dispatch ONE agent-tier fix turn. Body carries the finding + (for a
        // user-decided finding) the operator's decision folded into fixHint.
        const b = body as Record<string, unknown>;
        const file = typeof b.file === 'string' ? b.file : '';
        const check = typeof b.check === 'string' ? b.check : '';
        const kind = typeof b.kind === 'string' ? b.kind : '';
        const fixHint = typeof b.fixHint === 'string' ? b.fixHint : undefined;
        const message = typeof b.message === 'string' ? b.message : '';
        if (!file || !check || !kind) { sendJson(res, 400, { error: 'fix-agent requires file, check, kind' }, origin); return true; }
        // Path-guard: the target file MUST be under brain/ (no traversal).
        const abs = resolve(file);
        // Keep the existing rejection as-is — it refuses a path that is not
        // exactly what it declares (any relative segment or '..' that
        // resolve() would silently normalize away before the comparison
        // below ever ran).
        if (abs !== file) {
          sendJson(res, 400, { error: 'file must be an absolute path under brain/' }, origin); return true;
        }
        // forge-2zz: below this point the OLD check was
        // `abs.startsWith(resolve(forgeRoot,'brain') + sep)` — a LEXICAL
        // prefix test on an already-normalized-but-unresolved path, with no
        // realpath anywhere. An already-normalized path through a SYMLINKED
        // INTERMEDIATE segment under brain/ (a real brain/<kb>/ whose, say,
        // `_raw/` is itself a symlinked directory pointing outside) passes
        // that check and reaches a spawned `brain fix --file` process that
        // WRITES to it. The client (forge-ui, out of this lane's scope)
        // still supplies a full absolute path — the request shape is
        // unchanged; this fix is entirely server-side. Convert the absolute
        // path to a relative tail against the fixed brain/ root and route
        // THAT through the same per-segment realpath-identity guard every
        // other studio route uses.
        const brainRoot = resolve(ctx.forgeRoot, 'brain');
        const rel = relative(brainRoot, abs);
        // `rel` splits into an empty single segment when abs === brainRoot,
        // and into a leading '..' segment when abs falls entirely outside
        // brainRoot (relative() legitimately returns a '..'-prefixed path in
        // that case) — resolveGuardedPath's isSafeSegment rejects both
        // BEFORE any filesystem call, so no stat is ever attempted on a
        // path outside the root.
        const guardedTarget = resolveGuardedPath(brainRoot, rel.split(sep));
        // Require BOTH containment (ok) AND that the target already exists —
        // a fix targets a file that is genuinely there; create-mode has no
        // meaning for "go fix this finding".
        if (!guardedTarget.ok || !guardedTarget.exists) {
          sendJson(res, 400, { error: 'file must be an absolute path under brain/' }, origin); return true;
        }
        // HIGH-1 — same active-kb-job gate op=index and the drain use: a
        // per-finding agent fix must not race a live drain or consolidate.
        const fixAgentActiveJob = deriveKbActiveJob(ctx.forgeRoot, kbId);
        if (fixAgentActiveJob) {
          sendJson(res, 409, { error: activeJobReason(fixAgentActiveJob), runId: fixAgentActiveJob.runId }, origin);
          return true;
        }
        // `randomRunSuffix` (@forge/kernel) — two mints in one ms never collide.
        const runId = `${kbId}-${Date.now().toString(36)}-${randomRunSuffix()}`;
        try {
          // Pass the guard's OWN realPath, never the caller's original `abs`
          // string — reusing the caller's string after validating it leaves
          // a TOCTOU window open for no reason; resolveGuardedPath already
          // paid for the realpath walk, so its output is what gets forwarded
          // to the spawned process.
          spawnBrainFix(ctx.forgeRoot, { kbId, file: guardedTarget.realPath, check, kind, fixHint, message, runId }, isTurnAlive);
        } catch (err) {
          // HIGH-1 — spawnBrainFix now claims a dispatch slot before it
          // spawns and can throw DispatchInFlight; map it to 409 like every
          // other caller of the seam, falling back to the existing 500.
          if (!sendIfDispatchRefused(res, err, origin)) {
            sendJson(res, 500, { error: `failed to dispatch agent fix: ${sanitizeError(err)}` }, origin);
          }
          return true;
        }
        sendJson(res, 200, { op: 'fix-agent', ok: true, runId }, origin);
        return true;
      }
      if (op === 'index') {
        // W7-B2 (knowledge-05): index REWRITES brain files — refuse while any
        // KB job runs (before this it wasn't even queued, so it could rewrite
        // brain/INDEX.md while a drain was mid-edit of theme files).
        const activeJob = deriveKbActiveJob(ctx.forgeRoot, kbId);
        if (activeJob) {
          sendJson(res, 409, { error: activeJobReason(activeJob), runId: activeJob.runId }, origin);
          return true;
        }
        // W7-B2 (knowledge-06): the button lives on a PER-KB screen — do the
        // per-KB index work it claims (drain every index-tier auto finding
        // scoped to THIS kb, via the same union lens the drain uses), and
        // ALSO refresh the global brain meta-index (cheap, and its counts
        // include this KB). The response reports both halves so the UI can
        // say what actually happened.
        const idxBackend = tryGetKbBackend(ctx.forgeRoot, kbId);
        if (!idxBackend) {
          sendJson(res, 404, { error: `unknown kb: ${kbId}` }, origin);
          return true;
        }
        const idxInKb = (f: Finding): boolean =>
          idxBackend.contains(f.file) && typeof f.kind === 'string' && f.kind.startsWith('index.');
        // Two per-KB repair lanes, both deterministic and spawn-free: the
        // auto-tier index fixers (forge sub-wiki indexes), plus the SAME
        // ensureLinkedAt repair a cleanup approval's consolidate uses for a
        // project brain's "not listed in project category index" findings.
        const kbResult = applyAutoFixesUntilStable(ctx.forgeRoot, {
          filter: idxInKb,
          });
        const { findings: idxFindings } = runBrainLintFullFresh(ctx.forgeRoot);
        const idxDeterministic = collectKbFindings(ctx.forgeRoot, kbId, idxFindings).filter(
          (f): f is AgentFinding =>
            typeof f.check === 'string' && typeof f.kind === 'string' && isDeterministicNotListedFinding(f as AgentFinding),
        );
        const idxResidual = applyDeterministicConsolidateFixes(ctx.forgeRoot, idxDeterministic);
        const result = regenerateBrainIndex({ cwd: ctx.forgeRoot });
        sendJson(res, 200, {
          op: 'index', ok: true, result,
          kb: {
            applied: kbResult.applied.length + (idxDeterministic.length - idxResidual.length),
            skipped: kbResult.skipped.length + idxResidual.length,
          },
        }, origin);
        return true;
      }
      sendJson(res, 400, { error: 'op must be one of: fix-agent | index' }, origin);
    } catch (err) {
      sendJson(res, 500, { error: sanitizeError(err) }, origin);
    }
    return true;
  }

  return false;
}
