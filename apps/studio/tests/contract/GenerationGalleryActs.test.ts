/**
 * What an operator can DO from a demo session's generation gallery: open a
 * generation's rendered demo, and approve the generation they picked.
 *
 * - `view-generation-item` opens the generation route, the one route that
 *   serves a demo's HTML. Without it the gate approves an artefact the
 *   operator cannot open.
 * - The gallery's pick is what `verdict-approve` posts. The gallery is the only
 *   picker and `verdict-approve` the only lock.
 * - `verdict-approve` states the drive rule's reason, and stays disabled, when
 *   the generation it would lock has a declaration the lock would refuse.
 *
 * No DOM here (`environment: 'node'`): the gallery is hookless, so its element
 * tree is walked and the real `onClick` invoked. The panel is rendered once and
 * the props it hands the verdict card (its REAL `submit` included) captured.
 *
 * RUN: npx vitest run --root apps/studio apps/studio/tests/contract/GenerationGalleryActs.test.ts
 */
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

type VerdictProps = Record<string, unknown>;
const captured = vi.hoisted(() => ({ verdict: null as VerdictProps | null }));

vi.mock('@/components/studio/session/SessionVerdictAffordance', async (original) => {
  const real = await original<typeof import('@/components/studio/session/SessionVerdictAffordance')>();
  return {
    ...real,
    SessionVerdictAffordance: (props: Parameters<typeof real.SessionVerdictAffordance>[0]) => {
      captured.verdict = { ...props, Real: real.SessionVerdictAffordance };
      return real.SessionVerdictAffordance(props);
    },
  };
});

import { GenerationGallery } from '@/components/studio/GenerationGallery';
import { SessionInteractivePanel } from '@/components/studio/session/SessionInteractivePanel';
import type { GenerationSelection } from '@/lib/session-artifact-view';
import type { GenerationGalleryArtifact, GenerationGalleryEntry } from '@/lib/session-client';

const open = vi.fn();
beforeEach(() => {
  open.mockClear();
  vi.stubGlobal('window', { open, location: { protocol: 'http:', hostname: 'bridge.test' }, __FORGE_BRIDGE_PORT__: 4123 });
});
afterEach(() => { vi.unstubAllGlobals(); captured.verdict = null; });

type AnyElement = React.ReactElement<Record<string, unknown>>;

/** Every element carrying `data-action={action}`, function components expanded. */
function controls(node: unknown, action: string): AnyElement[] {
  if (Array.isArray(node)) return node.flatMap((n) => controls(n, action));
  if (node === null || typeof node !== 'object' || !('props' in node)) return [];
  const el = node as AnyElement;
  if (typeof el.type === 'function') return controls((el.type as (p: unknown) => unknown)(el.props), action);
  return [...(el.props['data-action'] === action ? [el] : []), ...controls(el.props['children'], action)];
}
const press = (el: AnyElement): void => (el.props['onClick'] as () => void)();

const DRIVABLE: GenerationGalleryEntry['declaration'] = [{ kind: 'capture', text: 'Run `npm run demo` on both trees.' }];

function artifact(declarations: ReadonlyArray<GenerationGalleryEntry['declaration']>): GenerationGalleryArtifact {
  return {
    kind: 'generation-gallery',
    label: 'Demo generations',
    sourcesScanned: [],
    generations: declarations.map((declaration, i) => ({
      number: i + 1, createdAt: '2026-08-15T00:00:00Z', feedback: null, targetElement: null, declaration,
      items: [{ path: 'DEMO.html', kind: 'html', bytes: 10 }],
    })),
  } as GenerationGalleryArtifact;
}

function gallery(a: GenerationGalleryArtifact, selection: GenerationSelection, onSelect: (s: GenerationSelection) => void = () => {}): unknown {
  return GenerationGallery({ artifact: a, project: 'p', sessionId: 's1', selection, onSelect });
}

function approve(a: GenerationGalleryArtifact, selection: GenerationSelection): AnyElement {
  renderToStaticMarkup(React.createElement(SessionInteractivePanel, {
    kind: 'demo', sessionId: 's1', project: 'p', phase: 'awaiting-review', artifact: a, events: [], terminal: false,
    affordances: [{ id: 'awaiting-review-verdict', kind: 'verdict', phase: 'awaiting-review', meta: { verdicts: ['approve', 'reject'] } }],
    selectedGeneration: selection,
  }));
  const { Real, ...props } = captured.verdict!;
  const found = controls((Real as (p: unknown) => unknown)(props), 'verdict-approve');
  expect(found).toHaveLength(1);
  return found[0]!;
}

function stubBridge(): Array<{ path: string; body: unknown }> {
  const posts: Array<{ path: string; body: unknown }> = [];
  vi.stubGlobal('fetch', async (url: string, init: { body: string }) => {
    posts.push({ path: new URL(url).pathname, body: JSON.parse(init.body) });
    return new Response(JSON.stringify({ ok: true }), { status: 200 });
  });
  return posts;
}

test('every generation offers view-generation-item, and it opens that generation\'s DEMO.html on the generation route', async () => {
  const a = artifact([DRIVABLE, DRIVABLE, null]);
  for (const n of [1, 2, 3]) {
    const views = controls(gallery(a, { sessionId: 's1', number: n }), 'view-generation-item');
    expect(views, `generation ${n}`).toHaveLength(1);
    press(views[0]!);
    await vi.waitFor(() => expect(open).toHaveBeenLastCalledWith(
      `http://bridge.test:4123/api/demo-builder/generation/p/s1/${n}/DEMO.html`, '_blank', 'noopener,noreferrer'));
  }
});

test('the generation picked in the gallery is the one verdict-approve posts to the verdict route', async () => {
  const a = artifact([DRIVABLE, DRIVABLE, DRIVABLE]);
  let picked: GenerationSelection = null;
  press(controls(gallery(a, null, (s) => { picked = s; }), 'select-generation').find((b) => b.props['data-generation-number'] === 2)!);
  const posts = stubBridge();
  press(approve(a, picked));
  await vi.waitFor(() => expect(posts).toEqual([
    { path: '/api/studio/sessions/demo/s1/awaiting-review-verdict', body: { project: 'p', verdict: 'approve', generation: 2 } },
  ]));
});

test('a pick made in another session is not posted: approve then names no generation and the runner locks the newest', async () => {
  const posts = stubBridge();
  press(approve(artifact([DRIVABLE, DRIVABLE]), { sessionId: 'another', number: 1 }));
  await vi.waitFor(() => expect(posts.map((p) => p.body)).toEqual([{ project: 'p', verdict: 'approve' }]));
});

test('verdict-approve is disabled, with the drive rule\'s reason, for a generation whose declaration the lock would refuse', () => {
  const a = artifact([DRIVABLE, [{ kind: 'capture', text: 'Show it somehow.' }], null]);
  const reasonFor = (selection: GenerationSelection): unknown => approve(a, selection).props['data-disabled-reason'];

  expect(approve(a, { sessionId: 's1', number: 1 }).props['disabled']).not.toBe(true);
  expect(approve(a, { sessionId: 's1', number: 2 }).props['disabled']).toBe(true);
  expect(reasonFor({ sessionId: 's1', number: 2 })).toMatch(/^This declaration drives no checkpoint — locking would be refused: .*no inline-code span to run/);
  expect(reasonFor({ sessionId: 's1', number: 3 })).toBe('This generation has no declaration to lock');
  // Nothing picked: the newest generation is what would be locked, so it is the one judged.
  expect(reasonFor(null)).toBe('This generation has no declaration to lock');
});
