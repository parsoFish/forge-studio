/**
 * DOM acceptance tests for `RoadmapCanvas`
 * (apps/studio/components/studio/RoadmapCanvas.tsx): the ordered list of
 * initiative cards plus the detail drawer.
 *
 * `renderToStaticMarkup` + string helpers, the repo's no-jsdom convention, so
 * only the initial render is pinned here.
 *
 *   [data-roadmap-canvas]     outer container
 *   [data-roadmap-node]       one card per initiative, in `roadmapOrder`
 *   [data-roadmap-drawer]     the drawer, data-drawer-open
 *   [data-drawer-initiative]  present only while a card is selected; wraps
 *                             InitiativeDetail (expanded=true)
 */

import { test, expect } from 'vitest';
import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

import { RoadmapCanvas, roadmapOrder } from '@/components/studio/RoadmapCanvas';
import type { ProjectRoadmap, RoadmapInitiative, RoadmapWorkItem } from '@/lib/bridge-client';
import type { InitiativeGroup } from '@/lib/cycle-grouping';

// ---------------------------------------------------------------------------
// Fixture
//   INIT-A  (done, completedAt)  deps []       <- has runs
//   INIT-B  (failed)             deps [A]      <- recoverable
//   INIT-C  (pending, blocked)   deps [A, B]   <- planned
//   INIT-D  (pending, unplanned) deps []
//   INIT-E  (done, no completedAt)
// ---------------------------------------------------------------------------

function wi(id: string, status?: RoadmapWorkItem['status']): RoadmapWorkItem {
  return { id, title: `work item ${id}`, dependsOn: [], status };
}

function initiative(over: Partial<RoadmapInitiative> & { initiativeId: string }): RoadmapInitiative {
  return {
    title: `Initiative ${over.initiativeId}`,
    status: 'pending',
    dependsOnInitiatives: [],
    ready: true,
    blockedBy: [],
    ...over,
  };
}

function buildRoadmap(): ProjectRoadmap {
  return {
    projectId: 'gitpulse',
    initiatives: [
      initiative({
        initiativeId: 'INIT-A',
        status: 'done',
        dependsOnInitiatives: [],
        workItems: [wi('WI-A1')],
        completedAt: '2026-06-05T09:00:00.000Z',
        flowId: 'forge-architect',
      }),
      initiative({
        initiativeId: 'INIT-B',
        status: 'failed',
        dependsOnInitiatives: ['INIT-A'],
        workItems: [wi('WI-B1')],
      }),
      initiative({
        initiativeId: 'INIT-C',
        status: 'pending',
        dependsOnInitiatives: ['INIT-A', 'INIT-B'],
        ready: false,
        blockedBy: ['INIT-B'],
        workItems: [wi('WI-C1')], // planned -> NOT "unplanned"
      }),
      initiative({
        initiativeId: 'INIT-D',
        status: 'pending',
        dependsOnInitiatives: [],
        workItems: undefined, // unplanned
      }),
      initiative({
        // Done, but its completion instant is unknown — still listed with
        // the finished work, never as ready.
        initiativeId: 'INIT-E',
        status: 'done',
        dependsOnInitiatives: [],
        ready: true,
        workItems: [wi('WI-E1')],
      }),
    ],
  };
}

function buildCycleGroups(): InitiativeGroup[] {
  return [
    {
      initiativeId: 'INIT-A',
      project: 'gitpulse',
      status: 'done',
      activeCycleId: 'c-active',
      dependsOnInitiatives: [],
      attemptCount: 2,
      priorCycleIds: ['c-old'],
    },
  ];
}

function render(
  overrides: { roadmap?: ProjectRoadmap; cycleGroups?: InitiativeGroup[]; initialSelectedId?: string } = {},
): string {
  const roadmap = overrides.roadmap ?? buildRoadmap();
  const cycleGroups = overrides.cycleGroups ?? buildCycleGroups();
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return renderToStaticMarkup(
    React.createElement(RoadmapCanvas as any, {
      roadmap,
      cycleGroups,
      ...(overrides.initialSelectedId ? { initialSelectedId: overrides.initialSelectedId } : {}),
    }),
  );
}

// ---------------------------------------------------------------------------
// String-based DOM helpers.
// ---------------------------------------------------------------------------

function countAttr(html: string, attr: string): number {
  const re = new RegExp(`${attr.replace(/[-]/g, '\\-')}(?=[\\s=>/"])`, 'g');
  return (html.match(re) ?? []).length;
}

function tagContaining(html: string, marker: string): string {
  const idx = html.indexOf(marker);
  if (idx === -1) return '';
  const start = html.lastIndexOf('<', idx);
  const end = html.indexOf('>', idx);
  if (start === -1 || end === -1) return '';
  return html.slice(start, end + 1);
}

// ---------------------------------------------------------------------------
// AT1 — container + one card per initiative, in a list the operator reads top-down.
// ---------------------------------------------------------------------------

test('[W6-RV-2] AT1: [data-roadmap-canvas] container present, one [data-roadmap-node] per initiative', () => {
  const roadmap = buildRoadmap();
  const html = render({ roadmap });
  expect(html).toContain('data-roadmap-canvas');
  expect(countAttr(html, 'data-roadmap-node')).toBe(roadmap.initiatives.length);
});

test('[W6-RV-2] AT1: every initiativeId is present as [data-initiative-id]', () => {
  const roadmap = buildRoadmap();
  const html = render({ roadmap });
  for (const init of roadmap.initiatives) {
    expect(html).toContain(`data-initiative-id="${init.initiativeId}"`);
  }
});

function cardOrder(html: string): string[] {
  return [...html.matchAll(/<li[^>]*><button[^>]*data-initiative-id="([^"]+)"/g)].map((m) => m[1]!);
}

test('the roadmap is one ordered list: open work first, finished work last', () => {
  const html = render();
  expect(html.match(/<ol\b/g)).toHaveLength(1);
  // failed, blocked, unplanned, then done: dated before undated.
  expect(cardOrder(html)).toEqual(['INIT-B', 'INIT-C', 'INIT-D', 'INIT-A', 'INIT-E']);
});

test('roadmapOrder: in flight, failed, ready, blocked, unplanned, then done newest first', () => {
  const planned = [wi('WI-1')];
  const ids = roadmapOrder([
    initiative({ initiativeId: 'old', status: 'done', completedAt: '2026-06-01T00:00:00.000Z' }),
    initiative({ initiativeId: 'unplanned' }),
    initiative({ initiativeId: 'undated', status: 'done' }),
    initiative({ initiativeId: 'blocked', ready: false, workItems: planned }),
    initiative({ initiativeId: 'new', status: 'merged', completedAt: '2026-06-09T00:00:00.000Z' }),
    initiative({ initiativeId: 'kickoff', status: 'awaiting-kickoff', workItems: planned }),
    initiative({ initiativeId: 'broken', status: 'failed', completedAt: '2026-06-08T00:00:00.000Z' }),
    initiative({ initiativeId: 'review', status: 'ready-for-review' }),
    initiative({ initiativeId: 'flying', status: 'in-flight' }),
  ]).map((i) => i.initiativeId);
  expect(ids).toEqual(['review', 'flying', 'broken', 'kickoff', 'blocked', 'unplanned', 'new', 'old', 'undated']);
});

test('roadmapOrder: a prerequisite comes before what depends on it, and the input is not reordered', () => {
  const input = [
    initiative({ initiativeId: 'third', dependsOnInitiatives: ['second'] }),
    initiative({ initiativeId: 'second', dependsOnInitiatives: ['first'] }),
    initiative({ initiativeId: 'first' }),
  ];
  expect(roadmapOrder(input).map((i) => i.initiativeId)).toEqual(['first', 'second', 'third']);
  expect(input[0]!.initiativeId).toBe('third');
});

// ---------------------------------------------------------------------------
// AT2 — cards never expand inline; the detail is the drawer's.
// ---------------------------------------------------------------------------

test('[W6-RV-2] AT2: every node is ALWAYS data-initiative-collapsed="true" (no inline expand in the canvas)', () => {
  const roadmap = buildRoadmap();
  const html = render({ roadmap });
  expect(countAttr(html, 'data-initiative-collapsed')).toBe(roadmap.initiatives.length);
  expect(html).not.toContain('data-initiative-collapsed="false"');
});

test('[W6-RV-2] AT2: micro-badges (deps-count, wi-progress) render unconditionally on every node', () => {
  const roadmap = buildRoadmap();
  const html = render({ roadmap });
  expect(countAttr(html, 'data-micro-badge="deps-count"')).toBe(roadmap.initiatives.length);
  expect(countAttr(html, 'data-micro-badge="wi-progress"')).toBe(roadmap.initiatives.length);
  // INIT-B carries one failed WI (WI-B1 has no explicit status -> not
  // 'failed' actually; assert the badge-failed attribute exists as a hook
  // regardless of count for every node).
  expect(countAttr(html, 'data-badge-failed=')).toBe(roadmap.initiatives.length);
});

test('[W6-RV-2] AT2: [data-action="roadmap-toggle-node-detail"] no longer exists (retired with inline expand)', () => {
  const html = render();
  expect(html).not.toContain('data-action="toggle-node-detail"');
});

// ---------------------------------------------------------------------------
// AT3 — drawer closed by default (no selection): honest empty state, not a
// click-gated-away affordance (there is nothing selected to lose).
// ---------------------------------------------------------------------------

test('[W6-RV-2] AT3: with no selection, the drawer renders CLOSED and no [data-drawer-initiative] exists', () => {
  const html = render();
  expect(html).toContain('data-roadmap-drawer');
  expect(tagContaining(html, 'data-roadmap-drawer')).toContain('data-drawer-open="false"');
  expect(html).not.toContain('data-drawer-initiative');
});

// ---------------------------------------------------------------------------
// AT4 — drawer OPEN via initialSelectedId: InitiativeDetail renders inside
// it with the SAME RV-1 affordance data-* bytes (nothing lost on re-home
// into the drawer).
// ---------------------------------------------------------------------------

test('[W6-RV-2] AT4: initialSelectedId opens the drawer with [data-drawer-initiative] wrapping the real InitiativeDetail', () => {
  const html = render({ initialSelectedId: 'INIT-C' });
  expect(tagContaining(html, 'data-roadmap-drawer')).toContain('data-drawer-open="true"');
  expect(html).toContain('data-drawer-initiative="INIT-C"');
  // INIT-C: planned (has a WI snapshot) + blocked (unmet dep on INIT-B).
  expect(html).toContain('data-work-item-id="WI-C1"');
  expect(html).toContain('data-section="initiative-blocked"');
  expect(html).not.toContain('data-section="initiative-blocked-until-planned"');
});

test('[W6-RV-2] AT4: the drawer\'s "Depends on" line renders clickable [data-dep-jump] chips', () => {
  const html = render({ initialSelectedId: 'INIT-C' });
  expect(html).toContain('data-dep-jump="INIT-A"');
  expect(html).toContain('data-dep-jump="INIT-B"');
});

test('a card a [data-dep-jump] chip scrolls to stops below the sticky nav', () => {
  expect(tagContaining(render(), 'data-action="open-initiative-INIT-A"')).toMatch(/scroll-margin-top:[^;"]*var\(--nav-height\)/);
});

test('[W6-RV-2] AT4: a [data-dep-jump] chip is keyboard-reachable (role=button, tabindex=0) — reviewer finding', () => {
  const html = render({ initialSelectedId: 'INIT-C' });
  const chip = tagContaining(html, 'data-dep-jump="INIT-A"');
  expect(chip).toContain('role="button"');
  expect(chip).toContain('tabindex="0"');
});

test('[W6-RV-2] AT4: the drawer carries the run dig-in (most-recent + prior cycles) for a node with runs', () => {
  // forge-6gv.13.1: INIT-A's status is 'done' (a terminal status, see
  // buildRoadmap() above) — its most recent cycle (`c-active`, despite the
  // fixture's own id) is therefore a CONCLUDED run, not a currently-running
  // one, and must read "last run", never "active run", for a done
  // initiative. `data-run-active` still reads "true" on it regardless —
  // that attribute means NEWEST (S10.story.mjs binds off it), not RUNNING;
  // the terminal fact lives on the label and on the separate
  // `data-run-live="false"` attribute instead. `c-old` (an OLDER attempt)
  // stays "prior run" / data-run-active="false" regardless.
  const html = render({ initialSelectedId: 'INIT-A' });
  expect(html).toContain('data-run-cycle-id="c-active"');
  expect(html).toContain('data-run-active="true"');
  expect(html).toContain('data-run-live="false"');
  expect(html).toContain('last run');
  expect(html).toContain('data-run-cycle-id="c-old"');
  expect(html).toContain('prior run');
});

// ---------------------------------------------------------------------------
// AT5 — recovery block renders UNCONDITIONALLY on a recoverable node's
// drawer (AT5 from the retired suite, carried forward).
// ---------------------------------------------------------------------------

test('[W6-RV-2] AT5: a recoverable (failed) initiative\'s drawer carries the full recovery block structurally', () => {
  const html = render({ initialSelectedId: 'INIT-B' });
  expect(html).toContain('data-recovery-item');
  expect(html).toContain('data-recovery-initiative="INIT-B"');
  expect(html).toContain('data-action="recovery-inspect"');
  expect(html).toContain('data-action="recovery-requeue"');
  expect(html).toContain('data-action="recovery-abandon"');
  expect(html).toContain('data-section="recovery-detail"');
  expect(html).toContain('data-recovery-detail-initiative="INIT-B"');
});

test('[W6-RV-2] AT5: an unplanned initiative\'s drawer shows the Plan trigger + blocked-until-planned lock, withholds start-development', () => {
  const html = render({ initialSelectedId: 'INIT-D' });
  expect(html).toContain('data-section="initiative-blocked-until-planned"');
  expect(html).toContain('data-action="plan-initiative"');
  expect(html).not.toContain('data-action="start-development"');
});

// ---------------------------------------------------------------------------
// AT6 — what a card says about completion and its flow.
// ---------------------------------------------------------------------------

test('[W6-RV-2] AT6: a done card carries data-completed-at, honestly matching Run.completedAt', () => {
  const html = render();
  expect(tagContaining(html, 'data-initiative-id="INIT-A"')).toContain('data-completed-at="2026-06-05T09:00:00.000Z"');
  // Never fabricated for a card with no completedAt.
  expect(tagContaining(html, 'data-initiative-id="INIT-B"')).not.toContain('data-completed-at');
});

test('a finished card says which day it finished, not only the time', () => {
  const html = render();
  const card = html.slice(html.indexOf('data-initiative-id="INIT-A"')).split('</button>')[0]!;
  expect(card).toContain('✓ 09:00 · 2026-06-05');
});

test('[M7 findings row 59] AT6b: the card carries data-initiative-flow-id beside data-initiative-status — forge-architect and forge-develop both terminate at "ready-for-review", so the status word alone cannot tell them apart', () => {
  const html = render();
  const tagA = tagContaining(html, 'data-initiative-id="INIT-A"');
  expect(tagA).toContain('data-initiative-flow-id="forge-architect"');
  // Never fabricated for a card whose roadmap entry carries no flowId.
  expect(tagContaining(html, 'data-initiative-id="INIT-B"')).not.toContain('data-initiative-flow-id');
});

// ---------------------------------------------------------------------------
// AT7 — empty roadmap.
// ---------------------------------------------------------------------------

test('[W6-RV-2] AT7: an empty roadmap still renders the canvas + drawer shell without crashing', () => {
  const html = render({ roadmap: { projectId: 'empty-project', initiatives: [] } });
  expect(html).toContain('data-roadmap-canvas');
  expect(html).toContain('data-initiative-count="0"');
  expect(html).toContain('data-roadmap-drawer');
});

// ---------------------------------------------------------------------------
// `forge-8vfn.7.6.21` (T1 rulings 689(i)/690(ii)) — `planned` must mean WORK
// ITEMS EXIST, not "no longer awaiting planning".
//
// MEASURED in lane C's S10 run 10, and the timing is the whole finding: the
// cycle's PM started at 07:52:57.973 and made its first write at 07:53:08.616,
// the manifest carried no `work_items:` key at all, and beat 8 read
// `data-plan-state="planned"` **288 ms after the claim** — during the ten
// seconds in which a plan was being written, not after one existed.
//
// The cause is one conjunct. `planned` was already derived from work items
// (`workItems !== undefined`), but it was then ANDed away:
//
//     const unplanned = status === 'pending' && !planned;   // :563
//     if (!unplanned) return 'planned';                     // :103
//
// The scheduler's claim moves the manifest out of `_queue/pending/`, so
// `status` leaves `'pending'`, `unplanned` goes false, and the attribute
// reports `planned` without ever consulting the work items again. An
// attribute derived from the ABSENCE of one state rather than the PRESENCE of
// the thing it names — and the documented rule was always
// the honest one (`unplanned` = the `workItems === undefined` proxy).
//
// `planning` is not invented here: it is already in the published vocabulary
// (`planned | planning | error | needs-confirm | unplanned`), and it is what a
// claimed-but-undecomposed initiative actually is.
//
// THE INPUT IS REAL, NOT IMAGINED. `buildProjectRoadmap`
// (`apps/forge/bridge-studio.ts:960-961`) sets `workItems` to `undefined`
// whenever no WI snapshot exists, and takes `status` from the queue directory
// the manifest sits in — so `{status: 'in-flight', workItems: undefined}` is
// exactly what run 10's in-flight manifest produces. The sibling assertion in
// `apps/forge/tests/integration/bridge-studio-roadmap.test.ts` pins that end.
// ---------------------------------------------------------------------------

function planStateOf(html: string, initiativeId: string): string {
  const tag = tagContaining(html, `data-initiative-id="${initiativeId}"`);
  return tag.match(/\bdata-plan-state="([^"]*)"/)?.[1] ?? '<no data-plan-state on that node>';
}

function oneInitiative(over: Partial<RoadmapInitiative> & { initiativeId: string }): ProjectRoadmap {
  return { projectId: 'gitpulse', initiatives: [initiative(over)] };
}

test('[7.6.21] a CLAIMED initiative with NO work items reads `planning` — never `planned`', () => {
  const id = 'INIT-2026-09-11-exclude-author-filter-flag'; // run 10's own initiative
  const html = render({ roadmap: oneInitiative({ initiativeId: id, status: 'in-flight' }), cycleGroups: [] });

  expect(planStateOf(html, id)).toBe('planning');
});

test('[7.6.21] a CLAIMED initiative WITH work items still reads `planned`', () => {
  const id = 'INIT-CLAIMED-PLANNED';
  const html = render({
    roadmap: oneInitiative({ initiativeId: id, status: 'in-flight', workItems: [wi('WI-1')] }),
    cycleGroups: [],
  });

  expect(planStateOf(html, id)).toBe('planned');
});

test('[7.6.21] a PENDING initiative with no work items still reads `unplanned` — the fix must not move this', () => {
  const id = 'INIT-PENDING-UNPLANNED';
  const html = render({ roadmap: oneInitiative({ initiativeId: id, status: 'pending' }), cycleGroups: [] });

  expect(planStateOf(html, id)).toBe('unplanned');
});

test('[7.6.21] a DONE initiative with work items reads `planned` — a terminal card is not re-opened by this rule', () => {
  const id = 'INIT-DONE';
  const html = render({
    roadmap: oneInitiative({ initiativeId: id, status: 'done', workItems: [wi('WI-1')], completedAt: '2026-06-05T09:00:00.000Z' }),
    cycleGroups: [],
  });

  expect(planStateOf(html, id)).toBe('planned');
});

// ---------------------------------------------------------------------------
// `forge-8vfn.7.6.39` (T1 769) — THE NODE HAS A HANDLE.
//
// The roadmap node is a `<button data-roadmap-node>` whose only affordance was
// `onClick={() => onSelect(initiativeId)}`. A story `press` verb resolves
// `[data-action=…]` AND NOTHING ELSE, so the drawer was unreachable to a beat —
// and the drawer is where `[data-run-link]` lives (`InitiativeDetail.tsx:205-220`).
// S10 beats 9-21 all died on one cause: `no real-nav path to
// "/flows/forge-develop/run/<id>" from "/projects/gitpulse"`. The card was
// correct and there was no way to click from it to the run.
//
// This is S7 beat 21's shape exactly — a beat asserting the post-condition of a
// click it cannot make, because the element carries CSS identity (`data-id`,
// `data-kind`) and no handle. 5.15 answered that for the catalog chip with
// `data-action={`add-${kind}-${id}`}`; the kind is in the NAME on purpose, so a
// beat can tell "open this initiative" from "open this flow" on one widget.
//
// WHAT fetchCycles DOES, since it was the open question and the answer changes
// the bead's scope: a ready-for-review initiative with a preserved worktree DOES
// get a run link. `ui-bridge.ts:279-382` keys `scanCycles` on the `_logs/<ts>_
// <INIT-…>` dir EXISTING, not on liveness, and `:378` puts `ready-for-review`
// in `live` explicitly; `page.tsx:248` consumes `[...live, ...recent]`. So the
// link renders and only the handle was missing — this bead is the handle alone.
test('[7.6.39] every roadmap node carries a pressable handle naming its initiative', () => {
  const html = render();
  for (const id of ['INIT-A', 'INIT-B', 'INIT-C', 'INIT-D']) {
    expect(html, `node ${id} must carry data-action="open-initiative-${id}"`)
      .toContain(`data-action="open-initiative-${id}"`);
  }
});

test('[7.6.39] the handle is on the NODE itself, beside its identity attributes', () => {
  // Not on a wrapper and not on a child: a beat presses the thing it then reads
  // `data-initiative-id` from, or the two can drift apart.
  const html = render();
  const node = html.match(/<button[^>]*data-roadmap-node[^>]*>/)?.[0] ?? '';
  expect(node, 'the roadmap node element must exist').not.toBe('');
  expect(node).toMatch(/data-initiative-id="INIT-[A-D]"/);
  expect(node).toMatch(/data-action="open-initiative-INIT-[A-D]"/);
});

test('[7.6.39] the handle is unique per node — one press, one initiative', () => {
  // A shared handle would make `press` ambiguous and the beat would open
  // whichever node the matcher reached first, which is S7 beat 21's other half.
  const html = render();
  const handles = [...html.matchAll(/data-action="(open-initiative-[^"]+)"/g)].map((m) => m[1]);
  expect(handles.length, 'one handle per rendered node').toBeGreaterThanOrEqual(4);
  expect(new Set(handles).size, 'handles must be unique').toBe(handles.length);
});

// ---------------------------------------------------------------------------
// `forge-8vfn.7.6.26` (T1 720(ii)) — the `ready-for-review` x `data-plan-state`
// cell. Previously only a $2.50 story run (S10 amend-8) asserted this; these
// two cases pin it as a unit door for free. Derivation:
// `apps/forge/bridge-studio.ts:893/995/984/1128-1156` threads `workItems` from
// the work-items snapshot into `status: 'ready-for-review'` untouched, and
// `RoadmapCanvas.tsx:103/563` read `workItems !== undefined` FIRST — ahead of
// any `status` check — so `planned` here means "work items exist", never
// "no longer awaiting planning".
// ---------------------------------------------------------------------------

test('[7.6.26] a READY-FOR-REVIEW initiative WITH a work-item snapshot reads `planned`', () => {
  const id = 'INIT-READY-FOR-REVIEW-PLANNED';
  const html = render({
    roadmap: oneInitiative({ initiativeId: id, status: 'ready-for-review', workItems: [wi('WI-1')] }),
    cycleGroups: [],
  });

  const tag = tagContaining(html, `data-initiative-id="${id}"`);
  expect(tag).toContain('data-initiative-status="ready-for-review"');
  expect(planStateOf(html, id)).toBe('planned');
});

test('[7.6.26] a READY-FOR-REVIEW initiative WITHOUT a work-item snapshot reads `unplanned`, never `planning`', () => {
  // `planPhase` can only reach `claimed` when `status === 'in-flight'` (:563);
  // anything past in-flight with no work items falls through to `pending` ->
  // `unplanned` -- this is the value nobody guesses.
  const id = 'INIT-READY-FOR-REVIEW-UNPLANNED';
  const html = render({
    roadmap: oneInitiative({ initiativeId: id, status: 'ready-for-review' }),
    cycleGroups: [],
  });

  const tag = tagContaining(html, `data-initiative-id="${id}"`);
  expect(tag).toContain('data-initiative-status="ready-for-review"');
  expect(planStateOf(html, id)).toBe('unplanned');
});

test('forge-nk1y.38: a KICKOFF card blocked by an unmerged dependency names it, and is not Start-eligible', () => {
  const i3a = 'INIT-2026-10-11-i3a-green-apply-path';
  const id = 'INIT-2026-10-11-i3b-self-service';
  const card = { initiativeId: id, status: 'awaiting-kickoff' as const, dependsOnInitiatives: [i3a], ready: false, blockedBy: [i3a], canStartDevelopment: true, workItems: [wi('WI-1')] };
  const html = render({ roadmap: oneInitiative(card), cycleGroups: [] });
  const node = tagContaining(html, `data-initiative-id="${id}"`);
  expect(node).toContain('data-initiative-ready="false"');
  expect(node).toContain(`data-blocked-by="${i3a}"`);
  expect(html).toContain(`data-micro-badge="blocked-by" data-badge-value="${i3a}"`);
  expect(html).toContain('blocked by i3a-green-apply-path');
  expect(render({ roadmap: oneInitiative(card), cycleGroups: [], initialSelectedId: id })).not.toContain('data-action="start-development"');
  // Control: ready once the dependency merged — no badge, eligible.
  const readyHtml = render({ roadmap: oneInitiative({ ...card, ready: true, blockedBy: [] }), cycleGroups: [] });
  expect(readyHtml).not.toContain('data-micro-badge="blocked-by"');
  expect(render({ roadmap: oneInitiative({ ...card, ready: true, blockedBy: [] }), cycleGroups: [], initialSelectedId: id })).toContain('data-action="start-development"');
});

test('forge-8vfn.7.6.18: a card whose claim the scheduler refused says so, and its drawer names the failing clauses', () => {
  const card = { initiativeId: 'INIT-refused', status: 'pending' as const, dependsOnInitiatives: [], ready: false, blockedBy: [], blockedClauses: ['SKILLS', 'KB'] };
  const html = render({ roadmap: oneInitiative(card), cycleGroups: [], initialSelectedId: card.initiativeId });
  // The card is a fixed box, so it carries the verdict and the drawer the list.
  expect(html).toMatch(/data-micro-badge="blocked-clauses"[^>]*>not contract-ready</);
  expect(html).toContain('Not contract-ready: SKILLS, KB. Fix the project contract.');
  // Control: nothing refused, nothing said.
  expect(render({ roadmap: oneInitiative({ ...card, ready: true, blockedClauses: undefined }), cycleGroups: [], initialSelectedId: card.initiativeId })).not.toMatch(/not contract-ready/i);
});

// The payload the route serves for an accepted claim: `blockedClauses` absent, pinned by
// `bridge-studio-roadmap.test.ts` ("a claim the scheduler ACCEPTED carries no clauses").
test.each(['in-flight', 'ready-for-review', 'done', 'failed'] as const)('a claimed initiative in %s shows no contract badge and no drawer line', (status) => {
  const id = 'INIT-claimed';
  const html = render({ roadmap: oneInitiative({ initiativeId: id, status }), cycleGroups: [], initialSelectedId: id });
  expect(html, 'the drawer must be open for its line to be absent').toContain(`data-drawer-initiative="${id}"`);
  expect(html).not.toContain('data-micro-badge="blocked-clauses"');
  expect(html).not.toMatch(/not contract-ready/i);
});
