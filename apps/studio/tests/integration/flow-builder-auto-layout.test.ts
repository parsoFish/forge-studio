// @vitest-environment jsdom
/**
 * The builder's Layout control. Saving writes every station's position, and a load honours a saved position, so a flow
 * saved from Studio is never laid out again on its own: this control is the only one-press way to re-arrange it.
 */
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import * as React from 'react';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { FlowBuilderCanvas, rfNodesToFlow, type CanvasHandle } from '@/components/studio/flow-builder/FlowBuilderCanvas';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

// Four stations placed by press (one row, 140 apart), wired as a diamond, saved.
const SAVED = ['a', 'b', 'c', 'd'].map((id, i) => ({ id, agent: id, x: i * 140, y: 0 }));
const EDGES = [['a', 'b'], ['a', 'c'], ['b', 'd'], ['c', 'd']].map(([from, to]) => ({ from, to }));

let host: HTMLElement; let root: Root; let canvas: CanvasHandle;
beforeEach(async () => {
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  await act(async () => root.render(React.createElement(FlowBuilderCanvas, {
    initialNodes: SAVED, initialEdges: EDGES, agents: [], onRef: (h: CanvasHandle) => { canvas = h; },
  })));
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

const positions = () => Object.fromEntries(rfNodesToFlow(canvas.getNodes()).map((n) => [n.id, { x: n.x!, y: n.y! }]));

test('loading a flow saved in one row keeps it in one row', () => {
  expect(positions()).toEqual({ a: { x: 0, y: 0 }, b: { x: 140, y: 0 }, c: { x: 280, y: 0 }, d: { x: 420, y: 0 } });
});

test('Layout re-arranges a saved flow by its edges, and the save carries the new positions', async () => {
  await act(async () => host.querySelector<HTMLButtonElement>('[data-action="auto-layout"]')!.click());
  const p = positions();
  expect(p.b.x).toBe(p.c.x);        // the two branches share a column
  expect(p.b.y).not.toBe(p.c.y);    // on separate rows
  expect(p.a.x).toBeLessThan(p.b.x);
  expect(p.b.x).toBeLessThan(p.d.x);
});
