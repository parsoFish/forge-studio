'use client';

/**
 * RoadmapCanvas — a project's roadmap: one ordered list of initiative cards
 * (`roadmapOrder`), one page at a time (D-46), beside the detail drawer.
 *
 * A card never expands in place (`data-initiative-collapsed="true"` always).
 * Pressing it selects the initiative and opens the drawer, which hosts
 * `InitiativeDetail` inside `[data-drawer-initiative]`.
 */

import * as React from 'react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { flushSync } from 'react-dom';

import type {
  ProjectRoadmap,
  RoadmapInitiative,
  RecoveryInspect,
} from '@/lib/bridge-client';
import { fetchRecovery, recoveryRequeue, recoveryAbandon } from '@/lib/bridge-client';
import type { InitiativeGroup } from '@/lib/cycle-grouping';
import { queueStatusToColor, queueStatusLabel, developStateAttr, ROADMAP_TONE_COLOR } from '@/lib/roadmap-status-color';
import { STATUS_COLOR } from '@/lib/status-colors';
import { attemptInfoFor, type AttemptInfo } from '@/lib/recovery-attrs';
import { topoLevels } from '@/lib/dep-layout';
import { InitiativeDetail, type RecoveryActionKind, type RecoveryActionResult } from './InitiativeDetail';

// ---------------------------------------------------------------------------
// Per-initiative trigger state: the plan press and the start press of a card
// (InitiativeDetail imports these two types from this file by name).
// ---------------------------------------------------------------------------
// W7-A3 (projects-32): `flowId` carries the flow the enqueue targeted so the
// success line can link THAT run (`/flows/<flowId>/run/<initiativeId>`), not
// the flow index.
export type DevelopCardState = {
  /** W8-A3 (`flows-37`, review round 2 finding 2): `needs-confirm` is a REAL
   *  outcome of a card's single-initiative dispatch — the initiative is queued
   *  under another flow. Collapsing it into `error` left the card offering
   *  "retry", which re-posted the identical unconfirmed request forever. */
  status: 'idle' | 'starting' | 'started' | 'needs-confirm' | 'error';
  error: string | null;
  flowId?: string;
  /** Present on `needs-confirm` — the flow it is queued under today. */
  currentFlowId?: string;
};
const IDLE_DEVELOP: DevelopCardState = { status: 'idle', error: null };

export type PlanCardState = {
  /** W8-A3 (`flows-37`, review round 2 finding 1): see DevelopCardState. */
  status: 'idle' | 'planning' | 'started' | 'needs-confirm' | 'error';
  error: string | null;
  flowId?: string;
  /** Present on `needs-confirm` — the flow it is queued under today. */
  currentFlowId?: string;
};
const IDLE_PLAN: PlanCardState = { status: 'idle', error: null };

const DEFAULT_ATTEMPT: AttemptInfo = { attemptCount: 1, priorCycleIds: [] };

/** planStateAttr — mirrored from RV-1, plus W8-A3's fifth status (see below). */
export function planStateAttr(phase: 'planned' | 'claimed' | 'pending', plan: PlanCardState): 'planned' | 'planning' | 'error' | 'needs-confirm' | 'unplanned' {
  if (phase === 'planned') return 'planned'; // `forge-8vfn.7.6.21`: WORK ITEMS EXIST — never "no longer pending"
  // W8-A3 review round 3, S3-7: `needs-confirm` used to fall through to
  // 'unplanned', so a card whose plan was REFUSED was byte-identical in the DOM
  // to one nobody had touched — while the sibling `data-develop-state` passed the
  // same status through raw. Two card attributes disagreeing about whether a
  // status exists is the drift extracting the mappers was meant to prevent.
  if (plan.status === 'needs-confirm') return 'needs-confirm';
  if (plan.status === 'error') return 'error';
  if (plan.status === 'planning' || plan.status === 'started') return 'planning';
  if (phase === 'claimed') return 'planning'; // `7.6.21`: the scheduler has it, the PM has not written a plan yet
  return 'unplanned';
}

export type RoadmapCanvasProps = {
  roadmap: ProjectRoadmap;
  /** run-link join source (lib/cycle-grouping): activeCycleId + priorCycleIds. */
  cycleGroups: InitiativeGroup[];
  developByInitiative?: Record<string, DevelopCardState>;
  planByInitiative?: Record<string, PlanCardState>;
  onStart?: (initiativeId: string, confirmRepointFrom?: string) => void | Promise<void>;
  onPlan?: (initiativeId: string, confirmRepointFrom?: string) => void | Promise<void>;
  /** W8-A3 (`flows-37`): dismiss a pending repoint confirmation on a card. */
  onDismissRepoint?: (kind: 'plan' | 'develop', initiativeId: string) => void;
  /** called after a successful requeue/abandon (or a Kickoff-gate work-item add) to refetch roadmap + cycle groups. */
  onRecoveryDone?: () => void | Promise<void>;
  /** W6-B10: routes honestly — resumes the project's in-flight demo session
   *  or opens the kickoff screen, keyed off this initiative for context. */
  onOpenDemo?: (initiativeId: string) => void | Promise<void>;
  /** Testability / future deep-link: open the drawer already selected. */
  initialSelectedId?: string;
};

/** Open work first, in the order it can move; finished work last. */
function groupOf(i: RoadmapInitiative): number {
  if (i.status === 'in-flight' || i.status === 'ready-for-review') return 0;
  if (i.status === 'failed') return 1;
  if (i.status === 'done' || i.status === 'merged') return 5;
  if (i.workItems === undefined) return 4; // unplanned
  return i.ready ? 2 : 3;
}

/** The list order: group, then newest completion first, then prerequisites before dependents. */
export function roadmapOrder(initiatives: readonly RoadmapInitiative[]): RoadmapInitiative[] {
  const { levelById } = topoLevels(initiatives, (i) => i.initiativeId, (i) => i.dependsOnInitiatives);
  return [...initiatives].sort((a, b) =>
    groupOf(a) - groupOf(b)
    || (b.completedAt ?? '').localeCompare(a.completedAt ?? '')
    || levelById.get(a.initiativeId)! - levelById.get(b.initiativeId)!);
}

/** Cards per page; "show more" reveals the next. Open work sorts first, so page 1 is what can move. */
export const ROADMAP_PAGE_SIZE = 20;

/** How many pages it takes to show this initiative (1 when it is not in the list). */
function pagesToShow(ordered: readonly RoadmapInitiative[], id: string | undefined): number {
  return Math.max(1, Math.ceil((ordered.findIndex((i) => i.initiativeId === id) + 1) / ROADMAP_PAGE_SIZE));
}

export function RoadmapCanvas({
  roadmap,
  cycleGroups,
  developByInitiative,
  planByInitiative,
  onStart,
  onPlan,
  onDismissRepoint,
  onRecoveryDone,
  onOpenDemo,
  initialSelectedId,
}: RoadmapCanvasProps) {
  const initiatives = roadmap.initiatives;
  const ordered = useMemo(() => roadmapOrder(initiatives), [initiatives]);
  const [selectedId, setSelectedId] = useState<string | null>(initialSelectedId ?? null);
  const [shownPages, setShownPages] = useState(() => pagesToShow(ordered, initialSelectedId));
  const shown = ordered.slice(0, ROADMAP_PAGE_SIZE * shownPages);
  const listRef = useRef<HTMLOListElement | null>(null);

  // A "Depends on" chip in the drawer may name a card that is off screen, or on
  // a page not shown yet: render that page before scrolling to the card.
  const selectAndShow = useCallback((id: string) => {
    flushSync(() => {
      setSelectedId(id);
      setShownPages((n) => Math.max(n, pagesToShow(ordered, id)));
    });
    listRef.current?.querySelector(`[data-initiative-id="${CSS.escape(id)}"]`)?.scrollIntoView({ block: 'nearest' });
  }, [ordered]);

  return (
    <div
      data-roadmap-canvas
      data-initiative-count={initiatives.length}
      style={{ display: 'flex', alignItems: 'flex-start', gap: 12 }}
    >
      <div style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', gap: 'var(--space-3)' }}>
        <ol ref={listRef} style={{ margin: 0, padding: 0, listStyle: 'none', display: 'flex', flexDirection: 'column', gap: 6 }}>
          {shown.map((init) => (
            <li key={init.initiativeId}>
              <RoadmapCard
                initiative={init}
                plan={planByInitiative?.[init.initiativeId] ?? IDLE_PLAN}
                develop={developByInitiative?.[init.initiativeId] ?? IDLE_DEVELOP}
                selected={init.initiativeId === selectedId}
                onSelect={setSelectedId}
              />
            </li>
          ))}
        </ol>
        {shown.length < ordered.length && (
          <button
            type="button"
            className="btn btn-sm"
            data-action="roadmap-show-more"
            onClick={() => setShownPages((n) => n + 1)}
            style={{ alignSelf: 'flex-start' }}
          >
            Show more ({ordered.length - shown.length} more)
          </button>
        )}
      </div>

      <RoadmapDrawer
        selectedId={selectedId}
        initiative={initiatives.find((i) => i.initiativeId === selectedId) ?? null}
        group={cycleGroups.find((g) => g.initiativeId === selectedId)}
        develop={selectedId ? developByInitiative?.[selectedId] ?? IDLE_DEVELOP : IDLE_DEVELOP}
        plan={selectedId ? planByInitiative?.[selectedId] ?? IDLE_PLAN : IDLE_PLAN}
        attempt={selectedId ? attemptInfoFor(selectedId, cycleGroups) : DEFAULT_ATTEMPT}
        onClose={() => setSelectedId(null)}
        onStart={onStart}
        onPlan={onPlan}
        onDismissRepoint={onDismissRepoint}
        onRecoveryDone={onRecoveryDone}
        onOpenDemo={onOpenDemo}
        onDepJump={selectAndShow}
      />
    </div>
  );
}

// ---------------------------------------------------------------------------
// RoadmapCard — one row of the list.
// ---------------------------------------------------------------------------
function RoadmapCard({
  initiative,
  plan,
  develop,
  selected,
  onSelect,
}: {
  initiative: RoadmapInitiative;
  plan: PlanCardState;
  develop: DevelopCardState;
  selected: boolean;
  onSelect: (id: string) => void;
}) {
  const { initiativeId, title, status, dependsOnInitiatives, workItems, ready, blockedBy, blockedClauses, completedAt, flowId, fixRound, fixRoundRunning, developRunning, runBase } = initiative;
  const colour = ROADMAP_TONE_COLOR[queueStatusToColor(status)];
  const planPhase = workItems !== undefined ? 'planned' : status === 'in-flight' ? 'claimed' : 'pending';

  const depsCount = dependsOnInitiatives.length;
  const wiTotal = workItems?.length ?? 0;
  const wiDone = workItems?.filter((w) => w.status === 'complete').length ?? 0;
  const wiFailed = workItems?.filter((w) => w.status === 'failed').length ?? 0;
  const wiAllComplete = wiTotal > 0 && wiDone === wiTotal && wiFailed === 0;

  return (
    <button
      type="button"
      data-roadmap-node
      data-initiative-id={initiativeId} data-action={`open-initiative-${initiativeId}`}
      data-initiative-status={status}
      data-develop-state={developStateAttr(develop.status, developRunning === true)}
      data-plan-state={planStateAttr(planPhase, plan)}
      data-initiative-ready={String(ready)}
      data-blocked-by={blockedBy.join(',')} data-blocked-clauses={(blockedClauses ?? []).join(',')}
      data-initiative-collapsed="true"
      {...(completedAt !== undefined ? { 'data-completed-at': completedAt } : {})} {...(flowId !== undefined ? { 'data-initiative-flow-id': flowId } : {})} {...(fixRound !== undefined ? { 'data-fix-round': String(fixRound), 'data-fix-round-state': fixRoundRunning === true ? 'running' : 'parked' } : {})} {...(runBase !== undefined ? { 'data-run-base': runBase } : {})}
      onClick={() => onSelect(initiativeId)}
      style={{
        width: '100%',
        background: 'var(--panel)', border: '1px solid var(--line)', borderLeft: `3px solid ${colour}`,
        borderRadius: 'var(--radius-sm)', padding: '8px 10px 7px', textAlign: 'left', cursor: 'pointer',
        display: 'flex', flexDirection: 'column', gap: 6, color: 'var(--text)',
        boxSizing: 'border-box', outline: selected ? '1px solid var(--violet)' : undefined,
        scrollMarginTop: 'calc(var(--nav-height) + var(--space-2))', // a jump stops below the sticky nav
      }}
    >
      <div
        style={{ fontFamily: 'var(--font-display)', fontSize: 12, fontWeight: 600, lineHeight: 1.25, color: 'var(--text)' }}
      >
        {title}
      </div>

      <div data-micro-badges style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 9.5, color: 'var(--faint)', fontFamily: 'var(--font-mono)', flexWrap: 'wrap' }}>
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4, color: colour, fontWeight: 700, letterSpacing: '.04em', textTransform: 'uppercase' }}>
          <span style={{ width: 6, height: 6, borderRadius: '50%', background: colour, flexShrink: 0 }} />
          {queueStatusLabel(status, fixRound, fixRoundRunning === true ? { done: wiDone, total: wiTotal } : undefined)}
        </span>
        {/* W7-B6 (projects-33): STATUS colour; ✓ only for a successful terminal state (a FAILED card once read green). */}
        {completedAt !== undefined && (
          <span
            data-badge="completed-at"
            data-badge-status={status}
            title={`real cycle-end ${completedAt}`}
            style={{ color: status === 'failed' ? STATUS_COLOR.failed : colour }}
          >
            {status === 'failed' ? '✕' : '✓'} {completedAt.slice(11, 16)} · {completedAt.slice(0, 10)}
          </span>
        )}
        <span data-micro-badge="deps-count" data-badge-value={depsCount} style={microBadgeStyle}>
          {depsCount} dep{depsCount === 1 ? '' : 's'}
        </span>
        {blockedBy.length > 0 && ( /* forge-nk1y.38: the build's unmet dependency, named — a Start would only queue behind it. */
          <span data-micro-badge="blocked-by" data-badge-value={blockedBy.join(',')} title={`blocked by ${blockedBy.join(', ')}`} style={{ ...microBadgeStyle, color: 'var(--amber)' }}>
            blocked by {blockedBy[0]!.replace(/^INIT-\d{4}-\d{2}-\d{2}-/, '')}{blockedBy.length > 1 ? ` +${blockedBy.length - 1}` : ''}</span>)}{(blockedClauses ?? []).length > 0 && <span data-micro-badge="blocked-clauses" style={{ ...microBadgeStyle, color: 'var(--amber)' }}>not contract-ready</span>}
        <span
          data-micro-badge="wi-progress"
          data-badge-value={`${wiDone}/${wiTotal}`}
          data-badge-failed={wiFailed}
          style={wiProgressBadgeStyle(wiTotal, wiAllComplete)}
        >
          {wiDone}/{wiTotal} WI
          {wiFailed > 0 && (
            <span data-badge-failed-marker title={`${wiFailed} failed work item${wiFailed === 1 ? '' : 's'}`} style={{ marginLeft: 3, color: STATUS_COLOR.failed, fontWeight: 700 }}>
              ⚠{wiFailed}
            </span>
          )}
        </span>
      </div>
    </button>
  );
}

const microBadgeStyle: React.CSSProperties = {
  fontSize: 9.5, fontWeight: 600, color: 'var(--dim)', background: 'var(--bg)',
  border: '1px solid var(--line)', borderRadius: 4, padding: '1px 5px', whiteSpace: 'nowrap',
};

function wiProgressBadgeStyle(wiTotal: number, wiAllComplete: boolean): React.CSSProperties {
  if (wiTotal === 0) return { ...microBadgeStyle, color: 'var(--faint)', fontStyle: 'italic', opacity: 0.7 };
  if (wiAllComplete) return { ...microBadgeStyle, color: STATUS_COLOR.complete, borderColor: `${STATUS_COLOR.complete}55` };
  return microBadgeStyle;
}

const closeBtnStyle: React.CSSProperties = {
  fontSize: 11, fontWeight: 600, color: 'var(--text)', background: 'var(--panel)',
  border: '1px solid var(--line)', borderRadius: 6, padding: '4px 10px', cursor: 'pointer', whiteSpace: 'nowrap',
};

// ---------------------------------------------------------------------------
// RoadmapDrawer — the selected initiative's detail, hosting InitiativeDetail.
// Owns the recovery-inspect/requeue/abandon state, reset on every selection
// change. Sticky, so it stays in view beside a list longer than the window.
// ---------------------------------------------------------------------------
function RoadmapDrawer({
  selectedId,
  initiative,
  group,
  develop,
  plan,
  attempt,
  onClose,
  onStart,
  onPlan,
  onDismissRepoint,
  onRecoveryDone,
  onOpenDemo,
  onDepJump,
}: {
  selectedId: string | null;
  initiative: RoadmapInitiative | null;
  group?: InitiativeGroup;
  develop: DevelopCardState;
  plan: PlanCardState;
  attempt: AttemptInfo;
  onClose: () => void;
  onStart?: (initiativeId: string, confirmRepointFrom?: string) => void | Promise<void>;
  onPlan?: (initiativeId: string, confirmRepointFrom?: string) => void | Promise<void>;
  /** W8-A3 (`flows-37`): dismiss a pending repoint confirmation on a card. */
  onDismissRepoint?: (kind: 'plan' | 'develop', initiativeId: string) => void;
  onRecoveryDone?: () => void | Promise<void>;
  onOpenDemo?: (initiativeId: string) => void | Promise<void>;
  onDepJump: (id: string) => void;
}) {
  const [recoveryDetail, setRecoveryDetail] = useState<RecoveryInspect | null>(null);
  const [recoveryBusy, setRecoveryBusy] = useState(false);
  const [recoveryNote, setRecoveryNote] = useState('');

  // A fresh selection must never show the PREVIOUS initiative's stale
  // inspect/requeue result.
  useEffect(() => {
    setRecoveryDetail(null);
    setRecoveryBusy(false);
    setRecoveryNote('');
  }, [selectedId]);

  const inspectRecovery = useCallback(async (): Promise<void> => {
    if (!selectedId) return;
    setRecoveryDetail(await fetchRecovery(selectedId));
  }, [selectedId]);

  const doRecoveryAction = useCallback(
    async (kind: RecoveryActionKind): Promise<RecoveryActionResult | undefined> => {
      if (!selectedId) return undefined;
      setRecoveryBusy(true);
      setRecoveryNote('');
      const res = kind === 'abandon' ? await recoveryAbandon(selectedId) : await recoveryRequeue(selectedId, { resetRetries: true, ...(kind === 'requeue-discard' ? { discardBranch: true } : {}) });
      setRecoveryBusy(false);
      setRecoveryNote(res.ok ? `${kind} ok` : `${kind} failed: ${res.error ?? 'unknown'}`);
      if (res.ok) { setRecoveryDetail(null); await onRecoveryDone?.(); }
      return res; // forge-mfv5.1.54: the drawer reads a branch-discard refusal off it
    },
    [selectedId, onRecoveryDone],
  );

  const open = initiative !== null;

  let body: React.ReactNode = null;
  if (initiative) {
    const { initiativeId, title, status, dependsOnInitiatives, workItems, ready, blockedBy, canStartDevelopment: serverCanStart } = initiative;
    const planned = workItems !== undefined;
    const unplanned = status === 'pending' && !planned;
      const canStartDevelopment = (serverCanStart ?? false) && ready && planned; // 7.6.132
    const blocked = status === 'pending' && !ready;
    const wiLevels = workItems && workItems.length > 0 ? topoLevels(workItems, (w) => w.id, (w) => w.dependsOn) : null;
    const runCycleIds = group ? [group.activeCycleId, ...group.priorCycleIds] : [];

    body = (
      <>
        <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 10 }}>
          <div style={{ minWidth: 0 }}>
            <div style={{ fontFamily: 'var(--font-display)', fontSize: 15, fontWeight: 700, lineHeight: 1.3, color: 'var(--text)' }}>{title}</div>
            <div style={{ fontFamily: 'var(--font-mono)', fontSize: 10.5, color: 'var(--faint)', marginTop: 4, wordBreak: 'break-all' }}>{initiativeId}</div>
          </div>
          <button type="button" data-action="drawer-close" onClick={onClose} style={closeBtnStyle}>
            close ×
          </button>
        </div>
        <InitiativeDetail
          expanded
          initiativeId={initiativeId}
          status={status}
          dependsOnInitiatives={dependsOnInitiatives}
          blocked={blocked}
          blockedBy={blockedBy} blockedClauses={initiative.blockedClauses}
          unplanned={unplanned}
          wiLevels={wiLevels}
          runCycleIds={runCycleIds}
          onOpenDemo={onOpenDemo ? () => void onOpenDemo(initiativeId) : undefined}
          plan={plan}
          onPlan={onPlan}
          onDismissRepoint={onDismissRepoint}
          canStartDevelopment={canStartDevelopment}
          develop={develop}
          onStart={onStart}
          attempt={attempt}
          recoveryDetail={recoveryDetail}
          recoveryBusy={recoveryBusy}
          recoveryNote={recoveryNote}
          onInspectRecovery={inspectRecovery}
          onRecoveryAction={doRecoveryAction}
          onDepJump={onDepJump} onWorkItemAdded={onRecoveryDone} pmRepairErrors={initiative.pmRepairErrors} failNote={initiative.failNote}
        />
      </>
    );
  }

  return (
    <aside
      data-roadmap-drawer
      data-drawer-open={String(open)}
      aria-label="Initiative detail"
      style={open ? {
        width: 420, flexShrink: 0, borderLeft: '1px solid var(--line)', background: 'var(--panel)',
        position: 'sticky', top: 'var(--nav-height)', maxHeight: 'calc(100vh - var(--nav-height))', overflowY: 'auto',
      } : undefined}
    >
      {initiative && (
        <div
          data-drawer-initiative={initiative.initiativeId}
          style={{ padding: '14px 16px 20px', display: 'flex', flexDirection: 'column', gap: 10 }}
        >
          {body}
        </div>
      )}
    </aside>
  );
}
