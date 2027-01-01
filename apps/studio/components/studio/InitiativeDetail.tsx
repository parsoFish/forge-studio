'use client';

/**
 * InitiativeDetail — the R4-13 roadmap DAG node's detail body, extracted from
 * `RoadmapNode` (RoadmapDag.tsx) as a PURE re-home (W6-RV-1, the
 * direction-agnostic first step toward the time-axis canvas, RV-2). Every
 * data-* attribute and the surrounding DOM shape are byte-identical to the
 * markup this replaces — see `lib/roadmap-dag-render.test.ts` (the AT4/AT5
 * cases plus the W6-RV-1 collapsed-card/badge-arithmetic block) for the pin;
 * there is no separate `initiative-detail-render.test.ts` file.
 *
 * Deps line, blocked/blocked-until-planned locks, WI badges (via
 * `topoLevels`), the run dig-in (active + prior cycles), demo-builder link,
 * plan/start-development triggers, and the recovery region
 * (`data-section="recovery-detail"`) all live here. `RoadmapNode` now owns
 * only the click-to-toggle header + the default-collapsed uniform card; this
 * component owns everything that used to be `[data-node-detail]`'s children
 * — including the `[data-node-detail]` wrapper itself, so the caller only
 * has to pass `expanded` and does not have to re-implement the
 * always-mounted / display-toggled contract (AT5: the recovery-detail region
 * must never be reachable only through a click, or it silently vanishes from
 * a re-homed subtree).
 *
 * W6-RV-2: hosted inside `RoadmapCanvas`'s push drawer now (always rendered
 * `expanded={true}` there — the canvas itself never inline-expands a card).
 * One small ADDITIVE change for the canvas world: `onDepJump`, when passed,
 * turns the "Depends on" line's ids into individually-clickable
 * `[data-dep-jump]` spans (the b-prime mock's dep-chip jump/pan behaviour) —
 * every existing data-* attribute and the rest of the DOM shape are
 * untouched; omitting the prop (no consumer does, post-RV-2) falls back to
 * the original plain-text join.
 */

import * as React from 'react';
import { useCallback, useState } from 'react';
import Link from 'next/link';

import type { RoadmapWorkItem, RecoveryInspect } from '@/lib/bridge-client';
import type { TopoLevelResult } from '@/lib/dep-layout';
import { isRecoverableStatus, type AttemptInfo } from '@/lib/recovery-attrs';
import { COST_TERMINAL_CYCLE_STATUSES } from '@/lib/cycle-cost-cache';
import { disabledAttrs } from '@/lib/disabled-reason';
import { branchDiscardRefusal } from '@/lib/run-controls';
import type { DevelopCardState, PlanCardState } from './RoadmapCanvas';
import { EnqueueOutcomeLine } from './EnqueueOutcomeLine';
import { RepointGate } from '@/components/studio/RepointGate';
import { KickoffAddWorkItem } from './KickoffAddWorkItem';

/** forge-mfv5.1.54: `requeue-discard` is the Requeue re-posted with `discardBranch: true` after its refusal was confirmed. */
export type RecoveryActionKind = 'requeue' | 'requeue-discard' | 'abandon';
export type RecoveryActionResult = { ok: boolean; error?: string; data?: Record<string, unknown> };

export type InitiativeDetailProps = {
  /** Visual toggle only — this component is ALWAYS mounted (see AT5 note
   *  above); `expanded` just switches `display: flex` vs `none`. */
  expanded: boolean;
  initiativeId: string;
  status: string;
  dependsOnInitiatives: string[];
  blocked: boolean;
  blockedBy: string[];
  /** The hard clauses the scheduler's refused claim named. */
  blockedClauses?: string[];
  unplanned: boolean;
  wiLevels: TopoLevelResult<RoadmapWorkItem> | null;
  /**
   * The MOST RECENT attempt first (index 0), then every older attempt.
   * "Most recent" is not the same claim as "currently running" — index 0 is
   * only labelled "active run" when `status` (below) is itself non-terminal
   * (forge-6gv.13.1: an 18-day-old FAILED cycle still sat at index 0 and
   * read "active run" unconditionally).
   */
  runCycleIds: string[];
  onOpenDemo?: () => void;
  plan: PlanCardState;
  /** W8-A3 (`flows-37`): `confirmRepoint` is the operator's answer to a
   *  cross-flow move, sent only from the confirmation this card renders. */
  onPlan?: (initiativeId: string, confirmRepointFrom?: string) => void | Promise<void>;
  canStartDevelopment: boolean;
  develop: DevelopCardState;
  onStart?: (initiativeId: string, confirmRepointFrom?: string) => void | Promise<void>;
  /** W8-A3 (`flows-37`): dismiss a pending repoint confirmation without
   *  dispatching anything — resets that card's transient state to idle. */
  onDismissRepoint?: (kind: 'plan' | 'develop', initiativeId: string) => void;
  attempt: AttemptInfo;
  recoveryDetail: RecoveryInspect | null;
  recoveryBusy: boolean;
  recoveryNote: string;
  onInspectRecovery: () => void | Promise<void>;
  onRecoveryAction: (kind: RecoveryActionKind) => void | Promise<RecoveryActionResult | undefined | void>;
  /**
   * Which destructive recovery act is ARMED and waiting for a second press.
   * Defaults to none, so every caller is unchanged.
   *
   * It is a prop rather than pure local state for the same reason
   * `RunControls`' own confirm panel is asserted only by absence: a server
   * render runs no click handler, so the armed branch would otherwise be
   * unreachable to the test that has to prove it renders (bead
   * `forge-8vfn.7.5.5`).
   */
  initialPendingRecovery?: 'abandon' | null;
  /** W6-RV-2: when present, each dependency id in the "Depends on" line
   *  becomes a `[data-dep-jump]` click target instead of plain text. */
  onDepJump?: (initiativeId: string) => void;
  /** forge-nk1y.12: refetch the roadmap after a work item is added at the Kickoff gate. */
  onWorkItemAdded?: () => void | Promise<void>;
  /** D-49: a FAILED initiative's recorded PM validation errors — present ⇒ Requeue runs the PM in repair mode. */
  pmRepairErrors?: string[];
  /** forge-mfv5.1.37: a FAILED initiative's served failure note (e.g. "rebase conflict onto <sha>"), shown by name. */
  failNote?: string;
};

export function InitiativeDetail({
  expanded,
  initiativeId,
  status,
  dependsOnInitiatives,
  blocked,
  blockedBy,
  blockedClauses = [],
  unplanned,
  wiLevels,
  runCycleIds,
  onOpenDemo,
  plan,
  onPlan,
  canStartDevelopment,
  develop,
  onStart,
  onDismissRepoint,
  attempt,
  recoveryDetail,
  recoveryBusy,
  recoveryNote,
  onInspectRecovery,
  onRecoveryAction,
  onDepJump,
  onWorkItemAdded,
  pmRepairErrors,
  failNote,
  initialPendingRecovery = null,
}: InitiativeDetailProps) {
  const handleInspect = useCallback(() => void onInspectRecovery(), [onInspectRecovery]);
  const [discard, setDiscard] = useState<{ branch: string; commits: number | null } | null>(null);
  const handleRequeue = useCallback(async () => {
    setDiscard(null);
    const r = await onRecoveryAction('requeue');
    setDiscard(r ? branchDiscardRefusal(r) : null);
  }, [onRecoveryAction]);
  const confirmDiscard = useCallback(() => {
    setDiscard(null);
    void onRecoveryAction('requeue-discard');
  }, [onRecoveryAction]);
  /**
   * ABANDON IS ARM-THEN-CONFIRM, matching `RunControls` (bead
   * `forge-8vfn.7.5.5`). The same destructive act had two contracts: the
   * run-detail surface required a second press behind a visible panel, and this
   * drawer POSTed on the FIRST click, gated only by `recoveryBusy`. Abandon
   * deletes the initiative's worktree and branch, and `RunControls`' own header
   * records what a one-press abandon cost: a double-click re-entered with the
   * guard already false and abandoned a run without the operator ever seeing a
   * confirmation. One act, one contract, and the stricter one is the right one.
   *
   * Requeue is deliberately NOT gated: it is recoverable, and a confirm on a
   * safe act teaches the operator to click through the one that is not. When it
   * is NOT recoverable — the bridge refused it because it would delete branch
   * commits not on origin/main (forge-mfv5.1.54) — the drawer asks first.
   */
  const [pendingAbandon, setPendingAbandon] = useState<boolean>(initialPendingRecovery === 'abandon');
  const armAbandon = useCallback(() => setPendingAbandon(true), []);
  const cancelAbandon = useCallback(() => setPendingAbandon(false), []);
  const confirmAbandon = useCallback(() => {
    setPendingAbandon(false);
    void onRecoveryAction('abandon');
  }, [onRecoveryAction]);
  // Reviewer finding (MEDIUM): a dep-jump chip is a real interactive
  // control (it selects + pans the canvas), not decorative text, so it
  // needs the same activation contract a native <button> gets for free —
  // a bare <span onClick> is mouse/pointer-only and invisible to keyboard
  // navigation and screen readers.
  const handleDepJumpKeyDown = useCallback(
    (depId: string) => (e: React.KeyboardEvent<HTMLSpanElement>) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        onDepJump?.(depId);
      }
    },
    [onDepJump],
  );

  return (
    <div
      data-node-detail
      style={{ display: expanded ? 'flex' : 'none', flexDirection: 'column', gap: 10 }}
    >
      {dependsOnInitiatives.length > 0 && (
        <div style={{ fontSize: 11, color: 'var(--dim)' }}>
          Depends on:{' '}
          {onDepJump
            ? dependsOnInitiatives.map((depId, idx) => (
                <React.Fragment key={depId}>
                  {idx > 0 && ', '}
                  <span
                    data-dep-jump={depId}
                    role="button"
                    tabIndex={0}
                    onClick={() => onDepJump(depId)}
                    onKeyDown={handleDepJumpKeyDown(depId)}
                    style={{ color: 'var(--c-dev, #4ca3f5)', textDecoration: 'underline', cursor: 'pointer' }}
                  >
                    {depId}
                  </span>
                </React.Fragment>
              ))
            : dependsOnInitiatives.join(', ')}
        </div>
      )}

      {blocked && (
        <div data-section="initiative-blocked" style={{ fontSize: 11, color: 'var(--amber, #d29922)' }}>
          Blocked by: {blockedBy.join(', ')}
        </div>
      )}

      {blockedClauses.length > 0 && (
        <div style={{ fontSize: 11, color: 'var(--amber, #d29922)' }}>
          {`Not contract-ready: ${blockedClauses.join(', ')}. Fix the project contract.`}
        </div>
      )}

      {unplanned && (
        <div data-section="initiative-blocked-until-planned" style={{ fontSize: 11, color: 'var(--amber, #d29922)' }}>
          Not yet planned — decompose it before starting development.
        </div>
      )}

      {wiLevels && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 6, borderTop: '1px solid var(--line)', paddingTop: 8 }}>
          <div style={{ fontSize: 10, fontWeight: 700, letterSpacing: '.08em', textTransform: 'uppercase', color: 'var(--faint)' }}>Work Items</div>
          {Array.from({ length: wiLevels.maxLevel + 1 }, (_, lvl) =>
            (wiLevels.byLevel.get(lvl) ?? []).map((w) => <WorkItemBadge key={w.id} wi={w} />),
          )}
        </div>
      )}

      {/* R4-13 run dig-in: active + prior (completed) cycles, joined on cycleId.
          `data-run-active` means NEWEST (idx === 0), UNCHANGED since R4-13 —
          `cycle-grouping.ts` sorts by cycle id and takes the head; it is not
          a liveness check, and S10.story.mjs binds its `<cycleId>` off
          `[data-run-active="true"][data-run-cycle-id]`, so this attribute's
          meaning must stay stable for a newest run regardless of status.
          forge-6gv.13.1: what was wrong was the LABEL, not the attribute —
          "active run" unconditionally on idx 0 misdescribed an 18-day-old
          FAILED cycle. The label now also checks `status` (this cycle's own
          status, reusing the existing merged/done/failed SSOT,
          lib/cycle-cost-cache.ts): idx 0 reads "active run" only when
          non-terminal, else "last run" (an older attempt still reads "prior
          run" either way). `data-run-live` is a NEW, separate attribute
          carrying that same liveness fact (newest AND non-terminal) for any
          caller that wants it without re-deriving from the label text. */}
      {runCycleIds.length > 0 && (() => {
        const newestIsActive = !COST_TERMINAL_CYCLE_STATUSES.has(status);
        return (
          <div data-section="initiative-runs" style={{ display: 'flex', flexDirection: 'column', gap: 4, borderTop: '1px solid var(--line)', paddingTop: 8 }}>
            <div style={{ fontSize: 10, fontWeight: 700, letterSpacing: '.08em', textTransform: 'uppercase', color: 'var(--faint)' }}>Runs</div>
            {runCycleIds.map((cycleId, idx) => {
              const isNewest = idx === 0;
              const isLive = isNewest && newestIsActive;
              const label = isNewest ? (newestIsActive ? 'active run' : 'last run') : 'prior run';
              return (
                <Link
                  key={cycleId}
                  data-run-link
                  data-run-cycle-id={cycleId}
                  data-run-active={isNewest ? 'true' : 'false'}
                  data-run-live={isLive ? 'true' : 'false'}
                  href={`/flows/forge-develop/run/${cycleId}`}
                  style={{ fontSize: 11, color: 'var(--c-dev, #4ca3f5)', textDecoration: 'underline' }}
                >
                  {label} · {cycleId} →
                </Link>
              );
            })}
          </div>
        );
      })()}

      {onOpenDemo && (
        <button
          data-link="demo-builder"
          onClick={onOpenDemo}
          style={{
            alignSelf: 'flex-start', fontSize: 11, color: 'var(--c-project, #1f6feb)',
            background: 'none', border: 'none', padding: 0, cursor: 'pointer', textDecoration: 'underline',
          }}
        >
          demo builder →
        </button>
      )}

      {/* R4-11-F2: Plan trigger — only on a WI-less pending initiative. */}
      {/* W8-A3: the gate renders the button OR the confirmation, never both.
          Review found "the control stays live beside its own confirmation and
          re-posts unconfirmed" FOUR times on four controls across three rounds;
          it is structural now rather than a rule each call site must remember. */}
      {unplanned && plan.status !== 'started' && (
        <RepointGate
          initiativeId={initiativeId}
          pending={plan.status === 'needs-confirm' && plan.currentFlowId
            ? { currentFlowId: plan.currentFlowId, targetFlowId: 'forge-architect' }
            : null}
          verb="Plan"
          onConfirm={(fromFlowId) => void onPlan?.(initiativeId, fromFlowId)}
          onCancel={() => onDismissRepoint?.('plan', initiativeId)}
          barStyle={{ marginTop: 4, alignSelf: 'flex-start' }}
        >
          <button
            data-action="plan-initiative"
            data-initiative-id={initiativeId}
            disabled={plan.status === 'planning' || !onPlan}
            onClick={() => void onPlan?.(initiativeId)}
            style={{
              marginTop: 4, alignSelf: 'flex-start',
              color: '#fff', background: plan.status === 'error' ? '#9e6a03' : '#1f6feb',
              border: '1px solid var(--line)', borderRadius: 6, padding: '6px 14px',
              fontSize: 12, fontWeight: 600, cursor: plan.status === 'planning' ? 'default' : 'pointer',
              opacity: plan.status === 'planning' ? 0.6 : 1,
            }}
          >
            {plan.status === 'planning' ? 'planning…' : plan.status === 'error' ? 'retry — plan' : 'Plan →'}
          </button>
        </RepointGate>
      )}
      {unplanned && plan.status === 'error' && plan.error && (
        <div style={{ fontSize: 11, color: 'var(--red, #f85149)' }}>{plan.error}</div>
      )}
      {/* W7-A3 (projects-16/32): the enqueue outcome, honest about the
          scheduler and linking the run the enqueue actually returned. */}
      {unplanned && plan.status === 'started' && (
        <EnqueueOutcomeLine kind="plan" runAction="open-plan-run" runId={initiativeId} flowId={plan.flowId ?? 'forge-architect'} />
      )}

      {/* S7: start-development trigger — only on a decomposed, not-yet-developing initiative. */}
      {/* Same gate for the develop control — see the plan control above. */}
      {canStartDevelopment && develop.status !== 'started' && (
        <RepointGate
          initiativeId={initiativeId}
          pending={develop.status === 'needs-confirm' && develop.currentFlowId
            ? { currentFlowId: develop.currentFlowId, targetFlowId: 'forge-develop' }
            : null}
          verb="Start development"
          onConfirm={(fromFlowId) => void onStart?.(initiativeId, fromFlowId)}
          onCancel={() => onDismissRepoint?.('develop', initiativeId)}
          barStyle={{ marginTop: 4, alignSelf: 'flex-start' }}
        >
          <button
            data-action="start-development"
            data-initiative-id={initiativeId}
            disabled={develop.status === 'starting' || !onStart}
            onClick={() => void onStart?.(initiativeId)}
            style={{
              marginTop: 4, alignSelf: 'flex-start',
              color: '#fff', background: develop.status === 'error' ? '#9e6a03' : '#238636',
              border: '1px solid var(--line)', borderRadius: 6, padding: '6px 14px',
              fontSize: 12, fontWeight: 600, cursor: develop.status === 'starting' ? 'default' : 'pointer',
              opacity: develop.status === 'starting' ? 0.6 : 1,
            }}
          >
            {develop.status === 'starting' ? 'starting…' : develop.status === 'error' ? 'retry — start development' : 'Start development →'}
          </button>
        </RepointGate>
      )}
      {develop.status === 'error' && develop.error && (
        <div style={{ fontSize: 11, color: 'var(--red, #f85149)' }}>{develop.error}</div>
      )}
      {/* forge-nk1y.12 (D-48): add a plan work item at the Kickoff gate — below Start development (D-46); forge-mfv5.1.36: its dependencies, from the roadmap's WIs. */}
      {status === 'awaiting-kickoff' && develop.status !== 'started' && (
        <KickoffAddWorkItem initiativeId={initiativeId} workItems={wiLevels ? [...wiLevels.byLevel.values()].flat() : []} onAdded={onWorkItemAdded} />
      )}
      {/* W7-A3 (projects-16/17/32): no more "the unifier will open a PR" —
          the develop flow does; and the claim + run link are real. */}
      {develop.status === 'started' && (
        <EnqueueOutcomeLine kind="develop" runAction="open-develop-run" runId={initiativeId} flowId={develop.flowId ?? 'forge-develop'} />
      )}

      {/* R4-11-T3: recovery affordances — gated on the recoverable set
          (in-flight / ready-for-review / failed). The recovery-detail region
          is rendered UNCONDITIONALLY (populated by Inspect) so the re-home
          cannot drop a click-gated affordance. */}
      {isRecoverableStatus(status) && (
        <div
          data-recovery-item
          data-recovery-initiative={initiativeId}
          data-recovery-status={status}
          data-recovery-attempt-count={attempt.attemptCount}
          style={{ display: 'flex', flexDirection: 'column', gap: 6, borderTop: '1px solid var(--line)', paddingTop: 8 }}
        >
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
            <div style={{ fontSize: 10, fontWeight: 700, letterSpacing: '.08em', textTransform: 'uppercase', color: 'var(--faint)' }}>
              Recovery
              {attempt.attemptCount > 1 && (
                <span
                  data-recovery-prior-attempts={attempt.attemptCount - 1}
                  title={`${attempt.attemptCount - 1} prior attempt(s): ${attempt.priorCycleIds.join(', ')}`}
                  style={{ marginLeft: 8, fontWeight: 500, textTransform: 'none', letterSpacing: 0, color: 'var(--faint)', fontSize: 10.5 }}
                >
                  ×{attempt.attemptCount}
                </span>
              )}
            </div>
            <span style={{ display: 'flex', gap: 6 }}>
              <button data-action="recovery-inspect" onClick={handleInspect} style={recoveryBtn('var(--line)')}>Inspect</button>
              <button data-action="recovery-requeue" disabled={recoveryBusy} onClick={() => void handleRequeue()} style={recoveryBtn('#1f6feb')}>Requeue</button>
              <button
                data-action="recovery-abandon"
                {...disabledAttrs(recoveryBusy ? 'a recovery action is already running' : null)}
                onClick={armAbandon}
                style={recoveryBtn('#a33')}
              >
                Abandon
              </button>
            </span>
          </div>

          {status === 'failed' && failNote && (
            <div data-initiative-fail-note style={{ fontSize: 11, color: 'var(--red, #a33)', fontFamily: 'var(--font-mono)', overflowWrap: 'anywhere' }}>
              Failed — {failNote}
            </div>
          )}
          {/* D-49: say which Requeue this is before the operator presses it. */}
          <div data-recovery-requeue-mode={pmRepairErrors?.length ? 'repair' : 'standard'} style={{ fontSize: 11, color: 'var(--dim)' }}>
            {pmRepairErrors?.length ? (
              <>
                Requeue repairs the work-item set: the project manager is fed these {pmRepairErrors.length} recorded validation error(s); the approved plan is kept.
                <ul style={{ margin: '4px 0 0', paddingLeft: 16, fontFamily: 'var(--font-mono)', fontSize: 10.5 }}>
                  {pmRepairErrors.map((e) => <li key={e} data-recovery-repair-error>{e}</li>)}
                </ul>
              </>
            ) : 'Requeue re-runs the cycle, resuming preserved work where the failure allows.'}
          </div>

          {pendingAbandon && (
            <div
              data-component="recovery-abandon-confirm"
              data-recovery-initiative={initiativeId}
              style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap', padding: '6px 8px', border: '1px solid #a33', borderRadius: 4 }}
            >
              <span style={{ fontSize: 11 }}>
                Abandon <strong>{initiativeId}</strong>? Its worktree and branch are deleted. This cannot be undone.
              </span>
              <button
                data-action="confirm-recovery-abandon"
                {...disabledAttrs(recoveryBusy ? 'Abandoning…' : null)}
                onClick={confirmAbandon}
                style={recoveryBtn('#a33')}
              >
                Abandon it
              </button>
              <button data-action="cancel-recovery-abandon" onClick={cancelAbandon} style={recoveryBtn('var(--line)')}>
                Cancel
              </button>
            </div>
          )}

          {discard !== null && (
            <div
              data-component="discard-branch-confirm"
              data-branch={discard.branch}
              data-unmerged-commits={discard.commits ?? 'unknown'}
              style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap', padding: '6px 8px', border: '1px solid #a33', borderRadius: 4 }}
            >
              <span style={{ fontSize: 11 }}>
                Requeue deletes <strong>{discard.branch}</strong> and {discard.commits === null ? 'commits it could not count' : `${discard.commits} commit(s)`} not on origin/main. This cannot be undone.
              </span>
              <button data-action="confirm-discard-branch" {...disabledAttrs(recoveryBusy ? 'Requeueing…' : null)} onClick={confirmDiscard} style={recoveryBtn('#a33')}>
                Discard and requeue
              </button>
              <button data-action="cancel-discard-branch" onClick={() => setDiscard(null)} style={recoveryBtn('var(--line)')}>
                Cancel
              </button>
            </div>
          )}

          <div data-section="recovery-detail" data-recovery-detail-initiative={initiativeId} style={{ fontSize: 11, color: 'var(--dim)' }}>
            {recoveryDetail ? (
              <>
                <div>branch: <code>{recoveryDetail.branch}</code> · worktree: {recoveryDetail.worktreeExists ? 'preserved' : 'gone'} · PR draft: {recoveryDetail.prDraftChars ?? 0} chars</div>
                {recoveryDetail.commits && recoveryDetail.commits.length > 0 && (
                  <pre data-recovery-commits style={{ background: 'var(--bg)', padding: 6, borderRadius: 4, marginTop: 4, overflowX: 'auto' }}>
                    {recoveryDetail.commits.join('\n')}
                  </pre>
                )}
              </>
            ) : (
              <span style={{ color: 'var(--faint)', fontStyle: 'italic' }}>Inspect to load branch / worktree / PR-draft detail.</span>
            )}
          </div>
          {recoveryNote && <p data-recovery-note style={{ fontSize: 11, color: 'var(--faint)', margin: 0 }}>{recoveryNote}</p>}
        </div>
      )}
    </div>
  );
}

function recoveryBtn(bg: string): React.CSSProperties {
  return { fontSize: 10, padding: '2px 8px', background: bg, color: '#fff', border: 'none', borderRadius: 4, cursor: 'pointer' };
}

function WorkItemBadge({ wi }: { wi: RoadmapWorkItem }) {
  return (
    <div
      data-work-item-id={wi.id}
      style={{
        display: 'flex', alignItems: 'center', gap: 8,
        fontSize: 12, color: 'var(--text)',
        background: 'var(--bg)', borderRadius: 'var(--radius-sm)',
        padding: '5px 9px', border: '1px solid var(--line)',
      }}
    >
      <span style={{ fontFamily: 'var(--font-mono, monospace)', fontSize: 10, color: 'var(--c-dev, #4ca3f5)', fontWeight: 700 }}>{wi.id}</span>
      <span style={{ flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{wi.title}</span>
    </div>
  );
}
