'use client';

/**
 * Standalone flow run-detail — /flows/[id]/run/[runId] (R6-01 WI-2 / F4).
 *
 * D1: this route shape, mirroring `app/agents/[id]/run/[runId]/page.tsx`
 * (R6-04 WI-4) closely — `useParams()`, a `loaded` flag kept DISTINCT from
 * `found` — rather than the flat `/flows/run/<id>` form (`app/flows/[id]/
 * page.tsx` already owns the `[id]` dynamic segment for the monitor).
 *
 * A thin client shell: fetches the run (`lib/flow-run-detail-client.ts`'s
 * `fetchFlowRunDetail`, a THREE-state resolver — found / not-found /
 * unresolved, D9), the flow definition (found in `lib/studio-client.ts`'s
 * `fetchStudioFlows()` list — W7-FIX-A3: never a per-id GET, so a retired
 * flow id fires no 404) and, once a run is actually found, its review findings
 * (`fetchReviewFindingsChecked`) — then derives the timeline
 * (`lib/flow-run-timeline.ts`'s `deriveFlowRunTimeline`) and hands
 * everything to the pure, props-driven `FlowRunDetail`.
 *
 * D9: `unresolved` (5xx, other 4xx, bridge unreachable, thrown fetch, a
 * malformed 2xx body) is rendered as a THIRD state here — neither
 * `FlowRunDetail`'s timeline nor its honest not-found body, since either
 * would misrepresent a transient bridge failure as a fact about the run
 * ("this run never existed" vs. "the bridge is having a bad day").
 *
 * KNOWN GAP (documented, not closed here — same class as `run-view-client.
 * ts`'s own header): this fetch/render wiring is verified by `tsc` only, no
 * jsdom / `@testing-library/react` in this repo. A real-browser journey
 * beat (`scripts/journeys/flows-run.mjs`'s `flows-run-detail-reachable`)
 * proves the rest end to end.
 *
 * R6-01 WI-3 (F5): node click-through. A row click toggles `expandedNodeId`
 * (re-clicking the SAME row collapses it — no state is left permanently
 * open) and, on first expand only, fetches that node's own raw log via
 * `lib/flow-node-log.ts`'s `fetchNodeLog` and caches it in `nodeLogLines`
 * keyed by nodeId — a node already cached is never re-fetched. Both pieces
 * of state live HERE, not on `FlowRunDetail`, which stays a pure,
 * props-driven renderer (its own header).
 */

import { useCallback, useEffect, useState } from 'react';
import { useParams } from 'next/navigation';

import { StudioNav } from '@/components/StudioNav';
import { NotFound } from '@/components/NotFound';
import { FlowRunDetail, type RunFindings } from '@/components/studio/FlowRunDetail';
import { useDocumentTitle } from '@/lib/document-title';
import { deriveFlowRunTimeline } from '@/lib/flow-run-timeline';
import { fetchFlowRunDetail, fetchReviewFindingsChecked, fetchReviewOutcomeChecked, shouldFetchReviewFindings, resolveRunPageState, type FlowRunDetailResolution, type FlowsListRead } from '@/lib/flow-run-detail-client';
import { fetchNodeLog } from '@/lib/flow-node-log';
import { fetchStudioFlows, type Flow, type Run } from '@/lib/studio-client';
import type { RunLogLine } from '@/lib/run-log-line';
import { MAIN_CONTENT_ID } from '@/lib/main-landmark';

const SHELL_STYLE = { minHeight: '100vh', background: 'var(--bg)', display: 'flex', flexDirection: 'column' } as const;

export default function FlowRunPage() {
  const params = useParams();
  const flowId = decodeURIComponent((params?.id as string) ?? '');
  const runId = decodeURIComponent((params?.runId as string) ?? '');

  const [resolution, setResolution] = useState<FlowRunDetailResolution | null>(null);
  const [flow, setFlow] = useState<Flow | null>(null);
  const [findings, setFindings] = useState<RunFindings>({ doc: null, failed: false });
  // Distinct from `resolution?.kind === 'found'` — the fetch simply hasn't
  // resolved yet, so the page must not render either the timeline or the
  // not-found body for a run it hasn't actually checked yet (mirrors
  // app/agents/[id]/run/[runId]/page.tsx's own `loaded` precedent).
  const [loaded, setLoaded] = useState(false);

  // R6-01 WI-3 (F5): which row is expanded (null = none), and each expanded
  // node's own log lines, cached by nodeId so re-collapsing/re-expanding the
  // SAME node never re-fetches.
  const [expandedNodeId, setExpandedNodeId] = useState<string | null>(null);
  const [nodeLogLines, setNodeLogLines] = useState<Record<string, RunLogLine[]>>({});

  // W6-SW-3 (sweep C3#5): pulled out of the effect so the unresolved-run
  // body's Retry button can re-invoke the exact same load, not just the
  // browser reload the operator previously had to know to do manually.
  const load = useCallback(async (signal: { cancelled: boolean }) => {
    setLoaded(false);
    // W7-FIX-A3 (walkthrough gate): the flow DEFINITION is resolved from the
    // flows LIST (same descriptor the monitor uses), never `GET /api/studio/
    // flows/<id>` — a RETIRED flow id (`release-refine`, the pre-flow_id
    // `unknown` sentinel) is a legitimate route here (the run's own recorded
    // phases render under the "unregistered" banner) and must not fire a
    // guaranteed-404 request on every visit. A failed list read (throws) is
    // NOT "unregistered": `resolveRunPageState` downgrades a found run to
    // `unresolved` (retryable) — a fact about the flow is only ever derived
    // from an ANSWERED list.
    const [rawRes, flowsRead] = await Promise.all([
      fetchFlowRunDetail(runId),
      fetchStudioFlows().then(
        (flows): FlowsListRead => ({ ok: true, flows }),
        (): FlowsListRead => ({ ok: false }),
      ),
    ]);
    if (signal.cancelled) return;
    const { resolution: res, flow: flowDef } = resolveRunPageState(rawRes, flowId, flowsRead);
    // W7-A3 (flows-07 / home-sessions-17): findings are produced by the flow's
    // review node — only fetch once it completed (no 404 spam). W7-FIX-A3
    // (A3-11): the producer is derived from the flow definition, not a
    // literal node id.
    const [findingsDoc, outcome] = await Promise.all([
      res.kind === 'found' && shouldFetchReviewFindings(res.run, flowDef) ? fetchReviewFindingsChecked(res.run.id) : { doc: null, failed: false },
      // forge-nk1y.39: NOT behind the guard — a review that failed never completed its node.
      res.kind === 'found' ? fetchReviewOutcomeChecked(res.run.id) : { doc: null, error: false },
    ]);
    if (signal.cancelled) return;
    setResolution(res);
    setFlow(flowDef);
    setFindings({ ...findingsDoc, outcome });
    setLoaded(true);
  }, [flowId, runId]);

  useEffect(() => {
    const signal = { cancelled: false };
    void load(signal);
    return () => { signal.cancelled = true; };
  }, [load]);

  // W7-C3 (crosscut-06): per-route tab title — the run's initiative once
  // resolved, the raw run id until then.
  useDocumentTitle(
    resolution?.kind === 'found' ? (resolution.run.initiative || runId) : runId,
    flowId,
    'Runs',
  );

  // Toggle a row's expand state; fetch that node's own raw log on first
  // expand only — a node already cached in `nodeLogLines` is never
  // re-fetched, and re-clicking the SAME row collapses it back.
  // W7-FIX-A3 (A3-02): the log is keyed on the RESOLVED run id (the run's own
  // cycle id once claimed), never the raw URL segment — since W7-A3 every run
  // link is minted by INITIATIVE id, and `_logs/<initiativeId>` does not
  // exist. (The bridge route resolves the same way now; the client sends the
  // id it actually resolved so the two never disagree.)
  function handleNodeClick(nodeId: string) {
    if (expandedNodeId === nodeId) {
      setExpandedNodeId(null);
      return;
    }
    setExpandedNodeId(nodeId);
    if (nodeLogLines[nodeId] === undefined) {
      const resolvedRunId = resolution?.kind === 'found' ? resolution.run.id : runId;
      void fetchNodeLog(resolvedRunId, nodeId).then((lines) => {
        setNodeLogLines((prev) => ({ ...prev, [nodeId]: lines }));
      });
    }
  }

  if (!loaded) {
    // <main>, matching FlowRunDetail's own root element: a route's
    // [data-page] must sit on the SAME element type in every state, or a
    // selector written against one state silently misses the others. The nav
    // is the main's first child in every state, inside the page root.
    return (
      <main id={MAIN_CONTENT_ID} data-page="flow-run" data-run-id={runId} data-page-ready="false" className="muted" style={SHELL_STYLE}>
        <StudioNav />
        <div style={{ padding: 20, fontSize: 13 }}>Loading run…</div>
      </main>
    );
  }

  if (resolution?.kind === 'unresolved') {
    return (
      <main
        id={MAIN_CONTENT_ID}
        data-page="flow-run"
        data-run-id={runId}
        data-flow-id={flowId}
        data-run-resolution="unresolved"
        data-page-ready="true"
        className="muted"
        style={SHELL_STYLE}
      >
        <StudioNav />
        <div style={{ padding: 20, fontSize: 13, display: 'flex', flexDirection: 'column', gap: 10, alignItems: 'flex-start' }}>
          Could not reach the bridge to resolve this run right now — try again shortly.
          <button
            type="button"
            className="btn btn-ghost"
            data-action="retry-run-load"
            onClick={() => void load({ cancelled: false })}
            style={{ fontSize: 12.5 }}
          >
            Retry
          </button>
        </div>
      </main>
    );
  }

  // W7-A4 (crosscut-27 / artifact-plan-08's run-page sibling): a run id the
  // bridge does not know renders the ONE shared NotFound (back to the flow's
  // monitor, or to /flows when the flow itself is unknown).
  if (resolution?.kind === 'not-found') {
    return (
      <NotFound
        kind="run"
        id={runId}
        backHref={flow ? `/flows/${encodeURIComponent(flowId)}` : '/flows'}
        backLabel={flow ? `${flow.name} monitor` : 'Flows'}
      />
    );
  }

  const found = resolution?.kind === 'found';
  const run: Run | null = resolution?.kind === 'found' ? resolution.run : null;
  // W7-A4 (flows-05 / crosscut-04): a missing flow DEFINITION (retired id, or
  // the pre-flow_id `unknown` sentinel) is passed through as `null` — the
  // timeline then derives from the run's OWN recorded phases and FlowRunDetail
  // says so, instead of an empty timeline that reads as valid.
  const rows = deriveFlowRunTimeline(flow, run);

  return (
    <FlowRunDetail
      nav={<StudioNav />}
      runId={runId}
      found={found}
      flow={flow}
      run={run}
      rows={rows}
      findings={findings}
      expandedNodeId={expandedNodeId}
      nodeLogLines={nodeLogLines}
      onNodeClick={handleNodeClick}
      ready
    />
  );
}
