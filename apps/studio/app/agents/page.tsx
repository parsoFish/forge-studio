'use client';

/**
 * Agents index — `/agents` (T2 lane W6-IA-3).
 *
 * Ground truth this route fills: no `/agents` index existed before this —
 * `StudioNav`'s "Agents" nav item now points here (repointed in
 * W6-IA-5) and previously the only way to an agent's
 * run-history ledger was via the per-agent builder's own `HistoryLedger`
 * section (`app/agents/[id]/page.tsx:838-864`). This route gives agents
 * their own browsable index — a roster (mirroring `/library`'s own agents
 * pillar) plus a cross-agent "recent runs" view — without touching
 * `StudioNav` or its test (IA-5's lane) and without adding any new bridge
 * route (out of scope for this lane — see `lib/agents-index.ts`'s header).
 *
 * Thin client shell (mirrors `app/agents/[id]/run/[runId]/page.tsx`'s own
 * precedent): fetches the agent roster (`fetchStudioAgents`, the SAME
 * fetch `/library` already makes) and the merged "recent agent runs"
 * ledger (`fetchRecentAgentRunsAggregate`) as two
 * INDEPENDENT effects, then renders the pure `AgentsIndexView`
 * (`components/studio/AgentsIndexView.tsx`) with whatever has resolved so
 * far. `StudioNav` lives HERE, not inside the pure view, so the view stays
 * renderable via `renderToStaticMarkup` in tests — `StudioNav` reads the
 * current route via a client-only hook that needs the Next.js router
 * context bare SSR rendering cannot provide (the same reason `RunView.tsx`'s
 * own header documents for its sibling page).
 *
 * The runs fetch waits for the roster fetch to resolve first — see the second
 * effect's `if (!ready) return;` guard below.
 */

import { useCallback, useEffect, useState } from 'react';
import { StudioNav } from '@/components/StudioNav';
import { AgentsIndexView } from '@/components/studio/AgentsIndexView';
import { useDocumentTitle } from '@/lib/document-title';
import { fetchErrorPropsFrom } from '@/components/FetchErrorState';
import { useBridgeRecovery } from '@/lib/use-bridge-status';
import { fetchRecentAgentRunsAggregate, fetchStudioAgents, type Agent } from '@/lib/studio-client';
import { recentRunRowToLedgerRow, RECENT_AGENT_RUNS_LIMIT, RECENT_AGENT_RUNS_EXPANDED_LIMIT } from '@/lib/agents-index';
import type { LedgerRow } from '@/lib/history-ledger';

export default function AgentsIndexPage() {
  const [ready, setReady] = useState(false);
  const [agents, setAgents] = useState<Agent[]>([]);
  const [recentRunsReady, setRecentRunsReady] = useState(false);
  const [recentRuns, setRecentRuns] = useState<LedgerRow[]>([]);
  const [recentRunsError, setRecentRunsError] = useState<{ message: string; status?: number } | null>(null);
  const [recentRunsKey, setRecentRunsKey] = useState(0);
  const retryRecentRuns = useCallback(() => setRecentRunsKey((k) => k + 1), []);
  // W7-B5 (agents-40): the section's fetch bound — "View all runs" expands
  // it to the server route's own hard cap and refetches.
  const [recentRunsLimit, setRecentRunsLimit] = useState(RECENT_AGENT_RUNS_LIMIT);
  const showAllRecentRuns = useCallback(() => {
    setRecentRunsLimit(RECENT_AGENT_RUNS_EXPANDED_LIMIT);
    setRecentRunsKey((k) => k + 1);
  }, []);
  // W7-A1 (crosscut-01/-22): a failed roster read is an ERROR state, never
  // "No agents yet"; `loadKey` re-runs the load on Retry + bridge recovery.
  const [error, setError] = useState<{ message: string; status?: number } | null>(null);
  const [loadKey, setLoadKey] = useState(0);
  const reload = useCallback(() => setLoadKey((k) => k + 1), []);
  useBridgeRecovery(reload);

  // ---- roster fetch ----
  useEffect(() => {
    let cancelled = false;
    async function loadAgents() {
      try {
        const a = await fetchStudioAgents();
        if (cancelled) return;
        setAgents(a);
        setError(null);
      } catch (err) {
        if (cancelled) return;
        const { error: message, status } = fetchErrorPropsFrom(err);
        setError(status !== undefined ? { message, status } : { message });
      } finally {
        if (!cancelled) setReady(true);
      }
    }
    void loadAgents();
    return () => { cancelled = true; };
  }, [loadKey]);

  // ---- recent-runs fetch — depends on the roster, so it waits for `ready` ----
  useEffect(() => {
    if (!ready) return;
    let cancelled = false;
    async function loadRecentRuns() {
      try {
        const recent = await fetchRecentAgentRunsAggregate(recentRunsLimit);
        if (cancelled) return;
        setRecentRuns(recent.map(recentRunRowToLedgerRow));
        setRecentRunsError(null);
      } catch (err) {
        if (cancelled) return;
        const { error: message, status } = fetchErrorPropsFrom(err);
        setRecentRuns([]);
        setRecentRunsError(status !== undefined ? { message, status } : { message });
      }
      setRecentRunsReady(true);
    }
    void loadRecentRuns();
    return () => { cancelled = true; };
    // `agents` is set ONLY by the roster load (mount / Retry / bridge
    // recovery), so depending on it re-runs the read exactly when the
    // roster was re-read — after an outage the histories refill with the
    // roster instead of freezing at the outage result (W7-FIX-A1 review).
    // `recentRunsKey`: the section's own Retry re-runs this read alone.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, agents, recentRunsKey]);

  // W7-C3 (crosscut-06): per-route tab title.
  useDocumentTitle('Agents');

  return (
    <AgentsIndexView
      nav={<StudioNav />}
      ready={ready}
      agents={agents}
      recentRunsReady={recentRunsReady}
      recentRuns={recentRuns}
      recentRunsError={recentRunsError}
      onRetryRecentRuns={retryRecentRuns}
      recentRunsLimit={recentRunsLimit}
      onShowAllRecentRuns={recentRunsLimit < RECENT_AGENT_RUNS_EXPANDED_LIMIT ? showAllRecentRuns : null}
      nowMs={Date.now()}
      error={error}
      onRetry={reload}
    />
  );
}
