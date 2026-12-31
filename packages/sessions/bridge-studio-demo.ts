/**
 * bridge-studio-demo.ts — the demo-builder session kind's `/api/demo-builder/*`
 * routes, carved out of `apps/forge/ui-bridge.ts`.
 *
 * Three routes: two reads (sessions list, a generation file server) and one
 * write (start). Every other write (brief, revise, lock, abandon) goes through
 * the generic question-form/verdict affordance route, whose demo arms live in
 * `kinds/demo-builder.ts`. Shared helpers come from
 * `bridge-studio-session-helpers.ts`; the host's spawn/serve surface is
 * injected.
 */
import type { IncomingMessage, ServerResponse } from 'node:http';
import { existsSync } from 'node:fs';
import { join } from 'node:path';

import { allowedOrigin, sanitizeError, sendJson, SAFE_ID_RE, MAX_SKILL_ID_LENGTH, decodeUrlPart } from '@forge/kernel';
import { guardedFile, resolveGuardedPath, sessionDirSegments } from '@forge/kernel';

import { GENERATIONS_DIRNAME, DEMO_KIND_DIR, type DemoBuilderStatus } from './kinds/demo-session-store.ts';
import { guardedWriteSessionStatus } from './session-status-io.ts';
import { LEGACY_SESSION_TERMINAL_PHASES } from './session-phases.ts';
import { ceilingStatusFields, resolveStartCeilingFor } from './session-start-ceiling.ts';
import { listDemoSessions } from './bridge-studio-session-index.ts';
import { safeReadFileInSession } from './studio/session-transcript.ts';
import {
  deriveRowLifecycle,
  invalidGenerationProjectReason,
  findSessionKindDescriptorSafe,
  newArchitectSessionId,
  rejectStartProjectRepoPath,
  resolveKickoffModelTier,
  sessionStaleMs,
  unknownProjectReason,
  type SessionHostSurface,
  type SessionRootsContext,
} from './bridge-studio-session-helpers.ts';

/** What the demo arms read off the bridge. */
export type DemoRouteContext = SessionRootsContext & {
  readonly readBody: () => Promise<unknown>;
  readonly ensureSessionTail: (kind: string, sessionId: string) => void;
  readonly broadcastDemoChanged: () => void;
} & SessionHostSurface;

/** The host's `MAX_GENERATION_SESSION_ID_LENGTH`, preserved as an alias rather
 *  than substituted. It aliases `MAX_SKILL_ID_LENGTH` (100), NOT
 *  `MAX_EXACT_ID_LENGTH` (128) — I substituted the wrong one first, and the two
 *  differ, so the move would have loosened a validation limit by 28 characters
 *  with every test still green. A carve changes no guard. */
const MAX_GENERATION_SESSION_ID_LENGTH = MAX_SKILL_ID_LENGTH;

export async function handleDemoRoutes(
  req: IncomingMessage,
  res: ServerResponse,
  ctx: DemoRouteContext,
  url: string,
  method: string,
): Promise<boolean> {
  const origin = allowedOrigin(req);
  // GET /api/demo-builder/sessions — list every session with its current state.
  if (method === 'GET' && url === '/api/demo-builder/sessions') {
    const statuses = listDemoSessions(ctx.logsRoot);
    // Live-tail each non-terminal session's log so the dedicated screen's hex
    // streams tool bursts (idempotent; no-ops if the log doesn't exist yet).
    for (const s of statuses) {
      if (!LEGACY_SESSION_TERMINAL_PHASES.demo.has(s.phase)) ctx.ensureSessionTail(ctx.spawnAgentSpecs['demo-builder'].logPrefix, s.session_id);
    }
    // W8-A2 (ON-7 defect 1) — see the architect route's identical comment.
    // The registry id for this kind is 'demo' (SPAWN_AGENT_SPECS's own key
    // is 'demo-builder', but its logPrefix — and the session-kinds.yaml id —
    // is 'demo'; see the top-of-file note at collectStudioSessionIndexRows).
    const demoDescriptor = findSessionKindDescriptorSafe(ctx.forgeRoot, 'demo');
    const sessions = statuses.map((s) => {
      // SEC-04 (bd forge-ebj) — `s.project_repo_path` is UNTRUSTED at read time
      // (it is status.json content, git-plantable, not a routing input). These
      // probes existsSync/readdirSync THROUGH it: an out-of-root value was an
      // existence oracle (and, until forge-mfv5.2.8 retired the per-element
      // fragments, a readdir ENUMERATED an out-of-root directory's
      // filenames). Contain the value first
      // (isContainedProjectRepoPath — the same guard the serve routes apply),
      // THEN route each leaf through the per-segment identity guard (leaf
      // included) with that now-contained value as the root. A forged
      // out-of-root path reads as "no locked demo" (safe default), never a
      // disclosure.
      const repoContained =
        typeof s.project_repo_path === 'string' &&
        ctx.isContainedProjectRepoPath(s.project_repo_path, { forgeRoot: ctx.forgeRoot, projectsRoot: ctx.projectsRoot });
      // W8-A2 (ON-7 defect 1) — see the architect route: the derived lifecycle,
      // and `staleMs` from the runner's own heartbeat/`updated_at`, never the
      // status file's mtime. NOTE the on-disk log dir for this kind is
      // `_demo-<sid>`, not `_demo-builder-<sid>`.
      const rowLifecycle = demoDescriptor
        ? deriveRowLifecycle(ctx, demoDescriptor, s.phase, s.project, s.session_id).lifecycle
        : null;
      const staleMs = sessionStaleMs(ctx, 'demo', s.session_id, s.updated_at, rowLifecycle);

      return {
        sessionId: s.session_id,
        project: s.project,
        projectRepoPath: s.project_repo_path,
        phase: s.phase,
        mode: s.mode ?? 'create',
        targetElement: s.targetElement ?? null,
        iteration: s.iteration,
        prompt: s.prompt,
        hasLockedDemo: repoContained && guardedFile(s.project_repo_path, ['.forge', 'demo', 'demo.lock.json'], 'read') !== null,
        staleMs,
        ...(rowLifecycle ? { lifecycle: rowLifecycle } : {}),
      };
    });
    sendJson(res, 200, { sessions }, origin);
    return true;
  }

  // GET /api/demo-builder/generation/<project>/<sid>/<n>/<filename> — serve
  // one R4-16 generation-snapshot file out of <sessionDir>/generations/<n>/.
  // ALL FOUR path segments are validated before any fs call: `project`/
  // `sessionId` go through `resolveDemoSessionDir` — the ONE choke point both
  // this route and `/start` resolve a session dir through, closing both the
  // ".."-shaped escape (pin 2, Finding A) AND a symlinked session dir whose
  // NAME legitimately passes SAFE_ID_RE (pin 3, Finding B); `n`/`filename`
  // against GENERATION_NUMBER_RE/GENERATION_FILENAME_RE, structurally
  // forbidding `..`, `/`, an absolute path, or a bare `.`/`..`. The final
  // read then goes through `safeReadFileInSession` (session-transcript.ts's
  // realpath choke point, D11) as belt-and-braces against a symlink escape
  // from WITHIN the already-validated session dir (e.g. one generation-
  // snapshot FILE symlinked out, rather than the session dir itself).
  const generationMatch = url.match(/^\/api\/demo-builder\/generation\/([^/]+)\/([^/]+)\/([^/]+)\/([^/]+)$/);
  if (method === 'GET' && generationMatch) {
    let project: string;
    let sessionId: string;
    let n: string;
    let filename: string;
    try {
      project = decodeUrlPart(generationMatch[1]);
      sessionId = decodeUrlPart(generationMatch[2]);
      n = decodeUrlPart(generationMatch[3]);
      filename = decodeUrlPart(generationMatch[4]);
    } catch {
      sendJson(res, 400, { error: 'invalid generation route — malformed URL encoding' }, origin);
      return true;
    }
    if (!GENERATION_NUMBER_RE.test(n)) {
      sendJson(res, 400, { error: `invalid generation number "${n}"` }, origin);
      return true;
    }
    if (!GENERATION_FILENAME_RE.test(filename)) {
      sendJson(res, 400, { error: `invalid filename "${filename}"` }, origin);
      return true;
    }
    const dirOutcome = resolveDemoSessionDir(ctx.logsRoot, project, sessionId);
    if (!dirOutcome.ok) {
      sendJson(res, 400, { error: dirOutcome.reason }, origin);
      return true;
    }
    const fileBody = safeReadFileInSession(dirOutcome.dir, join(GENERATIONS_DIRNAME, n, filename));
    if (fileBody === null) {
      sendJson(res, 404, { error: 'generation snapshot file not found', project, sessionId, generation: n, filename }, origin);
      return true;
    }
    res.writeHead(200, ctx.servedFileHeaders(filename, origin));
    res.end(fileBody);
    return true;
  }

  // R4-16 round 2 (pin 3, Finding A) — `/start` resolves its session dir
  // through `resolveDemoSessionDir`, the ONE choke point (see its own header
  // comment), and rejects with a 400 naming the offending value BEFORE any
  // write or `mkdirSync`.
  if (method === 'POST' && url === '/api/demo-builder/start') {
    try {
      const body = (await ctx.readBody()) as { project?: string; mode?: 'create' | 'update'; projectRepoPath?: string; targetElement?: string; modelTier?: unknown };
      if (!body.project) {
        sendJson(res, 400, { error: 'project is required' }, origin);
        return true;
      }
      // W7-B6 (sessions-kinds-02): roster check — no phantom project dirs.
      const unknownDemoProject = unknownProjectReason(ctx, body.project);
      if (unknownDemoProject !== null) {
        sendJson(res, 404, { error: unknownDemoProject }, origin);
        return true;
      }
      // SEC-02 (forge-d1f) — reject BEFORE any mkdirSync/existsSync-through
      // read/status write. See invalidProjectRepoPath's header for the defect.
      const badRepoPath = rejectStartProjectRepoPath(body, { forgeRoot: ctx.forgeRoot, projectsRoot: ctx.projectsRoot }, ctx.isContainedProjectRepoPath);
      if (badRepoPath !== null) {
        sendJson(res, 400, { error: `projectRepoPath is not a valid project directory: ${badRepoPath}` }, origin);
        return true;
      }
      // SPEC §5 (wave-6) — validated EARLY, against the real
      // demo-builder SKILL.md envelope.
      const modelTierResult = resolveKickoffModelTier('demo-builder', body.modelTier);
      if (!modelTierResult.ok) {
        sendJson(res, 400, { error: modelTierResult.error }, origin);
        return true;
      }
      const ceiling = resolveStartCeilingFor(ctx, 'demo-builder'); // forge-nk1y.5: before any session dir
      if (!ceiling.ok) { sendJson(res, 409, { error: ceiling.error }, origin); return true; }
      // The CREATE case — `dirOutcome.dir` does not exist on disk yet;
      // `resolveDemoSessionDir` proves its closest EXISTING ancestor is
      // contained (see its header) rather than false-rejecting a brand new
      // session.
      const sessionId = newArchitectSessionId();
      const dirOutcome = resolveDemoSessionDir(ctx.logsRoot, body.project, sessionId);
      if (!dirOutcome.ok) {
        sendJson(res, 400, { error: dirOutcome.reason }, origin);
        return true;
      }
      // dirOutcome.ok proved the DIR contained; the status.json WRITE below
      // goes through the guarded leaf sibling (leaf included).
      // forge-4vt — the `projectRepoPath || join(projectsRoot, project)`
      // fallback below reaches the demo.lock.json READ a few lines down with a
      // repoPath folded from the untrusted `body.project`. `resolveDemoSessionDir`
      // above DOES reject an out-of-root project today, but that containment is
      // an accident of SOURCE ORDER — it guards the session DIR, not this
      // independently re-derived repoPath, so a refactor that reorders or drops
      // it would silently reopen the read. Route `body.project` through the
      // SAME resolveGuardedPath choke point the sibling /start routes use,
      // BEFORE the read, so containment is structural (the guard's own output)
      // rather than order-dependent.
      let repoPath: string;
      if (body.projectRepoPath) {
        repoPath = body.projectRepoPath;
      } else {
        const guardedProject = resolveGuardedPath(ctx.projectsRoot, [body.project]);
        if (!guardedProject.ok) {
          sendJson(res, 400, { error: 'invalid project' }, origin);
          return true;
        }
        repoPath = guardedProject.realPath;
      }
      // Default the mode by whether a locked demo already exists.
      const mode: 'create' | 'update' =
        body.mode ?? (existsSync(join(repoPath, '.forge', 'demo', 'demo.lock.json')) ? 'update' : 'create');
      // SEC-04 (bd forge-ebj) — status.json WRITE through the guarded leaf
      // sibling (leaf included; mkdirs the parent, refuses a symlinked leaf).
      if (guardedWriteSessionStatus<DemoBuilderStatus>(ctx.logsRoot, sessionDirSegments(body.project, DEMO_KIND_DIR, sessionId), {
        session_id: sessionId,
        project: body.project,
        project_repo_path: repoPath,
        phase: 'briefing',
        mode,
        // Optional per-element iteration target (a demo-element kind id).
        ...(typeof body.targetElement === 'string' && body.targetElement ? { targetElement: body.targetElement } : {}),
        iteration: 1,
        prompt: '',
        updated_at: new Date().toISOString(),
        ...(modelTierResult.tier ? { modelTier: modelTierResult.tier } : {}),
        ...ceilingStatusFields(ceiling),
      }) === null) {
        sendJson(res, 400, { error: 'invalid session path' }, origin);
        return true;
      }
      ctx.broadcastDemoChanged();
      sendJson(res, 200, { ok: true, sessionId, mode }, origin);
    } catch (err) {
      // sanitizeError, not String(err). A genuine fs error on the status write (EACCES,
      // ENOSPC) otherwise echoes an absolute filesystem path into the response.
      sendJson(res, 500, { error: sanitizeError(err) }, origin);
    }
    return true;
  }

  return false;
}

/** R4-16 — GET /api/demo-builder/generation/<project>/<sid>/<n>/<filename>
 *  path segments. `n` is a bounded digit string (mirrors a generation number,
 *  never negative/decimal). `filename` structurally forbids `..`, `/`, and an
 *  absolute path — a malicious segment can never even reach the realpath
 *  choke point (`safeReadFileInSession`), which is this route's actual
 *  containment guard (D11). The negative lookahead rejects a filename that is
 *  EXACTLY "." or ".." — without it, correctness for those two values would
 *  depend on `n` happening to be a digit string (so the joined
 *  `generations/<n>/.` or `generations/<n>/..` merely resolves to a
 *  directory and 404s for an unrelated reason) rather than the filename
 *  actually being rejected as a structural violation (pin 2, Finding E). */
const GENERATION_NUMBER_RE = /^[0-9]{1,6}$/;

const GENERATION_FILENAME_RE = /^(?!\.{1,2}$)[A-Za-z0-9._-]+$/;

function resolveDemoSessionDir(logsRoot: string, project: string, sessionId: string): DemoSessionDirOutcome {
  const projectReason = invalidGenerationProjectReason(project);
  if (projectReason) return { ok: false, reason: projectReason };
  const sessionIdReason = invalidGenerationSessionIdReason(sessionId);
  if (sessionIdReason) return { ok: false, reason: sessionIdReason };

  // SEC-04 (bd forge-ebj) — MIGRATED off the bespoke realpath baseline onto the
  // shared per-segment IDENTITY guard. `project` now arrives as its OWN element
  // of `segments[]`, NEVER folded into a realpath baseline: the previous check
  // realpath'd `join(projectsRoot, project)` FIRST and compared against THAT,
  // so when `project` itself was a SYMLINK the baseline WAS the escaped
  // location and the `startsWith` was tautological (root-folding — verbatim
  // from the adversarial-containment-review catalogue; the charset shape was
  // already guarded by the two reason-checks above, but the symlinked-first-
  // segment shape was not). `resolveGuardedPath` walks project → `_demo` →
  // sessionId, identity-checking each; the session dir may not exist yet (the
  // `/start` create case), which it handles by walking to the deepest existing
  // ancestor and reassembling the literal tail. A missing dir and an escaping
  // symlink both collapse to a single generic reason (no oracle).
  const guarded = resolveGuardedPath(logsRoot, sessionDirSegments(project, DEMO_KIND_DIR, sessionId));
  if (!guarded.ok) {
    return { ok: false, reason: `sessionId "${sessionId}" for project "${project}" resolves outside the project directory` };
  }
  return { ok: true, dir: guarded.realPath };
}

function invalidGenerationSessionIdReason(id: string): string | null {
  if (id.length > MAX_GENERATION_SESSION_ID_LENGTH) {
    return `invalid sessionId "${id.slice(0, 40)}…" — ${id.length} characters exceeds the ${MAX_GENERATION_SESSION_ID_LENGTH}-character length limit`;
  }
  if (!SAFE_ID_RE.test(id)) {
    return `invalid sessionId "${id}" — must match ${SAFE_ID_RE} (alphanumeric, "_", "-"; no "/", ".", "..", whitespace, or null bytes)`;
  }
  return null;
}

/**
 * R4-16 round 2 (pin 3, Findings A + B, both BLOCKER) — the ONE choke point
 * both demo-builder routes that take one use to turn a CALLER-SUPPLIED `project` +
 * `sessionId` into a session dir. This is the ONLY place a caller-supplied
 * `project`/`sessionId` is turned into a session dir via `demoSessionDir(
 * join(ctx.projectsRoot, project), sessionId)` in the demo-builder handler
 * (SEC-03 WI-6 correction: `listDemoSessions` also calls `demoSessionDir`
 * directly, but on names it obtained itself from `readdirSync` — server-
 * enumerated, never caller-supplied — so it is deliberately outside this
 * function's coverage, not an oversight; the original wording overstated
 * this as the ONLY caller of `demoSessionDir` full stop, which is what let
 * two since-retired GET routes be written straight past
 * this choke point undetected) — round 1 validated `project`/`sessionId` on
 * the GET generation route alone, which closed that one ROUTE, not the class: the
 * sibling write routes (only `/start` survives) built the exact
 * same unguarded call themselves and reached `readSessionStatus`/
 * `writeSessionStatus` (no containment of their own) with only a
 * non-emptiness check on the inputs (AT-43/44, reproduced live).
 *
 * Two escapes closed in one pass:
 *   - Finding A: `project`/`sessionId` are validated (length cap THEN
 *     charset, BEFORE any fs call) with the exact PROJECT_ID_RE/SAFE_ID_RE
 *     contract `packages/sessions/bridge-studio-sessions.ts` applies to its own session
 *     routes — reused via `invalidGenerationProjectReason`/
 *     `invalidGenerationSessionIdReason` above (round 1 already imported the
 *     regexes for the GET route; not re-declared here). A `".."`-shaped
 *     value is rejected structurally and never reaches a `path.join`.
 *   - Finding B: a NAME that legitimately PASSES SAFE_ID_RE can still be a
 *     symlink on disk pointing outside this project — validating the STRING
 *     says nothing about what the PATH resolves to. This function proves
 *     containment the same way `resolveSafeSessionDir`
 *     (packages/sessions/bridge-studio-sessions.ts) does: `realpathSync` the resolved
 *     directory and require it to land inside THIS project's own resolved
 *     dir (`realpathSync(<projectsRoot>/<project>)`) — scoped to the
 *     specific project, never a `projectsRoot`-wide check, which would still
 *     admit a symlink pointing into ANOTHER project's session dir (exactly
 *     R2-10's own AT-47 escape shape).
 *
 * CREATE case (`POST /start`'s session dir does not exist yet):
 * `realpathSync` on a path that doesn't exist throws ENOENT, which must be
 * treated as neither an escape NOR a false pass. This walks up from the
 * candidate session dir to the closest EXISTING ancestor (the runner's
 * lock step carried a sibling of this walk, `closestExistingAncestorContained`,
 * until forge-mfv5.2.8 removed the generation-named write target it guarded;
 * this one's reference boundary is this project's OWN dir) and proves THAT
 * ancestor is contained instead. Any remaining not-yet-existing tail
 * segments are plain literal directory names — `sessionId` already passed
 * SAFE_ID_RE, which forbids "/" — so they cannot themselves introduce an
 * escape between the check and the caller's later `mkdirSync`.
 */
type DemoSessionDirOutcome =
  | { readonly ok: true; readonly dir: string }
  | { readonly ok: false; readonly reason: string };
