// @vitest-environment jsdom
/**
 * The roadmap list on `/projects/[id]` (RoadmapCanvas).
 *
 * KILLS: a list that renders every initiative and so sets the page height
 * (D-46, dev/UI-CONSTRAINTS.md §3.1), a "show more" that reveals nothing, and
 * a "Depends on" jump to a card on a page not shown yet.
 */
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import * as React from 'react';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';
import { RoadmapCanvas, ROADMAP_PAGE_SIZE } from '@/components/studio/RoadmapCanvas';
import type { RoadmapInitiative } from '@/lib/bridge-client';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/** One kickoff card, which depends on finished card `dep`, then `done` finished cards: n = done + 1. */
function initiatives(done: number, dep: number): RoadmapInitiative[] {
  const base = { title: 't', ready: true, blockedBy: [], workItems: [] };
  return [
    { ...base, initiativeId: 'INIT-kick', status: 'awaiting-kickoff', dependsOnInitiatives: [`INIT-d${dep}`] },
    ...Array.from({ length: done }, (_, i): RoadmapInitiative => ({
      ...base, initiativeId: `INIT-d${i}`, status: 'done', dependsOnInitiatives: [],
      completedAt: new Date(Date.UTC(2026, 8, 1) - i * 86_400_000).toISOString(),
    })),
  ];
}
const element = (done: number, dep = 0, initialSelectedId?: string) =>
  React.createElement(RoadmapCanvas, { roadmap: { projectId: 'p', initiatives: initiatives(done, dep) }, cycleGroups: [], initialSelectedId });

let host: HTMLElement; let root: Root; let scrolledTo: string[];
beforeEach(() => {
  scrolledTo = [];
  vi.stubGlobal('CSS', { escape: (s: string) => s });
  Element.prototype.scrollIntoView = function (this: Element) { scrolledTo.push(this.getAttribute('data-initiative-id') ?? ''); };
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});
const cards = () => host.querySelectorAll('[data-roadmap-node]').length;
const press = (selector: string) => act(async () => host.querySelector<HTMLElement>(selector)!.click());

test('the page size keeps the list inside the page budget', () => {
  expect(ROADMAP_PAGE_SIZE).toBeGreaterThan(0);
  expect(ROADMAP_PAGE_SIZE).toBeLessThanOrEqual(25); // about 61 px a row, 3,000 px for the whole page
});

test('n+1 initiatives render one page; show more reveals the rest and goes away', async () => {
  await act(async () => root.render(element(ROADMAP_PAGE_SIZE)));
  expect(cards()).toBe(ROADMAP_PAGE_SIZE);
  expect(host.querySelector('[data-roadmap-canvas]')!.getAttribute('data-initiative-count')).toBe(String(ROADMAP_PAGE_SIZE + 1));
  expect(host.querySelector('[data-action="roadmap-show-more"]')!.textContent).toBe('Show more (1 more)');
  await press('[data-action="roadmap-show-more"]');
  expect(cards()).toBe(ROADMAP_PAGE_SIZE + 1);
  expect(host.querySelector('[data-action="roadmap-show-more"]')).toBeNull();
});

test('a "Depends on" chip shows its card even when that card is on a later page', async () => {
  const last = `INIT-d${ROADMAP_PAGE_SIZE * 2}`;
  await act(async () => root.render(element(ROADMAP_PAGE_SIZE * 2 + 1, ROADMAP_PAGE_SIZE * 2)));
  await press('[data-action="open-initiative-INIT-kick"]');
  expect(host.querySelector(`ol [data-initiative-id="${last}"]`)).toBeNull();
  await press(`[data-dep-jump="${last}"]`);
  expect(scrolledTo).toEqual([last]);
  expect(host.querySelector('[data-drawer-initiative]')!.getAttribute('data-drawer-initiative')).toBe(last);
});

test('a jump to an early card keeps the pages already shown', async () => {
  await act(async () => root.render(element(ROADMAP_PAGE_SIZE * 2, 0)));
  await press('[data-action="roadmap-show-more"]');
  await press('[data-action="open-initiative-INIT-kick"]');
  await press('[data-dep-jump="INIT-d0"]');
  expect(scrolledTo).toEqual(['INIT-d0']);
  expect(cards()).toBe(ROADMAP_PAGE_SIZE * 2);
});

test('a card selected at mount is in the list', () => {
  const last = `INIT-d${ROADMAP_PAGE_SIZE}`;
  const html = renderToStaticMarkup(element(ROADMAP_PAGE_SIZE + 1, 0, last));
  expect(html).toContain(`data-action="open-initiative-${last}"`);
});
