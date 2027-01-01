/**
 * routes.ts — `@forge/library`'s HTTP routes, as a table.
 *
 * M4 §4 step 2. Twenty-nine of these 34 routes used to reach their handlers
 * through SEVEN monolithic prefix dispatchers that `apps/forge/ui-bridge.ts` called
 * in sequence (`:2365` skills, `:2366` hooks, `:2367` authoring, `:2368`
 * templates, `:2418` instructions, `:2422` connections, `:2423` community).
 * Every one of those dispatchers is now DELETED; nothing dispatches those 29
 * routes but this table.
 *
 * THE OTHER THREE — the community-registry item's POST/PUT/DELETE arms
 * (`bridge-studio-community-crud.ts`) — are an M4 §4 step 2 RESIDUE carve:
 * they left an EIGHTH dispatcher, `handleStudioWriteRoutes`
 * (`apps/forge/bridge-studio-writes.ts`), a separate carve (M4-projects) was already
 * emptying route by route. Grouped right after the GET arm of the same URL.
 * This table is what `apps/forge/routes.ts` assembles and the host claims at
 * `apps/forge/ui-bridge.ts:2094`, before its own switch.
 *
 * ORDER. `dispatchRoute` is first-match-wins, and knowledge's table pins its
 * one real collision (`drain/cancel` vs `drain/:runId`) by order. LIBRARY HAS
 * NO COLLISION: no two of these 34 share a method and both claim any one URL.
 * `dispatchRoute` filters on method BEFORE calling `matches`
 * (`packages/kernel/route-entry.ts:108`), and every same-method near-pair is
 * separated by segment count — `/community/registry/items/:id` is three
 * segments past `community` where `:kind/:id` is two; the `{approve,override,
 * revoke-approval,probe,install}` forms are three where `/:id` is one. So an
 * order assertion would pin NOTHING here — it would pass under a swap. The
 * contract test pins the invariant that makes order irrelevant instead (no
 * two entries share a method and a URL), which fails the day an overlap is
 * added and names both rows; see `packages/library/tests/contract/route-table.test.ts`.
 *
 * MATCHERS ARE IMPORTED, NOT RE-DECLARED — a deliberate divergence from
 * `packages/knowledge/routes.ts`, which re-declares its patterns "verbatim
 * from the if-chain arms they replace". Every library route's regex is
 * exported by the module that owns the handler and used in both places, so
 * there is ONE source per route. A duplicated regex edited on one side only
 * gives a table that matches while the handler declines: the request 404s
 * with nothing red, which is the same silent shape this carve exists to
 * remove.
 */
import type { AgentFacts } from './studio/agent-facts.ts';
import { createCatalogHandler, CATALOG_URL } from './bridge-studio-catalog.ts';
import type { FlowSource } from './studio/template-library.ts';
import { pathOnly, type RouteContext, type RouteTable } from '@forge/kernel';

import {
  handleSkillsList,
  handleSkillCreate,
  handleSkillApprove,
  handleSkillUpdate,
  handleSkillDelete,
  handleSkillDetail,
  SKILL_APPROVE_RE,
  SKILL_ID_RE,
} from './bridge-studio-skills.ts';
import {
  handleHooksList,
  handleHookCreate,
  handleHookDelete,
  HOOK_ID_RE,
} from './bridge-studio-hooks.ts';
import {
  handleHookApprove,
  handleHookOverride,
  handleHookRevokeApproval,
  HOOK_APPROVE_RE,
  HOOK_OVERRIDE_RE,
  HOOK_REVOKE_RE,
} from './bridge-studio-hooks-approval.ts';
import { handleHookUpdate, handleHookDetail } from './bridge-studio-hooks-detail.ts';
import { handleHookTestFire, HOOK_TEST_FIRE_RE } from './bridge-studio-hooks-test-fire.ts';
import {
  handleTemplateCreate,
  handleTemplatePut,
  handleTemplateDeleteRoute,
  handleTemplatesList,
  handleTemplateDetail,
  TEMPLATE_ID_RE,
} from './bridge-studio-templates.ts';
import { handleStudioInstructionsRoutes, INSTRUCTIONS_DRAFT_ROUTE_RE } from './bridge-studio-instructions.ts';
import {
  handleConnectionsList,
  handleConnectionsProbe,
  handleConnectionsInstall,
  handleConnectionsDetail,
  PROBE_RE,
  INSTALL_RE as CONNECTION_INSTALL_RE,
  DETAIL_RE as CONNECTION_DETAIL_RE,
} from './bridge-studio-connections.ts';
import {
  handleCommunityList,
  handleCommunityRegistryItem,
  handleCommunityRefresh,
  handleCommunityInstall,
  handleCommunityDetail,
  REGISTRY_ROW_RE,
  INSTALL_RE as COMMUNITY_INSTALL_RE,
  DETAIL_RE as COMMUNITY_DETAIL_RE,
} from './bridge-studio-community.ts';
import {
  handleCommunityRegistryItemCreate,
  handleCommunityRegistryItemUpdate,
  handleCommunityRegistryItemDelete,
} from './bridge-studio-community-crud.ts';

/**
 * The context these handlers receive. `RouteContext` (`@forge/kernel`) is
 * `StudioContext` plus the host-supplied `readBody` — most of this package's
 * routes are writes, so the library lane met the envelope's deliberate
 * body-parsing gap immediately (unlike knowledge, whose two carved POSTs take
 * everything from the URL); T1 ruling 30 is that gap's resolution. A handler
 * that reads no body still declares the narrower `StudioContext` and is
 * assignable here by contravariance.
 */
export type LibraryRouteContext = RouteContext;

/** Matching strips the query; handlers get the RAW url and normalise for
 *  themselves, so an arm that later needs the query string still has it. */
const pathOf = pathOnly;

/**
 * Ordered, first-match-wins. Sections follow the order `apps/forge/ui-bridge.ts`
 * called the seven dispatchers in, and within a section the order that
 * dispatcher's if-chain matched its arms in. Order changes nothing while the
 * disjointness invariant holds — it is preserved because reproducing the
 * pre-carve sequence is what makes this a move rather than a redesign.
 */
/**
 * What the host supplies that this package may not import (rulings 13/59/73).
 * Built PER BRIDGE INSTANCE — there is no module-level holder, because two
 * bridges in one process must not share one.
 */
export type LibraryRouteDeps = {
  /** Agent facts, bound at `apps/forge` — library is rank 2 and agents rank 3. */
  readonly agentFacts: AgentFacts;
  /** The Flow kind's loaders — `@forge/flows` is rank 5 (ruling 113). */
  readonly flowSource: FlowSource;
};

export function libraryRoutes(deps: LibraryRouteDeps): RouteTable<LibraryRouteContext> {
  const { agentFacts, flowSource } = deps;
  const handleCatalog = createCatalogHandler(deps);
  return [
  // ---- bridge-studio-catalog.ts (1 route, the last to leave the bridge)
  {
    method: 'GET',
    path: CATALOG_URL,
    matches: (url) => pathOf(url) === CATALOG_URL,
    handler: handleCatalog,
  },
  // ---- bridge-studio-skills.ts (6 routes, was :105 :122 :273 :360 :420 :473)
  {
    method: 'GET',
    path: '/api/studio/skills',
    matches: (url) => pathOf(url) === '/api/studio/skills',
    handler: (req, res, ctx, url, method) => handleSkillsList(req, res, ctx, url, method, agentFacts),
  },
  {
    method: 'POST',
    path: '/api/studio/skills',
    matches: (url) => pathOf(url) === '/api/studio/skills',
    handler: handleSkillCreate,
  },
  {
    method: 'POST',
    path: '/api/studio/skills/:id/approve',
    matches: (url) => SKILL_APPROVE_RE.test(pathOf(url)),
    handler: handleSkillApprove,
  },
  {
    method: 'PUT',
    path: '/api/studio/skills/:id',
    matches: (url) => SKILL_ID_RE.test(pathOf(url)),
    handler: (req, res, ctx, url, method) => handleSkillUpdate(req, res, ctx, url, method, agentFacts),
  },
  {
    method: 'DELETE',
    path: '/api/studio/skills/:id',
    matches: (url) => SKILL_ID_RE.test(pathOf(url)),
    handler: (req, res, ctx, url, method) => handleSkillDelete(req, res, ctx, url, method, agentFacts),
  },
  {
    method: 'GET',
    path: '/api/studio/skills/:id',
    matches: (url) => SKILL_ID_RE.test(pathOf(url)),
    handler: (req, res, ctx, url, method) => handleSkillDetail(req, res, ctx, url, method, agentFacts),
  },

  // ---- bridge-studio-hooks.ts (list/create/delete, 3 routes)
  // + bridge-studio-hooks-approval.ts (approve/override/revoke-approval, 3 routes — carved forge-8vfn.5.39)
  // + bridge-studio-hooks-detail.ts (detail/update, 2 routes — carved forge-8vfn.5.39)
  {
    method: 'GET',
    path: '/api/studio/hooks',
    matches: (url) => pathOf(url) === '/api/studio/hooks',
    handler: (req, res, ctx, url, method) => handleHooksList(req, res, ctx, url, method, agentFacts),
  },
  {
    method: 'POST',
    path: '/api/studio/hooks',
    matches: (url) => pathOf(url) === '/api/studio/hooks',
    handler: handleHookCreate,
  },
  {
    method: 'POST',
    path: '/api/studio/hooks/:id/approve',
    matches: (url) => HOOK_APPROVE_RE.test(pathOf(url)),
    handler: handleHookApprove,
  },
  {
    method: 'POST',
    path: '/api/studio/hooks/:id/override',
    matches: (url) => HOOK_OVERRIDE_RE.test(pathOf(url)),
    handler: handleHookOverride,
  },
  {
    method: 'POST',
    path: '/api/studio/hooks/:id/revoke-approval',
    matches: (url) => HOOK_REVOKE_RE.test(pathOf(url)),
    handler: handleHookRevokeApproval,
  },
  {
    // forge-6gv.8.1: spawns a real subprocess; refused under a dry bridge.
    method: 'POST',
    path: '/api/studio/hooks/:id/test-fire',
    matches: (url) => HOOK_TEST_FIRE_RE.test(pathOf(url)),
    handler: handleHookTestFire,
  },
  {
    method: 'PUT',
    path: '/api/studio/hooks/:id',
    matches: (url) => HOOK_ID_RE.test(pathOf(url)),
    handler: handleHookUpdate,
  },
  {
    method: 'DELETE',
    path: '/api/studio/hooks/:id',
    matches: (url) => HOOK_ID_RE.test(pathOf(url)),
    handler: (req, res, ctx, url, method) => handleHookDelete(req, res, ctx, url, method, agentFacts),
  },
  {
    method: 'GET',
    path: '/api/studio/hooks/:id',
    matches: (url) => HOOK_ID_RE.test(pathOf(url)),
    handler: (req, res, ctx, url, method) => handleHookDetail(req, res, ctx, url, method, agentFacts),
  },

  // ---- bridge-studio-templates.ts (5 routes, was :175 :300 :301 :306 :317)
  {
    method: 'POST',
    path: '/api/studio/templates',
    matches: (url) => pathOf(url) === '/api/studio/templates',
    handler: (req, res, ctx, url, method) => handleTemplateCreate(req, res, ctx, url, method),
  },
  {
    method: 'PUT',
    path: '/api/studio/templates/:id',
    matches: (url) => TEMPLATE_ID_RE.test(pathOf(url)),
    handler: (req, res, ctx, url, method) => handleTemplatePut(req, res, ctx, url, method, flowSource),
  },
  {
    method: 'DELETE',
    path: '/api/studio/templates/:id',
    matches: (url) => TEMPLATE_ID_RE.test(pathOf(url)),
    handler: (req, res, ctx, url, method) => handleTemplateDeleteRoute(req, res, ctx, url, method, flowSource),
  },
  {
    method: 'GET',
    path: '/api/studio/templates',
    matches: (url) => pathOf(url) === '/api/studio/templates',
    handler: (req, res, ctx, url, method) => handleTemplatesList(req, res, ctx, url, method, flowSource),
  },
  {
    method: 'GET',
    path: '/api/studio/templates/:id',
    matches: (url) => TEMPLATE_ID_RE.test(pathOf(url)),
    handler: (req, res, ctx, url, method) => handleTemplateDetail(req, res, ctx, url, method, flowSource),
  },

  // ---- bridge-studio-instructions.ts (1 route, was :89)
  {
    method: 'POST',
    path: '/api/studio/agents/:slug/instructions-draft',
    matches: (url) => INSTRUCTIONS_DRAFT_ROUTE_RE.test(pathOf(url)),
    // Composes a draft from the request body and confirms the agent exists via
    // a guarded SKILL.md existence check; writes nothing at all.
    handler: handleStudioInstructionsRoutes,
  },

  // ---- bridge-studio-connections.ts (4 routes, was :129 :140 :153 :212)
  {
    method: 'GET',
    path: '/api/studio/connections',
    matches: (url) => pathOf(url) === '/api/studio/connections',
    handler: (req, res, ctx, url, method) => handleConnectionsList(req, res, ctx, url, method, agentFacts),
  },
  {
    method: 'POST',
    path: '/api/studio/connections/:id/probe',
    matches: (url) => PROBE_RE.test(pathOf(url)),
    // DELIBERATELY never suppressed under a dry bridge (D3, readiness stays real).
    handler: handleConnectionsProbe,
  },
  {
    method: 'POST',
    path: '/api/studio/connections/:id/install',
    matches: (url) => CONNECTION_INSTALL_RE.test(pathOf(url)),
    handler: handleConnectionsInstall,
  },
  {
    method: 'GET',
    path: '/api/studio/connections/:id',
    matches: (url) => CONNECTION_DETAIL_RE.test(pathOf(url)),
    handler: (req, res, ctx, url, method) => handleConnectionsDetail(req, res, ctx, url, method, agentFacts),
  },

  // ---- bridge-studio-community.ts (5 routes, was :406 :440 :469 :533 :539)
  {
    method: 'GET',
    path: '/api/studio/community',
    matches: (url) => pathOf(url) === '/api/studio/community',
    handler: handleCommunityList,
  },
  {
    method: 'GET',
    path: '/api/studio/community/registry/items/:id',
    matches: (url) => REGISTRY_ROW_RE.test(pathOf(url)),
    // The POST / PUT / DELETE forms of this same URL are carved below, in
    // bridge-studio-community-crud.ts — different methods, so no contention.
    handler: handleCommunityRegistryItem,
  },
  {
    method: 'POST',
    path: '/api/studio/community/refresh',
    matches: (url) => pathOf(url) === '/api/studio/community/refresh',
    // A real third-party network call made with the operator's GH_TOKEN; refused
    // under a dry bridge.
    handler: handleCommunityRefresh,
  },
  {
    method: 'POST',
    path: '/api/studio/community/:kind/:id/install',
    matches: (url) => COMMUNITY_INSTALL_RE.test(pathOf(url)),
    handler: handleCommunityInstall,
  },
  {
    method: 'GET',
    path: '/api/studio/community/:kind/:id',
    matches: (url) => COMMUNITY_DETAIL_RE.test(pathOf(url)),
    handler: handleCommunityDetail,
  },

  // ---- bridge-studio-community-crud.ts (3 routes, RESIDUE — moved from
  // apps/forge/bridge-studio-writes.ts :583 :615 :654; see file header. Same URL
  // family as the GET above — REGISTRY_ROW_RE reused, not re-declared.)
  {
    method: 'POST',
    path: '/api/studio/community/registry/items',
    matches: (url) => pathOf(url) === '/api/studio/community/registry/items',
    handler: handleCommunityRegistryItemCreate,
  },
  {
    method: 'PUT',
    path: '/api/studio/community/registry/items/:id',
    matches: (url) => REGISTRY_ROW_RE.test(pathOf(url)),
    handler: handleCommunityRegistryItemUpdate,
  },
  {
    method: 'DELETE',
    path: '/api/studio/community/registry/items/:id',
    matches: (url) => REGISTRY_ROW_RE.test(pathOf(url)),
    handler: handleCommunityRegistryItemDelete,
  },
  ];
}
