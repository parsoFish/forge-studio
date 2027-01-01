/**
 * bridge-agents-slug.ts — the two `/api/agents/:slug/*` routes.
 *
 * Carved out of `apps/forge/ui-bridge.ts` (M4-agents, exit row 2).
 *
 * TWO CONSTANTS DID NOT SIMPLY MOVE, and the difference matters.
 *
 * `SAFE_AGENT_SLUG_RE` is exported rather than kept private, because the host's
 * `spawnAgentDispatch` — sessions' kickoff routes hold the same reference, so it
 * stays in `apps/forge/ui-bridge.ts` — applies the same refusal. ONE definition,
 * imported by the host, rather than two copies of a defense-in-depth guard that
 * would drift. And note what it is NOT: `@forge/kernel`'s `SLUG_RE` is
 * `/^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/`, which requires a leading LETTER and
 * forbids doubled or trailing hyphens; this one allows a leading digit and both
 * hyphen shapes. They are different rules, so collapsing them here would
 * TIGHTEN validation on two live routes — a real decision, and not one a carve
 * gets to make silently. Recorded as a finding, carried verbatim.
 *
 * `SAFE_PROJECT_NAME_RE` was a bare alias of `PROJECT_ID_RE` kept, in its own
 * words, "so the existing call site reads unchanged". The call site moved, so
 * the alias is gone and the one project-id rule is imported from `@forge/kernel`
 * directly — the owner, not a re-export detour (COMMON §15.43).
 *
 * The body arrives as `ctx.readBody()` (T1 ruling 30): the host still owns the
 * CSRF and transport policy and hands the RESULT down. `GET /:slug/history`
 * never calls it, because it has no body to read.
 */

import type { IncomingMessage, ServerResponse } from 'node:http';

import {
  allowedOrigin, createLogger, guardedFile, sanitizeError, sendJson, sendIfDispatchRefused,
  MAX_KICKOFF_COST_CEILING_USD, PROJECT_ID_RE, type RouteContext,
  decodeUrlPart,
} from '@forge/kernel';

import { skillRoots } from '@forge/kernel';
import { isSafeRunId } from './run-agent.ts';
import { resolveDispatchableAgent } from './agent-dispatch.ts';
import { listAgentDefinitions } from './studio/agent-registry.ts';
import { unreadyConnectionsFor, formatUnreadyConnections } from './studio/connection-run-gate.ts';
import type { AgentHistoryRow } from './bridge-agents-run-state.ts';
import {
  collectFlowNodeRows, collectStandaloneRows, collectSessionRows,
  type AgentHistoryDeps,
} from './bridge-agents-history-rows.ts';

/**
 * What these two routes need from above this package's rank, plus the bridge
 * instance state. `spawnAgentDispatch`, `newRunStamp` and `safeInputKeyRe` are
 * INJECTED rather than moved: `packages/sessions/bridge-studio-kickoff.ts`
 * holds the same three references through `SessionsRouteDeps`, and moving them
 * would break its routes silently.
 */
export type AgentSlugRouteDeps = AgentHistoryDeps & {
  projectsRoot: string;
  safeInputKeyRe: RegExp;
  newRunStamp(): string;
  /** The host's `spawnAgentDispatch`, positionally identical — sessions'
   *  kickoff routes hold this same reference, so its shape is not ours to
   *  reshape on the way past. */
  spawnAgentDispatch(
    forgeRoot: string, slug: string, runId: string, project?: string,
    inputs?: Record<string, string>, sessionDir?: string,
    costCeilingUsd?: number, logsRoot?: string,
  ): void;
  dryBridgeAgentTurnMarker(logsRoot: string, route: string, runId: string): Record<string, unknown>;
  ensureAgentRunTail(runId: string): void;
};

type Handler = (req: IncomingMessage, res: ServerResponse, ctx: RouteContext) => Promise<boolean>;


/** Studio agent slug shape (skill dir names): lowercase alnum + hyphen, no
 *  leading hyphen (so a flag-shaped slug can't reach a detached spawn even from
 *  a future caller that skips roster resolution). The TRUE injection guard is
 *  `resolveDispatchableAgent` rejecting non-roster slugs + argv-array/no-shell
 *  spawn semantics; this regex is defense-in-depth, not the sole barrier. */
export const SAFE_AGENT_SLUG_RE = /^[a-z0-9][a-z0-9-]*$/;

/**
 * W7-B5 (agents-02): an empty or shape-invalid slug is a CLIENT BUG, not a
 * filter that happens to match nothing — the RunPanel used to fire
 * `GET /api/agents//history` on every mount and this route answered 200.
 */
export const handleAgentHistory = (deps: AgentSlugRouteDeps): Handler => async (req, res, ctx) => {
  const origin = allowedOrigin(req);
  const url = req.url ?? '';
  let slug: string;
  try {
    slug = decodeUrlPart(url.slice('/api/agents/'.length, url.length - '/history'.length));
  } catch {
    sendJson(res, 400, { error: 'invalid agent slug (malformed percent-encoding)' }, origin);
    return true;
  }
  // W7-B5 (agents-02): an empty or shape-invalid slug is a CLIENT BUG, not
  // a filter that happens to match nothing — the RunPanel used to fire
  // `GET /api/agents//history` on every mount and this route answered 200.
  // Same validator the POST /run route applies to the same path segment.
  if (!SAFE_AGENT_SLUG_RE.test(slug)) {
    sendJson(res, 400, { error: `invalid agent slug: ${JSON.stringify(slug)}` }, origin);
    return true;
  }
  try {
    const rows: AgentHistoryRow[] = [
      ...collectFlowNodeRows(deps, ctx.forgeRoot, slug),
      ...collectStandaloneRows(deps, ctx.logsRoot, slug),
      ...collectSessionRows(deps, { forgeRoot: ctx.forgeRoot, logsRoot: ctx.logsRoot, projectsRoot: deps.projectsRoot }, slug),
    ];
    sendJson(res, 200, { ok: true, rows }, origin);
  } catch (err) {
    sendJson(res, 500, { error: sanitizeError(err) }, origin);
  }
  return true;
};

/** `POST /api/agents/:slug/run` — the standalone dispatch. */
export const handleAgentRunStart = (deps: AgentSlugRouteDeps): Handler => async (req, res, ctx) => {
  const origin = allowedOrigin(req);
  const url = req.url ?? '';
  const slug = decodeUrlPart(url.slice('/api/agents/'.length, url.length - '/run'.length));
  if (!SAFE_AGENT_SLUG_RE.test(slug)) {
    sendJson(res, 400, { error: `invalid agent slug: ${JSON.stringify(slug)}` }, origin);
    return true;
  }
  try {
    const body = (await ctx.readBody()) as { project?: unknown; inputs?: unknown; costCeilingUsd?: unknown };
    // Resolve + validate against the live roster (unknown/interactive → 400).
    let def: ReturnType<typeof resolveDispatchableAgent>;
    try {
      def = resolveDispatchableAgent(slug, listAgentDefinitions(skillRoots(ctx.forgeRoot)));
    } catch (err) {
      sendJson(res, 400, { error: sanitizeError(err) }, origin);
      return true;
    }
    // W7-B5 (agents-21): a 'ralph'-strategy agent cannot run standalone at
    // all — `runAgent` refuses multi-iteration loops (orchestrator-band),
    // so pre-B5 this route happily minted a run that then always died with
    // agent-dispatch.failed. Refuse HERE, before any run dir exists, with
    // the honest reason the UI can show next to the Run control.
    if (def.runtime.loopStrategy === 'ralph') {
      sendJson(
        res,
        400,
        {
          error:
            `agent "${slug}" declares loopStrategy 'ralph' — multi-iteration loops run inside the develop flow ` +
            `(orchestrator-band), never as a standalone dispatch. Start it through its flow instead.`,
        },
        origin,
      );
      return true;
    }
    // R3-04 D9.2 — pre-spawn connection-readiness refusal, BEFORE
    // spawnAgentDispatch is ever called: same shared derivation
    // (`unreadyConnectionsFor`/`formatUnreadyConnections`,
    // `packages/agents/studio/connection-run-gate.ts`) as run-agent.ts's own
    // D9.1 gate — one vocabulary, not a second one open-coded here. A
    // blocked response carries neither `ok` nor `runId`: nothing was
    // dispatched.
    const unready = unreadyConnectionsFor(ctx.forgeRoot, def);
    if (unready.length > 0) {
      sendJson(res, 409, { error: formatUnreadyConnections(def, unready) }, origin);
      return true;
    }
    let project: string | undefined;
    if (body.project !== undefined) {
      if (typeof body.project !== 'string' || !PROJECT_ID_RE.test(body.project)) {
        sendJson(res, 400, { error: `invalid project: ${JSON.stringify(body.project)}` }, origin);
        return true;
      }
      if (!guardedFile(deps.projectsRoot, [body.project], 'readdir')) {
        sendJson(res, 404, { error: `project not found: ${body.project}` }, origin);
        return true;
      }
      project = body.project;
    }
    // inputs: a flat string→string map, rendered as prompt DATA by
    // dispatchAgentRun. Validate KEYS too — an invalid key must 400, never be
    // silently dropped downstream in spawnAgentDispatch (this repo bans
    // swallowed failures: a dropped input the operator never learns about).
    const inputs: Record<string, string> = {};
    if (body.inputs !== undefined) {
      if (typeof body.inputs !== 'object' || body.inputs === null || Array.isArray(body.inputs)) {
        sendJson(res, 400, { error: 'inputs must be an object of string values' }, origin);
        return true;
      }
      for (const [k, v] of Object.entries(body.inputs as Record<string, unknown>)) {
        if (!deps.safeInputKeyRe.test(k)) {
          sendJson(res, 400, { error: `invalid input key: ${JSON.stringify(k)} (expected ${deps.safeInputKeyRe})` }, origin);
          return true;
        }
        if (typeof v !== 'string') {
          sendJson(res, 400, { error: `input "${k}" must be a string` }, origin);
          return true;
        }
        inputs[k] = v;
      }
    }
    // R6-04 WI-2 — the per-kickoff cost ceiling. Fail-closed, THREE ordered
    // stages (round 8, T1 ruling on validation precedence):
    //   1. shape/type — non-number or non-finite. Must win over everything
    //      else: we should never reason about whether a malformed value is
    //      "enforceable" or "in bounds".
    //   2. enforceability — a property of the AGENT, invariant under the
    //      value (only `runtime.loopStrategy: 'one-shot'` agents can honor
    //      a ceiling via options.maxBudgetUsd, packages/agents/run-agent.ts's
    //      runOneShotSpawn; the legacy invocation path, 14 of 19 real
    //      dispatchable roster agents, has no budget concept at all). This
    //      wins over bounds: a bounds message ("must be <= N") implies "use
    //      a smaller number" as a remedy, but for a legacy-path agent NO
    //      value is acceptable — a message naming an unusable remedy is
    //      actively misleading. Mirrors the SAME guard `runAgent` itself
    //      enforces (defense-in-depth: this route is not the only entry
    //      point — `forge agent dispatch --cost-ceiling-usd` never passes
    //      through it).
    //   3. bounds — a property of the VALUE: <= 0 or above
    //      MAX_KICKOFF_COST_CEILING_USD. Exactly-at-the-max is accepted
    //      (inclusive boundary); one unit over is refused.
    // All three 400 BEFORE runId is minted / spawnAgentDispatch is ever
    // called — no run is spawned on a refused ceiling.
    let costCeilingUsd: number | undefined;
    if (body.costCeilingUsd !== undefined) {
      const v = body.costCeilingUsd;
      if (typeof v !== 'number' || !Number.isFinite(v)) {
        sendJson(
          res,
          400,
          { error: `invalid costCeilingUsd: ${JSON.stringify(v)} (must be a finite number > 0 and <= ${MAX_KICKOFF_COST_CEILING_USD})` },
          origin,
        );
        return true;
      }
      // W7-B5 (agents-21): the legacy invocation path (absent loopStrategy)
      // now ENFORCES a ceiling (adapter maxBudgetUsdPerIteration — see
      // packages/agents/run-agent.ts runInvocationSpawn), so only an UNKNOWN
      // declared strategy is refused here ('ralph' was already refused
      // above, before the ceiling was ever considered).
      if (def.runtime.loopStrategy !== undefined && def.runtime.loopStrategy !== 'one-shot') {
        sendJson(
          res,
          400,
          {
            error:
              `costCeilingUsd: ceiling not enforceable for this agent's loop strategy ` +
              `(agent "${slug}" declares ${JSON.stringify(def.runtime.loopStrategy)} — an operator ` +
              `cost ceiling is enforced for loopStrategy 'one-shot' and for the legacy invocation path)`,
          },
          origin,
        );
        return true;
      }
      if (v <= 0 || v > MAX_KICKOFF_COST_CEILING_USD) {
        sendJson(
          res,
          400,
          { error: `invalid costCeilingUsd: ${JSON.stringify(v)} (must be a finite number > 0 and <= ${MAX_KICKOFF_COST_CEILING_USD})` },
          origin,
        );
        return true;
      }
      costCeilingUsd = v;
    }
    const runId = `_agent-${slug}-${deps.newRunStamp()}`;
    // Guard symmetry, hoisted (W7-B5): the t0 marker below is now the FIRST
    // thing that writes under `runId` (`createLogger` does
    // `resolve(logsRoot, runId)` + `mkdirSync`), so the server-minted-id
    // safety check this file applies to this SAME value at its other sites
    // (spawnAgentDispatch, the run-status route) has to run BEFORE it — otherwise the very first write is the one that
    // skips the check. A server-minted id failing its own safety check is a
    // server anomaly, not a client mistake, so it raises to the route's
    // existing 500 path, never a 400.
    if (!isSafeRunId(runId)) {
      throw new Error('refused to dispatch — unsafe server-minted run id');
    }
    // W7-B5 (agents-20 / agents-31 / sessions-kinds-24 sibling): the run's
    // FIRST event lands the moment the id is minted — so `GET
    // /api/events/<runId>` is 200 at t0 (no console 404 on the drawer's
    // first fetch), the history route can attribute the run to its slug
    // even if the child dies before runAgent's own `start` event, and the
    // ceiling in force is durable from the moment it was accepted (a
    // failed/still-running run can still surface it). `skill: slug` is the
    // D4 identity field.
    createLogger(runId, ctx.logsRoot).emit({
      initiative_id: runId,
      phase: 'orchestrator',
      skill: slug,
      event_type: 'log',
      input_refs: [],
      output_refs: [],
      message: 'agent-run.dispatched',
      metadata: {
        agent_slug: slug,
        ...(project !== undefined ? { project } : {}),
        ...(costCeilingUsd !== undefined ? { kickoff_ceiling_usd: costCeilingUsd } : {}),
      },
    });
    // Bead forge-c6h — thread the bridge's own logs root
    // through as --logs-root so a dispatch carrying a --session-dir
    // (none on this generic route today — sessionDir is `undefined` here;
    // the flag is inert without it) never has to re-derive it downstream.
    deps.spawnAgentDispatch(ctx.forgeRoot, slug, runId, project, inputs, undefined, costCeilingUsd, ctx.logsRoot);
    // agents-20: start streaming this run's log to connected WS clients
    // now that events.jsonl exists (ensureTailFor no-ops on a missing
    // file, which is why the t0 event above must land first). The status
    // route re-arms after any WS reconnect.
    deps.ensureAgentRunTail(runId);
    sendJson(
      res,
      200,
      { ok: true, runId, slug, ...deps.dryBridgeAgentTurnMarker(ctx.logsRoot, '/api/agents/:slug/run', runId) },
      origin,
    );
  } catch (err) {
    // LOW-5 — runId is freshly minted per call, so this is unreachable in
    // practice; mapped anyway, as /api/architect/start already is.
    if (!sendIfDispatchRefused(res, err, origin)) sendJson(res, 500, { error: sanitizeError(err) }, origin);
  }
  return true;
};
