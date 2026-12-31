/**
 * routes.ts — `@forge/knowledge`'s HTTP routes, as a table.
 *
 * M4 §4 step 2. These routes used to reach their handlers through two
 * monolithic prefix dispatchers that `apps/forge/ui-bridge.ts` called in sequence
 * (`:2366-2367`). The handlers have not moved; what has moved is the
 * DISPATCH, out of an if-chain buried in a 6,602-line host and into a table
 * `apps/forge/routes.ts` assembles.
 *
 * ORDER IS THE CONTRACT, NOT A DETAIL. `dispatchRoute` is first-match-wins
 * and the patterns below genuinely overlap: `/api/studio/kbs/<id>/drain/cancel`
 * also matches the `drain/:runId` pattern with `runId === 'cancel'`. Today
 * the methods differ too (POST vs GET), but the order is what the if-chain
 * relied on and the order is what is preserved here. Getting this wrong
 * dispatches the wrong handler and still returns 200 — which no status-code
 * assertion catches — so `tests/contract/routes-table.test.ts` pins each
 * colliding URL to the entry that must claim it.
 *
 * CARVED: every knowledge route. `handleStudioKbRoutes` is DELETED, along
 * with `apps/forge/ui-bridge.ts`'s import of it; nothing dispatches these
 * routes but this table.
 *
 * `dryClassification` — three provenances, stated separately because they are
 * NOT the same kind of claim:
 *   · The drain POSTs, `POST /api/studio/kbs` and the guidance POST are
 *     carried from `apps/forge/dry-bridge.ts` VERBATIM, all `exempt-local`
 *     there.
 *   · The GETs are NOT in that table and never were — it is a mutating-route
 *     table. They are `exempt-local` here by CONSTRUCTION, not by lookup:
 *     each reads on-disk state and nothing else — no spawn, no remote call,
 *     no write — so running them for real under a dry bridge is safe. If one
 *     ever grows a spawn, this value becomes wrong and the route must gain a
 *     real `dry-bridge.ts` row.
 *   · `POST /api/studio/kbs/:id/maintenance` is ONE row classified
 *     `stub-actions`, and it is the only entry in this table whose
 *     classification is a JUDGEMENT rather than a copy. See its own comment
 *     below; the short version is T1 ruling 29 — `op` is a BODY field, and a
 *     discriminator `matches: (url) => boolean` cannot read is not one the
 *     table can split on.
 *
 * The field is non-optional in `RouteEntry` because a carved route that lost
 * its classification would be a route that SPAWNS under `FORGE_DRY_BRIDGE=1`;
 * the contract test asserts every entry carries one.
 */
import { pathOnly, type RouteContext, type RouteTable } from '@forge/kernel';

import {
  handleKbList,
  handleKbResolveNode,
  handleKbNode,
  handleKbGet,
} from './bridge-studio-kb-routes-read.ts';
import { createKbCreateHandler, handleKbGuidance, type KbCreateDeps } from './bridge-studio-kb-routes-lifecycle.ts';
import { handleKbFixAgentStatus, createKbMaintenanceHandler } from './bridge-studio-kb-routes-maintenance.ts';
import {
  handleKbDrainCancel,
  handleKbActiveJob,
  createKbRunsHandler,
  createKbDrainRunHandler,
  createKbDrainStartHandler,
  createKbDrainStatusHandler,
  type KbDrainTailDeps,
} from './kb-drain-routes.ts';
import type { KbDrainRunFixTurnFn } from './bridge-studio-kb-drain.ts';
import type { SessionReadabilityProbe } from './kb-drain-model.ts';

/**
 * The context these handlers receive. `StudioContext` moved to `@forge/kernel`
 * with the rest of the HTTP envelope (T1 ruling on PARK 2), so this is now a
 * re-export rather than the structural duplicate it had to be while the type
 * still lived in `apps/forge/bridge-studio.ts`.
 */
export type KnowledgeRouteContext = RouteContext;

const KB = String.raw`/api/studio/kbs`;

/**
 * Matching strips the query; handlers get the RAW url and normalise for
 * themselves, so an arm that later needs the query string still has it.
 * `pathOnly` is imported from `@forge/kernel` now — the local copy existed only
 * to avoid a `package-to-legacy` import, and that reason is gone.
 */
const pathOf = pathOnly;

/** Matchers, verbatim from the if-chain arms they replace — see the note in
 *  `@forge/kernel`'s `RouteEntry` on why `matches` is a predicate rather than
 *  something derived from `path`: these are existing hand-written regexes and
 *  deriving a matcher would quietly re-specify them. */
const m = {
  resolveNode: new RegExp(String.raw`^${KB}/resolve-node/(.+)$`),
  node: new RegExp(`^${KB}/([^/]+)/nodes/([^/]+)$`),
  one: new RegExp(`^${KB}/([^/]+)$`),
  guidance: new RegExp(`^${KB}/([^/]+)/guidance$`),
  fixAgent: new RegExp(`^${KB}/([^/]+)/fix-agent/([^/]+)$`),
  maintenance: new RegExp(`^${KB}/([^/]+)/maintenance$`),
  drainCancel: new RegExp(`^${KB}/([^/]+)/drain/cancel$`),
  activeJob: new RegExp(`^${KB}/([^/]+)/active-job$`),
  runs: new RegExp(`^${KB}/([^/]+)/runs$`),
  drainRun: new RegExp(`^${KB}/([^/]+)/drain/([^/]+)$`),
  drain: new RegExp(`^${KB}/([^/]+)/drain$`),
} as const;

/**
 * Ordered, first-match-wins. The order below is the order the two if-chains
 * these arms were carved from matched them in: the `bridge-studio-kbs.ts`
 * arms precede the six `bridge-studio-kb-drain.ts` arms.
 */
/**
 * The collaborators this package cannot import, supplied by the host.
 *
 * `apps/forge/routes.ts` is where the real implementations live, because
 * `classify()` gives that tree no rule at all — the same assembly point, and
 * the same reason, as `projectsRoutes(deps)`. Declared structurally so this
 * package names no forbidden module even in a type position.
 */
export type KnowledgeRouteDeps = KbCreateDeps & KbDrainTailDeps & {
  /**
   * The real brain-fix turn (M4 ruling 86). This package is rank 2 and
   * `@forge/sessions` is rank 4, so the drain declares
   * a PORT (`KbDrainRunFixTurnFn`, in this package's own vocabulary) and the
   * assembly supplies the implementation — `apps/forge/brain-fix-turn.ts`,
   * where the `KbDrainRunFixTurnFn` annotation on the real function is also
   * the drift check between the two sides.
   */
  runFixTurn: KbDrainRunFixTurnFn;
  /** M7-C U8 (bead forge-u8y2) — same rank problem as `runFixTurn`, same
   *  REQUIRED shape — see `design.md` ("The session-readability port"). */
  sessionIsReadable: SessionReadabilityProbe;
  /** HIGH-1 (row 206 follow-up, forge-8vfn.8.5.56) — same rank problem as
   *  `runFixTurn`: `spawnBrainFix`'s dispatch claim needs the real
   *  `isTurnAlive` (`@forge/sessions`, rank 4); the assembly supplies it.
   *  Required: a caller that forgot it would let a live holder go unseen. */
  isTurnAlive(pid: number, ownershipMark: string): boolean;
};

export function knowledgeRoutes(deps: KnowledgeRouteDeps): RouteTable<KnowledgeRouteContext> {
  const handleKbCreate = createKbCreateHandler(deps);
  // The route that dispatches a real fix turn takes it from `deps`.
  const handleKbMaintenance = createKbMaintenanceHandler(deps);
  const handleKbDrainStart = createKbDrainStartHandler(deps);
  // knowledge-01 (forge-6gv.6.1): `ensureAgentRunTail`/`releaseAgentRunTail`
  // are OPTIONAL on `KnowledgeRouteDeps` — every existing caller (every route
  // test in this package) supplies neither and stays unaffected; only the
  // real assembly (`apps/forge/routes.ts`) supplies the real implementations.
  // `sessionIsReadable` does NOT ride along with that optionality (see above).
  const handleKbDrainRun = createKbDrainRunHandler(deps);
  const handleKbRuns = createKbRunsHandler(deps);
  const handleKbDrainStatus = createKbDrainStatusHandler(deps);
  return [
  {
    method: 'GET',
    path: '/api/studio/kbs',
    matches: (url) => pathOf(url) === '/api/studio/kbs',
    dryClassification: 'exempt-local',
    handler: handleKbList,
  },
  {
    method: 'GET',
    path: '/api/studio/kbs/resolve-node/:nodeId',
    // MUST precede the bare `:id` GET, which would capture `resolve-node` as
    // a kb id — the hazard the source recorded at bridge-studio-kbs.ts:1177.
    matches: (url) => m.resolveNode.test(pathOf(url)),
    dryClassification: 'exempt-local',
    handler: handleKbResolveNode,
  },
  {
    method: 'GET',
    path: '/api/studio/kbs/:id/nodes/:nodeId',
    matches: (url) => m.node.test(pathOf(url)),
    dryClassification: 'exempt-local',
    handler: handleKbNode,
  },
  {
    method: 'GET',
    path: '/api/studio/kbs/:id',
    matches: (url) => m.one.test(pathOf(url)),
    dryClassification: 'exempt-local',
    handler: handleKbGet,
  },
  {
    method: 'POST',
    path: '/api/studio/kbs',
    matches: (url) => pathOf(url) === '/api/studio/kbs',
    // dry-bridge.ts:265 — 'creates a local KB directory'.
    dryClassification: 'exempt-local',
    handler: handleKbCreate,
  },
  {
    method: 'POST',
    path: '/api/studio/kbs/:id/guidance',
    // dry-bridge.ts — 'writes a local guidance markdown file'.
    dryClassification: 'exempt-local',
    handler: handleKbGuidance,
    matches: (url) => m.guidance.test(pathOf(url)),
  },
  {
    method: 'GET',
    path: '/api/studio/kbs/:id/fix-agent/:runId',
    matches: (url) => m.fixAgent.test(pathOf(url)),
    dryClassification: 'exempt-local',
    handler: handleKbFixAgentStatus,
  },
  {
    method: 'POST',
    path: '/api/studio/kbs/:id/maintenance',
    matches: (url) => m.maintenance.test(pathOf(url)),
    // ONE row for two ops (T1 ruling 29, which amends 26/27 to
    // MATCHER-VISIBLE discriminators only). `op` arrives in the request BODY;
    // `matches` is `(url) => boolean` and the body is a consumable stream, so
    // unlike a path, method or query, `op` is not something this table can
    // split on.
    //
    // `stub-actions` is the honest value, MEASURED not assumed — it is what
    // the handler does under `FORGE_DRY_BRIDGE=1`: `op=fix-agent` (the one op
    // that spawns) is refused by the inline `isDryBridge()` guard, and
    // `op=index` proceeds in full — all local.
    //
    // `BRIDGE_ROUTE_CLASSIFICATION` KEEPS its two finer-grained op rows
    // (fix-agent → refuse, the local ops → exempt-local): it CLASSIFIES, it does not
    // DISPATCH. The coverage test pairs this one table row to both of them.
    // `tests/contract/routes-table.test.ts` pins the guard with a positive
    // control in both directions.
    dryClassification: 'stub-actions',
    handler: handleKbMaintenance,
  },
  {
    method: 'POST',
    path: '/api/studio/kbs/:id/drain/cancel',
    // MUST precede `drain/:runId`, which also matches this URL with
    // runId === 'cancel'.
    matches: (url) => m.drainCancel.test(pathOf(url)),
    dryClassification: 'exempt-local',
    handler: handleKbDrainCancel,
  },
  {
    method: 'GET',
    path: '/api/studio/kbs/:id/active-job',
    matches: (url) => m.activeJob.test(pathOf(url)),
    dryClassification: 'exempt-local',
    handler: handleKbActiveJob,
  },
  {
    method: 'GET',
    path: '/api/studio/kbs/:id/runs',
    matches: (url) => m.runs.test(pathOf(url)),
    dryClassification: 'exempt-local',
    handler: handleKbRuns,
  },
  {
    method: 'GET',
    path: '/api/studio/kbs/:id/drain/:runId',
    matches: (url) => m.drainRun.test(pathOf(url)),
    dryClassification: 'exempt-local',
    handler: handleKbDrainRun,
  },
  {
    method: 'POST',
    path: '/api/studio/kbs/:id/drain',
    matches: (url) => m.drain.test(pathOf(url)),
    dryClassification: 'exempt-local',
    handler: handleKbDrainStart,
  },
  {
    method: 'GET',
    path: '/api/studio/kbs/:id/drain',
    matches: (url) => m.drain.test(pathOf(url)),
    dryClassification: 'exempt-local',
    handler: handleKbDrainStatus,
  },
];
}
