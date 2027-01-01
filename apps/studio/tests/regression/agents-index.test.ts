/**
 * PR #137 — W7-B5: per-agent history fan-out + client dedupe published a failed $4.79 run as a $0.00 "complete".
 *
 * Acceptance tests for `./agents-index.ts` — ⚑ REWRITTEN by W7-B5
 * (agents-03 / agents-04 / agents-39): the module no longer fans one
 * `GET /api/agents/:slug/history` out per roster agent and client-side-
 * dedupes (the join that published an arbitrary node's $0.00 "complete" for
 * a $4.79 failed run, with no agent name). It now maps the server-side
 * aggregate's rows (`fetchRecentAgentRunsAggregate`, studio-client →
 * `GET /api/agents/runs/recent`) onto the shared `LedgerRow` shape. These
 * tests pin:
 *   - run-level status/cost carried verbatim (agents-03);
 *   - the `agent` attribution field populated from `agents[]` (agents-04);
 *   - 'flow' rows keep `linkKind` ABSENT (flow-ledger convention) while
 *     'standalone' rows carry it.
 * The ONE read per page and its failure state (agents-39, A1-09) are pinned on
 * the mounted pages, in recent-runs-load-error.test.ts.
 */
import { test, expect } from 'vitest';
import type { RecentAgentRunWireRow } from '../../lib/studio-client';
import type { LedgerRow } from '../../lib/history-ledger';

import {
  recentRunRowToLedgerRow,
  mergeRecentAgentRuns,
} from '../../lib/agents-index';

function wireRow(over: Partial<RecentAgentRunWireRow> = {}): RecentAgentRunWireRow {
  return {
    id: '2026-08-01T00-00-00_INIT-x',
    when: '2026-08-01T00:00:00.000Z',
    what: 'Ship the ledger',
    agents: ['architect', 'project-manager'],
    status: 'failed',
    costUsd: 4.79,
    href: '/flows/forge-develop/run/2026-08-01T00-00-00_INIT-x',
    linkKind: 'flow',
    ...over,
  };
}

// ---------------------------------------------------------------------------
// recentRunRowToLedgerRow — pure mapping
// ---------------------------------------------------------------------------

test('a flow row carries RUN-level status/cost verbatim, the agent attribution, and NO linkKind (agents-03/04)', () => {
  const row = recentRunRowToLedgerRow(wireRow());
  expect(row.status).toBe('failed');
  expect(row.costUsd).toBe(4.79);
  expect(row.agent).toBe('architect, project-manager');
  expect(row.linkKind).toBeUndefined();
  expect(row.href).toBe('/flows/forge-develop/run/2026-08-01T00-00-00_INIT-x');
});

test('a standalone row keeps linkKind "standalone", its own slug attribution, and surfaces errorText as the narrative', () => {
  const row = recentRunRowToLedgerRow(wireRow({
    id: '_agent-contract-check-2026-08-02T00-00-00-000-abcd',
    agents: ['contract-check'],
    status: 'failed',
    costUsd: null,
    href: '/agents/contract-check/run/_agent-contract-check-2026-08-02T00-00-00-000-abcd',
    linkKind: 'standalone',
    errorText: 'spawn ENOENT',
  }));
  expect(row.linkKind).toBe('standalone');
  expect(row.agent).toBe('contract-check');
  expect(row.costUsd).toBeNull();
  expect(row.narrative).toBe('spawn ENOENT');
});

test('a row with no attributable agents omits the agent field entirely (never an empty-string chip)', () => {
  const row = recentRunRowToLedgerRow(wireRow({ agents: [] }));
  expect(row.agent).toBeUndefined();
});

// ---------------------------------------------------------------------------
// mergeRecentAgentRuns — STILL LIVE, restored coverage (review round 1)
// ---------------------------------------------------------------------------

/**
 * W7-B5 replaced this module's per-agent fan-out with one aggregate route,
 * and the fan-out's own unit pins went with it — but `mergeRecentAgentRuns`
 * did NOT: `lib/home-view.ts`'s `buildHomeLedgerRows` still calls it to fold
 * Home's flow rows together with the agent rows. Deleting the pins left a
 * live, load-bearing pure function with no direct coverage at all. These are
 * its four contracts, pinned against the function as it is used TODAY.
 */
function ledgerRow(id: string, when: string): LedgerRow {
  return {
    id,
    when,
    what: id,
    narrative: null,
    narrativeKinds: [],
    status: 'done',
    costUsd: null,
    href: `/x/${id}`,
  } as unknown as LedgerRow;
}

test('mergeRecentAgentRuns: flattens every source list into one ledger', () => {
  const merged = mergeRecentAgentRuns([
    [ledgerRow('a', '2026-01-01T00:00:00.000Z')],
    [ledgerRow('b', '2026-01-02T00:00:00.000Z')],
  ]);
  expect(merged.map((r) => r.id).sort()).toEqual(['a', 'b']);
});

test('mergeRecentAgentRuns: re-sorts the WHOLE merged set newest-first, not per source', () => {
  const merged = mergeRecentAgentRuns([
    [ledgerRow('older', '2026-01-01T00:00:00.000Z'), ledgerRow('newest', '2026-03-01T00:00:00.000Z')],
    [ledgerRow('middle', '2026-02-01T00:00:00.000Z')],
  ]);
  expect(merged.map((r) => r.id)).toEqual(['newest', 'middle', 'older']);
});

test('mergeRecentAgentRuns: dedupes by row.id, FIRST-seen wins — HistoryLedger renders key={row.id}, so a duplicate id is a React key collision, not merely a double listing', () => {
  const homeFlowRow = { ...ledgerRow('same-run', '2026-01-01T00:00:00.000Z'), what: 'home-owned' };
  const agentRow = { ...ledgerRow('same-run', '2026-01-01T00:00:00.000Z'), what: 'agent-owned' };
  // Home passes its own flow rows FIRST precisely so they win this dedupe.
  const merged = mergeRecentAgentRuns([[homeFlowRow], [agentRow]]);
  expect(merged).toHaveLength(1);
  expect(merged[0].what).toBe('home-owned');
});

test('mergeRecentAgentRuns: bounds the result to `limit`, and a non-positive limit yields an empty ledger rather than throwing', () => {
  const rows = [1, 2, 3, 4, 5].map((n) => ledgerRow(`r${n}`, `2026-01-0${n}T00:00:00.000Z`));
  expect(mergeRecentAgentRuns([rows], 2)).toHaveLength(2);
  expect(mergeRecentAgentRuns([rows], 0)).toHaveLength(0);
  expect(mergeRecentAgentRuns([rows], -3)).toHaveLength(0);
});
