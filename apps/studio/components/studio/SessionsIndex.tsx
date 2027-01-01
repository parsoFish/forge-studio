'use client';

import type { CSSProperties } from 'react';
import Link from 'next/link';
import type { SessionIndexRow } from '@/lib/studio-client';
import { StudioPage } from '@/components/StudioPage';
import { describeLifecycle, type CancelOutcome } from '@/lib/session-lifecycle-client';
import { CancelOutcomeNotice } from '@/components/studio/session/CancelOutcomeNotice';
import { CancelSessionButton } from '@/components/studio/session/CancelSessionButton';
import { NeedsYouChip } from '@/components/studio/session/NeedsYouChip';
import { FetchErrorState } from '@/components/FetchErrorState';
import { KICKOFF_ENTRIES, sessionKindTitle } from '@/lib/session-kind-meta';

// ---------------------------------------------------------------------------
// SessionsIndexBody — the /sessions in-flight index (W6-B11; W7-B1 IA pass).
//
// Mirrors the retired session-surface-v1/sessions-index.html mockup's table
//: kind,
// project, phase (with a needs-you chip), model tier, updated, resume
// link. `sessions` arrives ALREADY sorted needs-you-first-then-updated-desc
// off the bridge (`GET /api/studio/sessions?active=1` ->
// `sortAndCapSessionIndexRows`, apps/forge/ui-bridge.ts) — this component renders
// that order verbatim, never re-sorting client-side.
//
// Props-driven presentational component — no fetch, no `useEffect` — so it
// renders identically under `react-dom/server`'s `renderToStaticMarkup`
// (`lib/sessions-index-render.test.ts`) and inside the real
// `app/sessions/page.tsx` fetch-and-`useState` wrapper, mirroring
// `ProjectsIndexBody`'s established split.
//
// Kickoff CTAs (W7-B1, crosscut-13/home-sessions-19): ONE shared list —
// `lib/session-kind-meta.ts`'s KICKOFF_ENTRIES (the generic
// `/sessions/<kind>/new` kinds, plus architect's bespoke `/architect/new`,
// SPEC §5 — community-refresh was one of them until it was
// retired, W8-B5b WI-3) — rendered in
// BOTH the populated AND the empty state, so the only in-app way to start a
// session never disappears the moment work is in flight. The old
// hand-kept KICKOFF_LINKS array (which had drifted against the kickoff
// page's own list in both directions) is deleted, not shadowed.
//
// Kind labels (W7-B1, home-sessions-20/community-21): the descriptor's own
// authored title via `sessionKindTitle` — never the raw registry id pushed
// through CSS capitalize ("Kb-Cleanup").
// ---------------------------------------------------------------------------

const cellHeadStyle: CSSProperties = {
  padding: '10px 14px', fontSize: 10.5, textTransform: 'uppercase', letterSpacing: '0.06em',
  color: 'var(--faint)', fontFamily: 'var(--font-mono)', fontWeight: 600,
};
const cellStyle: CSSProperties = { padding: '10px 14px', verticalAlign: 'middle' };

/** `''` (honest-absent — the wire never fabricates a timestamp; see
 *  `SessionIndexRow.updatedAt`'s own header, apps/forge/ui-bridge.ts) and a
 *  malformed value both render as "—", never a garbage `Invalid Date`
 *  string on screen. */
function formatUpdatedAt(iso: string): string {
  if (!iso) return '—';
  const parsedMs = Date.parse(iso);
  if (Number.isNaN(parsedMs)) return '—';
  return new Date(parsedMs).toLocaleString();
}

/** W7-A2 — the lifecycle chip's colour per state (the chip text itself is
 *  `describeLifecycle`, shared with Home and the session page). */
function stateTone(state: SessionIndexRow['state']): string {
  switch (state) {
    case 'crashed': return 'var(--red, #f87171)';
    case 'stalled': return 'var(--ember)';
    case 'awaiting-operator': return 'var(--ember)';
    case 'terminal': return 'var(--faint)';
    default: return 'var(--dim)';
  }
}

/** W7-B1 (crosscut-13 / home-sessions-19) — the kickoff CTA row, rendered in
 *  BOTH index states from the ONE shared KICKOFF_ENTRIES list. */
function KickoffRow(): JSX.Element {
  return (
    <section
      data-section="sessions-kickoff"
      aria-label="Start a new session"
      style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center', marginBottom: 18 }}
    >
      <span style={{ fontSize: 11, color: 'var(--faint)', fontFamily: 'var(--font-mono)', textTransform: 'uppercase', letterSpacing: '0.06em' }}>
        Start new
      </span>
      {KICKOFF_ENTRIES.map((k) => (
        <Link
          key={k.kind}
          className="btn"
          href={k.href}
          data-action={`kickoff-${k.kind}`}
          style={{ textDecoration: 'none', fontSize: 12 }}
        >
          {k.label}
        </Link>
      ))}
    </section>
  );
}

export type SessionsIndexFetchError = { message: string; status?: number };

/** W7A2-02 — the last successful cancel on this page: the row it was for
 *  and what the bridge said it did. Held by the owning page (survives the
 *  refetch that drops the row from the active set). */
export type SessionsLastCancel = { row: SessionIndexRow; outcome: CancelOutcome };

export function SessionsIndexBody({
  sessions,
  ready,
  onCancelled,
  lastCancel = null,
  error = null,
  onRetry,
}: {
  sessions: SessionIndexRow[];
  ready: boolean;
  /** W7-A2 — fired after a row's cancel POST succeeds so the owning page
   *  refetches; this component stays props-driven and never re-derives a
   *  row's state itself. W7A2-02: carries the cancel's real outcome. */
  onCancelled?: (row: SessionIndexRow, outcome: CancelOutcome) => void;
  lastCancel?: SessionsLastCancel | null;
  /** W7-A1 (home-sessions-29): the last fetch's failure — renders the shared
   *  failure state INSTEAD of the "No sessions in flight" zero-state. */
  error?: SessionsIndexFetchError | null;
  onRetry?: () => void;
}) {
  // Honest zero-state: only once the first fetch has actually settled
  // (`ready`) AND the set is genuinely empty AND the fetch did not fail — an
  // in-flight fetch must never flash a false "no sessions" before real data
  // arrives, and a FAILED fetch must never claim "nothing is waiting on you".
  const isEmpty = ready && !error && sessions.length === 0;

  return (
    <StudioPage
      dataPage="sessions-index"
      ready={ready}
      data={{
        'data-session-count': sessions.length,
        'data-fetch-status': error ? 'error' : ready ? 'ok' : 'loading',
      }}
      eyebrow="forge studio"
      title="Sessions"
      lede="Every in-flight interactive session, across kinds and projects. Sorted needs-you first, then last-updated. Terminal sessions are not listed here — they live on their artifacts."
    >
      {/* sessions-kinds-16 — the lede above says terminal sessions "live on
          their artifacts" but named no path to any of them. Monitor's
          history ledger (lib/session-ledger.ts's deriveSessionLedgerRows)
          joins every spine session regardless of phase, so it is where a
          finished session is actually still findable; static (no fetch
          dependency), so it renders in every state including loading,
          reusing the SAME `open-monitor` action MonitorSummaryStrip.tsx
          already uses for this exact link. */}
      <div data-section="terminal-sessions-pointer" style={{ marginBottom: 14, fontSize: 12.5, color: 'var(--faint)' }}>
        Looking for a finished session?{' '}
        <Link href="/monitor" data-action="open-monitor" style={{ color: 'var(--ember, #FF9E4A)' }}>
          See its history in Monitor →
        </Link>
      </div>
      {error ? (
        <div style={{ marginBottom: sessions.length > 0 ? 18 : 0 }}>
          <FetchErrorState what="sessions" error={error.message} status={error.status} onRetry={onRetry} />
        </div>
      ) : null}
      {/* W7A2-02 — what the last cancel on this page actually did; the row
          itself has (rightly) dropped out of the active set, so the notice
          is the only trace the operator gets. */}
      {lastCancel !== null && (
        <div style={{ marginBottom: 14 }}>
          <CancelOutcomeNotice outcome={lastCancel.outcome} subject={`${lastCancel.row.kind} · ${lastCancel.row.sessionId}`} />
        </div>
      )}
      {/* W7-B1 (crosscut-13): the kickoff CTAs render whenever the read
          settled honestly — populated AND empty alike; only a FAILED read
          keeps them out (the failure state is the whole story then). */}
      {ready && !error && <KickoffRow />}
      {/* Review round 1: while the FIRST fetch is still in flight
          (`!ready`, no rows yet) render NO body at all — an empty table
          would claim "nothing in flight" before any data exists, the exact
          false flash the isEmpty gate already forbids for the zero-state. */}
      {!ready && sessions.length === 0 ? null : error && sessions.length === 0 ? null : isEmpty ? (
        <section
          data-section="sessions-empty"
          aria-label="No sessions in flight"
          style={{
            padding: '28px 30px', background: 'var(--panel)', border: '1px solid var(--line)',
            borderRadius: 'var(--radius)', display: 'flex', flexDirection: 'column', gap: 14,
          }}
        >
          <h2 style={{ fontFamily: 'var(--font-display)', fontSize: 18, fontWeight: 700, color: 'var(--text)', margin: 0 }}>
            No sessions in flight
          </h2>
          <p style={{ fontSize: 13.5, color: 'var(--dim)', maxWidth: 560, lineHeight: 1.6, margin: 0 }}>
            Nothing is waiting on you right now. Start a new session with the buttons above.
          </p>
        </section>
      ) : (
        <section
          data-section="sessions-table"
          data-session-count={sessions.length}
          style={{ background: 'var(--panel)', border: '1px solid var(--line)', borderRadius: 'var(--radius)', overflowX: 'auto' }}
        >
          <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
            <thead>
              <tr style={{ textAlign: 'left', borderBottom: '1px solid var(--line-2)', background: 'var(--panel-2)' }}>
                <th style={cellHeadStyle}>Kind</th>
                <th style={cellHeadStyle}>Project</th>
                <th style={cellHeadStyle}>Phase</th>
                <th style={cellHeadStyle}>State</th>
                <th style={cellHeadStyle}>Model</th>
                <th style={cellHeadStyle}>Updated</th>
                <th style={cellHeadStyle} />
              </tr>
            </thead>
            <tbody>
              {sessions.map((s) => (
                <tr
                  key={`${s.kind}-${s.sessionId}`}
                  data-session-kind={s.kind}
                  data-session-phase={s.phase}
                  data-needs-you={s.needsYou}
                  data-session-state={s.state}
                  style={{ borderBottom: '1px solid var(--line)' }}
                >
                  <td style={cellStyle}>
                    {/* W7-B1 (home-sessions-20/community-21): the
                        descriptor's own authored title, and a second
                        row-level click target into the session
                        (home-sessions-24's "the row itself is not
                        clickable"). The raw registry id stays on the
                        <tr>'s data-session-kind, untouched. */}
                    <Link
                      href={s.href}
                      data-action="open-session"
                      style={{ fontFamily: 'var(--font-mono)', fontWeight: 600, color: 'var(--text)', textDecoration: 'none' }}
                    >
                      {sessionKindTitle(s.kind)}
                    </Link>
                  </td>
                  <td style={cellStyle}>
                    <span style={{ fontFamily: 'var(--font-mono)', color: 'var(--steel)' }}>{s.project}</span>
                  </td>
                  <td style={cellStyle}>
                    <span style={{ color: s.needsYou ? 'var(--ember)' : 'var(--dim)', fontFamily: 'var(--font-mono)' }}>
                      {s.phase}
                    </span>
                    {/* W7-B1 (home-sessions-03/24, community-24): a
                        labelled chip with its own status token — never
                        the borrowed "retrying", never colour-only. */}
                    {s.needsYou && (
                      <span style={{ marginLeft: 8, verticalAlign: 'middle', display: 'inline-flex' }}>
                        <NeedsYouChip />
                      </span>
                    )}
                  </td>
                  <td style={{ ...cellStyle, maxWidth: 360 }}>
                    {/* W7-A2 — the bridge-derived lifecycle, verbatim: a crashed
                        row shows the runner's own error, a stalled row the
                        silence; never re-derived from phase/timestamps here. */}
                    <span
                      data-session-state-chip
                      title={s.error ?? undefined}
                      style={{
                        display: 'inline-block', maxWidth: 360, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
                        fontSize: 11.5, color: stateTone(s.state), fontFamily: 'var(--font-mono)', verticalAlign: 'middle',
                      }}
                    >
                      {describeLifecycle(s.state, s.error, s.idleMs, s.phase)}
                    </span>
                  </td>
                  <td style={cellStyle}>
                    <span style={{ color: 'var(--faint)', fontFamily: 'var(--font-mono)' }}>{s.modelTier ?? '—'}</span>
                  </td>
                  <td style={cellStyle}>
                    <span style={{ color: 'var(--faint)', fontFamily: 'var(--font-mono)', whiteSpace: 'nowrap' }}>
                      {formatUpdatedAt(s.updatedAt)}
                    </span>
                  </td>
                  <td style={{ ...cellStyle, whiteSpace: 'nowrap' }}>
                    <Link
                      href={s.href}
                      data-action="resume-session"
                      style={{ color: 'var(--ember)', fontWeight: 600, textDecoration: 'none', whiteSpace: 'nowrap', marginRight: 10 }}
                    >
                      Open →
                    </Link>
                    {/* W7-A2 — cancel for every kind, from the row (two-step
                        confirm inside the button); a terminal row has nothing
                        to cancel. */}
                    {s.state !== 'terminal' && (
                      <CancelSessionButton kind={s.kind} sessionId={s.sessionId} project={s.project} compact onCancelled={(outcome) => onCancelled?.(s, outcome)} />
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}
    </StudioPage>
  );
}
