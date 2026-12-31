'use client';

/**
 * KbActionGroup (W7-B2, knowledge-05/06/32) — the ONE action group on the KB
 * health tab: Drain to green (primary) · Refresh this KB's index.
 *
 * Mutual gate: every action is disabled while ANY KB job runs, with the
 * server's own reason shown — the same `deriveKbActiveJob` fact the bridge
 * routes 409 with (packages/knowledge/kb-job-state.ts), fetched from
 * `GET /api/studio/kbs/:id/active-job` and re-checked while anything is in
 * flight. The UI gate is convenience; the SERVER 409s are the enforcement
 * (declared-data-fails-open discipline).
 *
 * Run history lives in the RecentRuns ledger below the panel.
 *
 * CONTAINER/VIEW split as everywhere else on this screen:
 * `KbActionGroupView` is pure and render-pin-tested
 * (lib/kb-action-group-render.test.ts).
 */

import { useCallback, useEffect, useRef, useState, type CSSProperties } from 'react';
import Link from 'next/link';
import { dispatchKbDrain, runKbMaintenance, fetchKbActiveJob, type KbActiveJob } from '@/lib/studio-client';
import type { KbDrainDisplayState } from '@/lib/kb-drain-view';
import { disabledAttrs } from '@/lib/disabled-reason';

const ACTIVE_JOB_POLL_MS = 5000;

export function KbActionGroup({
  kbId,
  drainState,
  onDrainDispatched,
  onMaintained,
}: {
  kbId: string;
  /** The drain panel's live display state (reported up by KbDrainPanel) —
   *  gates the group the instant a drain is dispatched/observed locally,
   *  without waiting a server poll round-trip. */
  drainState: KbDrainDisplayState;
  /** Fired after a successful drain dispatch — the page bumps the drain
   *  panel's attachNonce so it re-attaches to the new run. */
  onDrainDispatched?: () => void;
  onMaintained?: () => void;
}) {
  const [busy, setBusy] = useState<'drain' | 'index' | null>(null);
  const [actionResult, setActionResult] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const [activeJob, setActiveJob] = useState<KbActiveJob>(null);
  const [activeJobReason, setActiveJobReason] = useState<string | null>(null);

  const mountedRef = useRef(true);
  useEffect(() => { mountedRef.current = true; return () => { mountedRef.current = false; }; }, []);

  const refreshActiveJob = useCallback(async () => {
    const r = await fetchKbActiveJob(kbId);
    if (!mountedRef.current) return;
    if (r.ok) {
      setActiveJob(r.job);
      setActiveJobReason(r.job ? r.reason ?? null : null);
    }
    // A failed read keeps the last known job state — the server still 409s.
  }, [kbId]);

  // Active-job fact: on mount / kb change, then re-checked while anything
  // local or remote is in flight (bounded — idle KBs are not polled).
  useEffect(() => {
    setActiveJob(null);
    setActiveJobReason(null);
    setActionResult(null);
    setActionError(null);
    void refreshActiveJob();
  }, [kbId, refreshActiveJob]);
  const somethingRuns = activeJob !== null || busy !== null || drainState === 'running';
  useEffect(() => {
    if (!somethingRuns) return;
    const t = setInterval(() => { void refreshActiveJob(); }, ACTIVE_JOB_POLL_MS);
    return () => clearInterval(t);
  }, [somethingRuns, refreshActiveJob]);

  const handleDrain = useCallback(async () => {
    setBusy('drain');
    setActionError(null);
    setActionResult(null);
    const r = await dispatchKbDrain(kbId);
    if (!mountedRef.current) return;
    setBusy(null);
    if (!r.ok) {
      setActionError(r.error ?? 'drain dispatch failed');
      void refreshActiveJob();
      return;
    }
    onDrainDispatched?.();
    void refreshActiveJob();
  }, [kbId, onDrainDispatched, refreshActiveJob]);

  const handleIndex = useCallback(async () => {
    setBusy('index');
    setActionError(null);
    setActionResult(null);
    const r = await runKbMaintenance(kbId, 'index');
    if (!mountedRef.current) return;
    setBusy(null);
    if (!r.ok) {
      setActionError(r.error ?? 'index refresh failed');
      void refreshActiveJob();
      return;
    }
    const kbHalf = r.data?.kb as { applied?: number; skipped?: number } | undefined;
    const applied = typeof kbHalf?.applied === 'number' ? kbHalf.applied : 0;
    setActionResult(`index refreshed ✓ — ${applied} link${applied === 1 ? '' : 's'} repaired in this KB + brain meta-index rebuilt`);
    onMaintained?.();
  }, [kbId, onMaintained]);

  return (
    <KbActionGroupView
      kbId={kbId}
      activeJob={activeJob}
      activeJobReason={activeJobReason}
      drainState={drainState}
      busy={busy}
      actionResult={actionResult}
      actionError={actionError}
      onDrain={() => void handleDrain()}
      onRefreshIndex={() => void handleIndex()}
    />
  );
}

// ---------------------------------------------------------------------------
// View — pure, hooks-free. Exported for lib/kb-action-group-render.test.ts.
// ---------------------------------------------------------------------------

export type KbActionGroupViewProps = {
  kbId: string;
  activeJob: KbActiveJob;
  activeJobReason: string | null;
  drainState: KbDrainDisplayState;
  busy: 'drain' | 'index' | null;
  actionResult: string | null;
  actionError: string | null;
  onDrain: () => void;
  onRefreshIndex: () => void;
};

const groupBtn: CSSProperties = {
  fontSize: 11.5, padding: '5px 11px', background: 'var(--panel-2)', color: 'var(--text)',
  border: '1px solid var(--line-2)', borderRadius: 5, cursor: 'pointer',
};
const primaryBtn: CSSProperties = {
  ...groupBtn, fontSize: 12, padding: '7px 14px', color: 'var(--c-kb)', border: '1px solid var(--c-kb)', fontWeight: 600,
};

/** The reason shown when only LOCAL state (not yet the server fact) gates. */
function localGateReason(drainState: KbDrainDisplayState): string | null {
  return drainState === 'running' ? 'a drain-to-green run is active for this kb — wait for it to finish or stop it' : null;
}

export function KbActionGroupView({
  kbId, activeJob, activeJobReason, drainState, busy, actionResult, actionError, onDrain, onRefreshIndex,
}: KbActionGroupViewProps) {
  const gateReason = activeJob ? (activeJobReason ?? 'a job is active for this kb') : localGateReason(drainState);
  const gated = gateReason !== null || busy !== null || drainState === 'attaching';

  const explain: CSSProperties = { fontSize: 11, color: 'var(--faint)', lineHeight: 1.45 };
  const row: CSSProperties = { display: 'flex', alignItems: 'baseline', gap: 10, padding: '6px 0', borderTop: '1px solid var(--line)' };

  return (
    <div
      data-component="kb-action-group"
      data-active-job={activeJob?.kind ?? (drainState === 'running' ? 'drain' : 'none')}
      style={{ border: '1px solid var(--line)', borderRadius: 6, padding: '12px 16px', background: 'var(--bg-2)' }}
    >
      <div className="panel-head" style={{ padding: 0, marginBottom: 4 }}>KB ACTIONS</div>
      <div style={{ ...explain, marginBottom: 6 }}>
        One job at a time — every action below edits this KB&apos;s files, so a running job disables the rest.
      </div>

      {gateReason && (
        <div data-component="kb-action-gate-reason" role="status" style={{ fontSize: 11.5, color: 'var(--amber)', marginBottom: 6 }}>
          {gateReason}
        </div>
      )}

      <div style={row}>
        <button data-action="drain-to-green" style={{ ...primaryBtn, opacity: gated ? 0.55 : 1 }} {...disabledAttrs(gated ? (gateReason ?? (busy !== null ? `${busy} is running…` : 'attaching to the running drain…')) : null)} onClick={onDrain} title={gateReason ?? undefined}>
          {busy === 'drain' ? 'Starting…' : drainState === 'running' ? 'Draining…' : 'Drain to green'}
        </button>
        <span style={explain}>
          Loops lint → auto-fixes → one agent turn per finding, round by round, until green or an honest stop.
          Structural fixes land directly; prose edits become drafts you approve.
        </span>
      </div>

      <div style={row}>
        <button data-action="kb-index" style={{ ...groupBtn, opacity: gated ? 0.55 : 1 }} disabled={gated} onClick={onRefreshIndex} title={gateReason ?? undefined}>
          {busy === 'index' ? 'Refreshing…' : 'Refresh this KB’s index'}
        </button>
        <span style={explain}>
          Repairs THIS KB&apos;s category-index links, then rebuilds the brain meta-index counts.
        </span>
      </div>

      {(actionResult || actionError) && (
        <div
          data-component="kb-action-result"
          style={{ fontSize: 11.5, color: actionError ? 'var(--error, #f87171)' : 'var(--dim)', fontFamily: 'var(--font-mono)', padding: '8px 0 2px' }}
        >
          {actionError ?? actionResult}
        </div>
      )}

      {/* Cross-link so history is one glance away (knowledge-19/20). */}
      <div style={{ paddingTop: 8 }}>
        <Link href={`/knowledge?id=${encodeURIComponent(kbId)}&tab=health#kb-recent-runs`} data-action="goto-kb-runs" style={{ fontSize: 11, color: 'var(--faint)' }}>
          run history ↓
        </Link>
      </div>
    </div>
  );
}
