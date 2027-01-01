'use client';

/**
 * FlowHeader — the header strip above the canvas in the BUILD tab.
 * Contains:
 *   - Flow selector (dropdown of all flows)
 *   - Editable flow name input
 *   - Goal textarea + data-goal-set warning when empty
 *   - Project + KB selects
 *   - Trigger chips (the flow's declared `on: merged` triggers; removable)
 *   - Save button → calls onSave() (parent PUT); handles 423 edit-lock
 *
 * Props receive the current header state; parent owns the state (FlowBuilder).
 */

import { useCallback, useEffect, useState } from 'react';
import { fetchStudioKbs } from '@/lib/studio-client';
import type { Flow, Kb, FlowTrigger } from '@/lib/studio-client';
import { SaveStatus } from '@/components/SaveStatus';
import { useSaveState } from '@/lib/useSaveState';
import { FlowSaveFindings, type FlowSaveFinding, type FlowSaveLintState } from './FlowSaveFindings';
import { FlowStarterSeed } from './FlowStarterSeed';
import { KICKOFF_SURFACES, kickoffSurfaceIdOfKind } from '@/lib/kickoff-surface';

export type FlowHeaderState = {
  name: string;
  goal: string;
  project: string;
  kb: string;
  triggers: FlowTrigger[];
};

type Props = {
  /** The flow id being edited */
  flowId: string;
  /** Current header state (controlled) */
  state: FlowHeaderState;
  /** Called when any header field changes */
  onChange: (next: FlowHeaderState) => void;
  /** Current saved version */
  version?: number;
  /** Triggered by Save; parent provides nodes/edges to include in the PUT
   *  body. W7-B4 (flows-10): the failure shape carries the bridge's per-node
   *  `findings` — rendered below the header, never thrown away. */
  onSave: () => Promise<{ ok: boolean; version?: number; error?: string; findings?: unknown[]; kickoff?: string | null }>;
  /** All flows (for the flow selector) */
  flows: Flow[];
  /** Called when the user selects a different flow from the dropdown */
  onFlowSelect: (id: string) => void;
  /** True when authoring a brand-new (unsaved) flow */
  isNew?: boolean;
  /** W7-B4 (flows-11): true only for a deletable (authored, non-seed) flow —
   *  a shipped seed renders NO delete control at all. */
  canDelete?: boolean;
  /** Fires after the two-step confirm; the parent owns the DELETE + redirect. */
  onDelete?: () => void;
};

export function FlowHeader({
  flowId,
  state,
  onChange,
  version,
  onSave,
  flows,
  onFlowSelect,
  isNew = false,
  canDelete = false,
  onDelete,
}: Props): JSX.Element {
  const [kbs, setKbs] = useState<Kb[]>([]);
  /**
   * Ruling 167 (bead `forge-8vfn.6.11.1`) — the launch surface DERIVED from
   * this flow's head station. `apps/studio` imports contracts only (§0), so
   * the one derivation lives in `@forge/flows` and this holds its answer:
   * the loaded flow's saved kind, replaced by whatever the last save
   * reported. `undefined` means "this mount has not saved yet", which is why
   * it is not `null` — `null` is a real answer (no kickoff ⇒ generic).
   */
  const [savedKickoffKind, setSavedKickoffKind] = useState<string | null | undefined>(undefined);
  /**
   * forge-8vfn.5.12 — the flow's PERSISTED kb binding, mirrored the same way
   * `savedKickoffKind` mirrors the derived launch surface: `undefined`
   * ("this mount has not saved yet") falls back to the ALREADY-FETCHED
   * roster's own entry for this flow (`flows` — a persisted read, unlike
   * `state.kb`, which is the select's local, possibly-unsaved edit); a save
   * in this mount then reports the value it just wrote — the server never
   * echoes kb back (unlike kickoff, which it derives), so what was SENT is
   * what is now on disk.
   */
  const [savedKb, setSavedKb] = useState<string | undefined>(undefined);
  // W7-B4 (flows-10): the last failed save's validation findings — cleared
  // by any subsequent successful save.
  const [saveFindings, setSaveFindings] = useState<FlowSaveFinding[]>([]);
  // forge-8vfn.5.12: the outcome of the LAST save that reported a real lint
  // verdict — 'unsaved' until one does. A save that fails WITHOUT findings
  // (locked/network/name-required — see the wrapper below) reports no lint
  // verdict at all, so it leaves this standing rather than overwriting it
  // with a fact that response never carried.
  const [lintState, setLintState] = useState<FlowSaveLintState>('unsaved');
  // W7-B4 (flows-11): two-step delete confirm.
  const [confirmingDelete, setConfirmingDelete] = useState(false);

  // Load KBs (the flow's optional knowledge base). Projects bind at run-launch (B2).
  useEffect(() => {
    const signal = { cancelled: false };
    void (async () => {
      const ks = await fetchStudioKbs();
      if (!signal.cancelled) setKbs(ks);
    })();
    return () => { signal.cancelled = true; };
  }, []);

  const goalSet = state.goal.trim().length > 0;

  // Unified save feedback (X1) — the hook maps a 423/in-flight error to `locked`.
  // The wrapper captures the failure path's `findings` (flows-10) so the
  // per-node detail renders below instead of evaporating into "validation
  // failed".
  const { saving, save: handleSave, ...saveFb } = useSaveState(async () => {
    const r = await onSave();
    const failedFindings = !r.ok && Array.isArray(r.findings) ? (r.findings as FlowSaveFinding[]) : [];
    const cleanedFindings = failedFindings.filter((f) => typeof f?.message === 'string');
    if (r.ok) {
      // The bridge only 200s a flow that passed validation — unambiguously
      // clean, and (forge-8vfn.5.12) the kb this response persisted.
      setSaveFindings([]);
      setLintState('clean');
      setSavedKb(state.kb);
      // A save is the ONLY moment the derived launch surface can change, and
      // the server is the only thing that knows it — so the badge follows
      // the response rather than waiting for a reload of the flow list.
      setSavedKickoffKind(r.kickoff ?? null);
    } else if (cleanedFindings.length > 0) {
      // A rejected save WITH findings is a real lint verdict.
      setSaveFindings(cleanedFindings);
      setLintState('findings');
    }
    // A rejected save with NO findings (423 locked, a network failure, "Name
    // your flow before saving.") reports no lint verdict at all — SaveStatus
    // already surfaces that failure; `lintState`/`saveFindings` stand as
    // they were rather than being overwritten with a fact this response
    // never carried.
    return r;
  });

  const removeTrigger = useCallback((i: number) => {
    onChange({
      ...state,
      triggers: state.triggers.filter((_, idx) => idx !== i),
    });
  }, [state, onChange]);

  const flowName = (id: string) => flows.find((f) => f.id === id)?.name ?? id;

  // forge-8vfn.5.12: the PERSISTED kb — see `savedKb`'s declaration above.
  const persistedKb = savedKb === undefined ? (flows.find((f) => f.id === flowId)?.kb ?? '') : savedKb;

  return (
    <div
      data-component="flow-header"
      data-goal-set={goalSet ? 'true' : 'false'}
      data-flow-kb={persistedKb}
      style={{
        background: 'var(--panel)',
            borderBottom: '1px solid var(--line)',
        padding: '14px 24px 10px',
        flexShrink: 0,
      }}
    >
      {/* Top row: flow selector + name + goal warning + save */}
      <div style={{ display: 'flex', alignItems: 'center', gap: 14, marginBottom: 12, flexWrap: 'wrap' }}>
        {/* Flow selector */}
        <select
          value={flowId}
          onChange={(e) => onFlowSelect(e.target.value)}
          style={{
            background: 'var(--bg-2)',
            border: '1px solid var(--line)',
            borderRadius: 'var(--radius-sm)',
            color: 'var(--text)',
 fontFamily: 'var(--font-display)',
            fontSize: 13,
            padding: '6px 11px',
            cursor: 'pointer',
            minWidth: 180,
          }}
          data-field="flow-selector"
        >
          {isNew && <option value="new">— new flow —</option>}
          {flows.map((f) => (
            <option key={f.id} value={f.id}>{f.name}</option>
          ))}
        </select>

        {/* Editable flow name */}
        <input
          type="text"
          value={state.name}
          placeholder="Flow name…"
          onChange={(e) => onChange({ ...state, name: e.target.value })}
          style={{
 fontFamily: 'var(--font-display)',
            fontSize: 18,
            fontWeight: 700,
            color: 'var(--text)',
            background: 'transparent',
            border: 'none',
            borderBottom: '2px solid transparent',
            padding: '2px 6px',
                        flex: 1,
            minWidth: 200,
            transition: 'border-color 0.15s',
          }}
          onFocus={(e) => { (e.target as HTMLInputElement).style.borderBottomColor = 'var(--ember)'; }}
          onBlur={(e) => { (e.target as HTMLInputElement).style.borderBottomColor = 'transparent'; }}
          data-field="flow-name"
        />

        {/* Goal warning badge */}
        {!goalSet && (
          <span
            data-banner="goal-warning"
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 5,
              fontSize: 11.5,
              color: 'var(--amber)',
 fontFamily: 'var(--font-mono)',
              padding: '2px 8px',
              border: '1px solid rgba(251,191,36,0.3)',
              borderRadius: 4,
              background: 'rgba(251,191,36,0.07)',
            }}
          >
            ⚠ no goal set
          </span>
        )}

        {/* Save status (unified) */}
        <SaveStatus saving={saving} {...saveFb} />

        {version !== undefined && (
          <span style={{ fontSize: 11, color: 'var(--faint)', fontFamily: 'var(--font-mono)' }}>
            v{version}
          </span>
        )}

        {/* Ruling 167 — how this flow is launched, DERIVED at save from its
            head station and shown back read-only. Not a control: an operator
            choice here could disagree with the canvas, which is exactly the
            `declared-data-fails-open` shape `flows-25` cost us. It reports the
            last SAVED file, so the copy says so rather than implying live. */}
        {(() => {
          const surfaceId = kickoffSurfaceIdOfKind(
            savedKickoffKind === undefined
              ? flows.find((f) => f.id === flowId)?.kickoff?.kind
              : savedKickoffKind,
          );
          return (
            <span
              data-component="flow-kickoff-badge"
              data-kickoff-kind={surfaceId}
              title="Derived from this flow's first station when it was last saved — save again to update it."
              style={{
                fontSize: 11,
                color: 'var(--faint)',
                fontFamily: 'var(--font-mono)',
                padding: '2px 8px',
                border: '1px solid var(--line)',
                borderRadius: 4,
                whiteSpace: 'nowrap',
              }}
            >
              Launched from: {KICKOFF_SURFACES[surfaceId].builderLabel}
            </span>
          );
        })()}

        <div style={{ flex: 1 }} />

        {/* Ruling 384: starters are opt-in, and the seed goes BEFORE the save
            because the save now RESOLVES starters rather than writing them —
            a flow referencing unseeded starters is refused, naming them. */}
        <FlowStarterSeed />

        {/* Save button */}
        <button
          onClick={() => void handleSave()}
          disabled={saving}
          data-action="save-flow"
          // W7-B4 review finding 11: the save's in-flight state is load-bearing
          // for automation and was visible only as `disabled` — so the journey
          // had to guess with a fixed sleep. Mirrored to data-* per the CWC
          // convention, the gate can wait on the real condition.
          data-save-state={saving ? 'saving' : 'idle'}
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            gap: 7,
            padding: '7px 16px',
 fontFamily: 'var(--font-display)',
            fontSize: 13,
            fontWeight: 600,
            color: saving ? 'var(--dim)' : '#fff',
            background: saving
              ? 'var(--panel-3)'
              : 'linear-gradient(135deg, #c2410c 0%, #9a3412 100%)',
            border: `1px solid ${saving ? 'var(--line-2)' : 'var(--ember-hot)'}`,
            borderRadius: 'var(--radius-sm)',
            cursor: saving ? 'not-allowed' : 'pointer',
          }}
        >
          {saving ? 'Saving…' : 'Save Flow'}
        </button>

        {/* W7-B4 (flows-11): delete for an authored flow — a shipped seed
            renders NO control at all. Two-step confirm; the parent owns the
            DELETE call + redirect. */}
        {canDelete && !confirmingDelete && (
          <button
            type="button"
            className="btn"
            data-action="delete-flow"
            onClick={() => setConfirmingDelete(true)}
            style={{ fontSize: 12, color: '#f87171' }}
          >
            Delete flow
          </button>
        )}
        {canDelete && confirmingDelete && (
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
            <span style={{ fontSize: 12, color: '#f87171' }}>Delete &quot;{flowId}&quot; permanently?</span>
            <button
              type="button"
              className="btn"
              data-action="confirm-delete-flow"
              onClick={() => { setConfirmingDelete(false); onDelete?.(); }}
              style={{ fontSize: 12, background: '#7f1d1d', color: '#fff' }}
            >
              Yes, delete
            </button>
            <button
              type="button"
              className="btn"
              data-action="cancel-delete-flow"
              onClick={() => setConfirmingDelete(false)}
              style={{ fontSize: 12 }}
            >
              Cancel
            </button>
          </span>
        )}
      </div>

      {/* W7-B4 (flows-10) + forge-8vfn.5.12: the outcome of the LAST save —
          always rendered (never absent), so a clean save is as observable
          as a rejected one. */}
      <div style={{ marginBottom: 10 }}>
        <FlowSaveFindings findings={saveFindings} lintState={lintState} />
      </div>

      {/* Goal row */}
      <div style={{ display: 'flex', alignItems: 'flex-start', gap: 10, marginBottom: 10 }}>
        <span style={{
 fontFamily: 'var(--font-display)',
          fontSize: 11,
          fontWeight: 600,
          letterSpacing: '0.08em',
          textTransform: 'uppercase' as const,
          color: 'var(--dim)',
          paddingTop: 10,
          whiteSpace: 'nowrap',
        }}>
          Goal
        </span>
        <textarea
          value={state.goal}
          placeholder="What does this flow accomplish?"
          rows={1}
          onChange={(e) => onChange({ ...state, goal: e.target.value })}
          style={{
            flex: 1,
            background: 'var(--bg-2)',
            border: '1px solid var(--line)',
            borderRadius: 'var(--radius-sm)',
            color: 'var(--text)',
 fontFamily: 'var(--font-body)',
            fontSize: 13,
            padding: '8px 11px',
                        resize: 'none',
            minHeight: 36,
            maxHeight: 'var(--pane-xs)',
            transition: 'border-color 0.12s',
          }}
          onFocus={(e) => { (e.target as HTMLTextAreaElement).style.borderColor = 'var(--ember)'; }}
          onBlur={(e) => { (e.target as HTMLTextAreaElement).style.borderColor = 'var(--line)'; }}
          data-field="flow-goal"
        />
      </div>

      {/* Meta row: project, kb, triggers — advanced, collapsed by default
          (UX spec §2). A basic flow needs none of these. */}
      <details data-section="flow-advanced" style={{ paddingBottom: 4 }}>
        <summary data-action="toggle-flow-advanced" style={{ cursor: 'pointer', fontSize: 11.5, fontWeight: 600, color: 'var(--faint)', letterSpacing: '0.06em', textTransform: 'uppercase' }}>
          Advanced — project, knowledge base &amp; triggers
        </summary>
        <div style={{ display: 'flex', alignItems: 'center', gap: 14, flexWrap: 'wrap', paddingTop: 12 }}>
        {/* B2: a flow is generic — it binds to a project at run-launch (from the
            project tab's "Run a flow"), not here. The project picker was removed. */}
        {/* KB */}
        <span style={{ fontFamily: 'var(--font-display)', fontSize: 11, fontWeight: 600, letterSpacing: '0.08em', textTransform: 'uppercase' as const, color: 'var(--faint)', marginLeft: 8 }}>Knowledge Base</span>
        <select
          value={state.kb}
          onChange={(e) => onChange({ ...state, kb: e.target.value })}
          style={{ background: 'var(--bg-2)', border: '1px solid var(--line)', borderRadius: 'var(--radius-sm)', color: 'var(--text)', fontFamily: 'var(--font-body)', fontSize: 12.5, padding: '4px 8px', cursor: 'pointer' }}
          data-field="kb-select"
        >
          <option value="">— none —</option>
          {kbs.map((k) => (
            <option key={k.id} value={k.id}>{k.name}</option>
          ))}
        </select>

        {/* Triggers: the flow's declared rows, read from its flow.yaml. */}
        <span style={{ fontFamily: 'var(--font-display)', fontSize: 11, fontWeight: 600, letterSpacing: '0.08em', textTransform: 'uppercase' as const, color: 'var(--faint)', marginLeft: 8 }}>Triggers</span>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          {state.triggers.map((tr, i) => (
            <span
              key={`${tr.on}-${tr.target.ref}-${i}`}
              data-trigger-chip={tr.target.ref}
              data-trigger-kind={tr.on}
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: 6,
                padding: '3px 10px',
                background: 'rgba(183,140,255,0.1)',
                border: '1px solid rgba(183,140,255,0.35)',
                borderRadius: 999,
                fontSize: 12,
                color: 'var(--violet)',
              }}
            >
              <span style={{ color: 'var(--faint)', fontSize: 11 }}>{`on ${tr.on} →`}</span>
              <span style={{ fontFamily: 'var(--font-display)', fontSize: 12 }}>{flowName(tr.target.ref)}</span>
              <button
                onClick={() => removeTrigger(i)}
                aria-label={`Remove trigger to ${flowName(tr.target.ref)}`}
                style={{ color: 'rgba(183,140,255,0.6)', cursor: 'pointer', fontSize: 13, background: 'none', border: 'none', padding: 0, lineHeight: 1 }}
                onMouseEnter={(e) => { (e.currentTarget as HTMLElement).style.color = 'var(--red)'; }}
                onMouseLeave={(e) => { (e.currentTarget as HTMLElement).style.color = 'rgba(183,140,255,0.6)'; }}
              >
                ✕
              </button>
            </span>
          ))}
        </div>
        </div>
      </details>
    </div>
  );
}
