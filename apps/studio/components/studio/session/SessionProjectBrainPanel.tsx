'use client';

import { useCallback, useState } from 'react';
import { useRouter } from 'next/navigation';

import { projectBrainBrief, projectBrainApprove, projectBrainRevise, projectBrainAbandon, type ProjectBrainSession, type EventLogEntry } from '@/lib/bridge-client';
import { disabledAttrs } from '@/lib/disabled-reason';
import { LiveLog } from '@/components/studio/LiveLog';
import { activityEvents, deriveLogLine } from '@/lib/run-log-line';
import { ProvenanceStrip } from '@/components/studio/session/ProvenanceStrip';

// ---------------------------------------------------------------------------
// SessionProjectBrainPanel — the project-brain kind's live interactive
// affordance (carried from `/project-brain/[sessionId]`, R2-10 PR2, WI-7):
// the briefing form, the analyzing/committing status text, the theme-review
// verdict, and the committed/abandoned terminal states. Unlike the
// architect/instructions kinds, project-brain never showed a StageHex/
// activity-log — that fidelity is preserved here rather than forced onto it
// for visual uniformity.
//
// W8-B3 (sessions-kinds-R02) — project-brain was the ONLY one of the eight
// session kinds with NO activity log and NO provenance strip. The events
// were being SERVED the whole time (`GET /api/events/_project-brain-<sid>`
// returned 35 rows against a live session) and the page already subscribes to
// them; nothing rendered them. So the kind that runs longest with no
// intermediate output — "Reading the project and authoring themes… this can
// take a minute." was the entire page — was also the only one with no window
// into whether anything was happening. Both now render from the SAME shared
// components every other kind uses (`LiveLog`, `ProvenanceStrip`), never a
// second local copy.
//
// W7-C2 (sessions-kinds-21/22):
//   - the panel's own back-to-project link and its per-theme <details>
//     accordion are GONE — the generic session shell already renders the one
//     back link (page.tsx's `backTo`) and the artifact pane (brain-structure
//     renderer) owns file browsing; two viewers with two selection states on
//     one screen was pure overlap. The theme COUNT stays (the review copy
//     needs it).
//   - Abandon is a two-step confirm (`abandon-brain` arms it,
//     `confirm-abandon-brain` fires, `cancel-abandon-brain` backs out) and
//     is styled as the QUIET action; Approve + commit is the primary. The
//     old styling had it backwards in practice — primaryBtn leaned on
//     `var(--accent)`, a token globals.css never defines (finding
//     sessions-kinds-V02), so the PRIMARY rendered transparent while the
//     destructive ghost rendered filled. Both buttons now use the shared
//     .btn classes every other Studio control uses.
// ---------------------------------------------------------------------------

export function SessionProjectBrainPanel({
  session,
  themes,
  onRefresh,
  events = [],
  phase,
  modelTier = null,
  terminal = false,
}: {
  session: ProjectBrainSession;
  themes: Array<{ name: string; content: string }>;
  onRefresh: () => void;
  /** W8-B3 (sessions-kinds-R02) — this session's live event stream, the SAME
   *  `useCycleEvents(cycleId)` feed the page already computes for every other
   *  kind. Defaulted so a DOM-pin test that predates the log still renders;
   *  the real page always passes it. */
  events?: EventLogEntry[];
  /** The shell payload's phase — shown only in the provenance strip. Optional
   *  for the same reason; falls back to the session's own `phase`, which is
   *  the same value from the older per-kind summary read. */
  phase?: string;
  /** The session's kickoff-selected tier, or null when none was recorded. */
  modelTier?: string | null;
  /** The shell payload's server-derived `terminal` — the ONE gate for the
   *  activity log, identical to `SessionInteractivePanel`'s: a settled
   *  session has nothing left to watch work. */
  terminal?: boolean;
}): JSX.Element {
  const router = useRouter();
  const [brief, setBrief] = useState('');
  const [busy, setBusy] = useState(false);
  const [confirmingAbandon, setConfirmingAbandon] = useState(false);
  // forge-mfv5.1.15 — the third review verdict: revise with the operator's notes.
  const [revising, setRevising] = useState(false);
  const [reviseNotes, setReviseNotes] = useState('');
  const [reviseError, setReviseError] = useState<string | null>(null);
  // A refused approve / abandon: shown beside the verdict buttons, never dropped.
  const [verdictError, setVerdictError] = useState<string | null>(null);
  const round = typeof session.round === 'number' && session.round >= 1 ? session.round : 1;

  const startAnalysis = useCallback(async () => {
    setBusy(true);
    await projectBrainBrief({ project: session.project, sessionId: session.session_id, brief });
    setBusy(false);
    onRefresh();
  }, [session.project, session.session_id, brief, onRefresh]);

  const approve = useCallback(async () => {
    setBusy(true);
    setVerdictError(null);
    const r = await projectBrainApprove({ project: session.project, sessionId: session.session_id });
    setBusy(false);
    if (!r.ok) {
      setVerdictError(r.error ?? 'The approval could not be sent.');
      return;
    }
    onRefresh();
  }, [session.project, session.session_id, onRefresh]);

  const sendRevise = useCallback(async () => {
    setBusy(true);
    setReviseError(null);
    const r = await projectBrainRevise({ project: session.project, sessionId: session.session_id, feedback: reviseNotes });
    setBusy(false);
    if (!r.ok) {
      // Keep the typed notes: a refused revise must not cost the operator their words.
      setReviseError(r.error ?? 'The revision could not be sent.');
      return;
    }
    setReviseNotes('');
    setRevising(false);
    onRefresh();
  }, [session.project, session.session_id, reviseNotes, onRefresh]);

  const abandon = useCallback(async () => {
    setBusy(true);
    setVerdictError(null);
    const r = await projectBrainAbandon({ project: session.project, sessionId: session.session_id });
    setBusy(false);
    if (!r.ok) {
      setVerdictError(r.error ?? 'The abandon could not be sent.');
      return;
    }
    setConfirmingAbandon(false);
    onRefresh();
  }, [session.project, session.session_id, onRefresh]);

  return (
    <div data-component="session-project-brain-panel">
      {/* W8-B3 (sessions-kinds-R02) — the provenance strip every other kind
          already had. `phase` prefers the shell payload's value (the same one
          driving `data-session-phase` on the page) and falls back to the
          per-kind summary's, so the strip can never disagree with the page. */}
      <ProvenanceStrip phase={phase ?? session.phase} modelTier={modelTier} />
      {session.phase === 'briefing' && (
        <div data-section="brain-briefing" style={{ marginTop: 12 }}>
          <p style={{ fontSize: 13, color: 'var(--dim)', lineHeight: 1.6 }}>
            Optionally focus the analysis (e.g. &ldquo;emphasise the build/test conventions and the module
            layout&rdquo;), then start. The agent reads the project and drafts theme pages for your review.
          </p>
          {/* `data-field` beside the `data-component` the box already carried:
              a `data-component` names a thing on the page, a `data-field`
              names something an operator can TYPE INTO, and only the second
              is addressable — the story runner resolves `[data-field]`
              (`scripts/stories/beats-drive.mjs`). S6 beat 5's act has always
              read "brief the seeding agent"; until this attribute existed no
              story could carry it out, so the beat asserted a phase nothing
              in it caused. Inventory: `dev/studio-dom-contract.md`. */}
          <textarea
            data-component="brain-brief-input"
            data-field="brain-brief"
            value={brief}
            onChange={(e) => setBrief(e.target.value)}
            rows={3}
            placeholder="Focus / guidance (optional)"
            style={textarea}
          />
          <button data-action="start-brain-analysis" {...disabledAttrs(busy ? 'Working…' : null)} onClick={() => void startAnalysis()} className="btn btn-primary">
            {busy ? 'Starting…' : 'Start analysis →'}
          </button>
        </div>
      )}

      {session.phase === 'analyzing' && (
        <div data-section="brain-analyzing" style={{ marginTop: 12, fontSize: 13, color: 'var(--dim)' }}>
          Reading the project and authoring themes… this can take a minute.
        </div>
      )}

      {session.phase === 'awaiting-review' && (
        <div data-section="brain-review" data-theme-count={themes.length} data-brain-round={round} style={{ marginTop: 12 }}>
          <p style={{ fontSize: 13, color: 'var(--dim)' }}>
            <strong data-component="brain-round">Draft round {round}</strong> — {themes.length} draft theme(s). Review them in the artifact pane on the right, then approve to commit into the central brain, or revise with notes to send them back for another draft.
          </p>
          <div style={{ display: 'flex', gap: 8, marginTop: 12, alignItems: 'center', flexWrap: 'wrap' }}>
            <button data-action="approve-brain" {...disabledAttrs(busy ? 'Working…' : confirmingAbandon ? 'Resolve the abandon confirmation first' : null)} onClick={() => void approve()} className="btn btn-primary">
              {busy ? 'Committing…' : 'Approve + commit'}
            </button>
            <button
              data-action="revise-brain"
              aria-expanded={revising}
              {...disabledAttrs(busy ? 'Working…' : confirmingAbandon ? 'Resolve the abandon confirmation first' : null)}
              onClick={() => setRevising((open) => !open)}
              className="btn"
            >
              Revise with notes…
            </button>
            {!confirmingAbandon ? (
              <button data-action="abandon-brain" disabled={busy} onClick={() => { setRevising(false); setConfirmingAbandon(true); }} style={quietDangerBtn}>
                Abandon…
              </button>
            ) : (
              <span data-section="brain-abandon-confirm" style={{ display: 'inline-flex', gap: 8, alignItems: 'center' }}>
                <span style={{ fontSize: 12.5, color: 'var(--red)' }}>Discard the drafted themes?</span>
                <button data-action="confirm-abandon-brain" disabled={busy} onClick={() => void abandon()} style={dangerBtn}>
                  {busy ? 'Abandoning…' : 'Confirm abandon'}
                </button>
                <button data-action="cancel-abandon-brain" disabled={busy} onClick={() => setConfirmingAbandon(false)} className="btn">
                  Keep reviewing
                </button>
              </span>
            )}
          </div>
          {verdictError !== null && (
            <p data-section="brain-verdict-error" role="alert" style={{ fontSize: 12.5, color: 'var(--red)', marginTop: 8 }}>{verdictError}</p>
          )}
          {revising && (
            <div data-section="brain-revise" style={{ marginTop: 12 }}>
              <p style={{ fontSize: 13, color: 'var(--dim)', lineHeight: 1.6 }}>
                Say what to correct (e.g. &ldquo;the build command is npm run build, not make&rdquo;). The agent revises the staged themes in place, applying every note.
              </p>
              <textarea
                data-component="brain-revise-input"
                data-field="brain-revise-notes"
                value={reviseNotes}
                onChange={(e) => setReviseNotes(e.target.value)}
                rows={4}
                placeholder="Revision notes"
                style={textarea}
              />
              {reviseError !== null && (
                <p data-section="brain-revise-error" role="alert" style={{ fontSize: 12.5, color: 'var(--red)' }}>{reviseError}</p>
              )}
              <button
                data-action="send-brain-revise"
                {...disabledAttrs(busy ? 'Working…' : reviseNotes.trim().length === 0 ? 'Write your revision notes first' : null)}
                onClick={() => void sendRevise()}
                className="btn btn-primary"
              >
                {busy ? 'Sending…' : 'Send for revision'}
              </button>
            </div>
          )}
        </div>
      )}

      {session.phase === 'committing' && (
        <div data-section="brain-committing" style={{ marginTop: 12, fontSize: 13, color: 'var(--dim)' }}>
          Committing themes into the central brain…
        </div>
      )}
      {session.phase === 'committed' && (
        <div data-section="brain-committed" style={{ marginTop: 12, fontSize: 13 }}>
          {/* W6-SW-3 (sweep C6#1): this click only navigates — the per-project
              brain is already bound at onboarding time (kb.yaml's
              binding:{kind:project}), not by any step here. The old copy and
              data-action name ("bind-and-return") promised a bind step that
              never existed. */}
          ✓ Brain committed.{' '}
          <button
            data-action="return-to-project"
            onClick={() => router.push(`/projects/${encodeURIComponent(session.project)}`)}
            style={linkBtn}
          >
            Return to the project
          </button>.
        </div>
      )}
      {session.phase === 'abandoned' && (
        <div data-section="brain-abandoned" style={{ marginTop: 12, fontSize: 13, color: 'var(--dim)' }}>
          Session abandoned.
        </div>
      )}
      {/* W8-B3 (sessions-kinds-R02) — the activity log, gated exactly the
          way SessionInteractivePanel gates its own: only while the session is
          not terminal, because a settled session has nothing left to watch. */}
      {!terminal && <LiveLog label="project-brain activity" lines={activityEvents(events).map(deriveLogLine)} />}
    </div>
  );
}

// W7-C2 (sessions-kinds-21 root cause, sessions-kinds-V02): the old
// primaryBtn/linkBtn leaned on `var(--accent)` — a token globals.css never
// defines, so the PRIMARY button rendered transparent while the destructive
// ghost rendered filled. Primary actions now use the shared .btn classes;
// the two abandon-flow styles below are deliberately QUIET (border-only)
// and danger-tinted respectively.
const quietDangerBtn: React.CSSProperties = { fontSize: 13, padding: '6px 16px', background: 'none', color: 'var(--dim)', border: '1px solid var(--line-2)', borderRadius: 5, cursor: 'pointer' };
const dangerBtn: React.CSSProperties = { fontSize: 13, padding: '6px 16px', background: 'none', color: 'var(--red, #f87171)', border: '1px solid var(--red, #f87171)', borderRadius: 5, cursor: 'pointer' };
const linkBtn: React.CSSProperties = { fontSize: 13, background: 'none', border: 'none', color: 'var(--ember, #ff9e4a)', cursor: 'pointer', textDecoration: 'underline', padding: 0 };
const textarea: React.CSSProperties = { width: '100%', maxWidth: 560, margin: '10px 0', fontSize: 13, fontFamily: 'var(--font-mono)', background: 'var(--panel-2)', color: 'var(--text)', border: '1px solid var(--line-2)', borderRadius: 5, padding: 8, resize: 'vertical', display: 'block' };
