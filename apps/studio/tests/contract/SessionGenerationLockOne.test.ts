/**
 * forge-8vfn.8.3.4 — one demo generation is selected, and it is the one an
 * approve locks. The pick is made in `GenerationGallery` and held by the
 * session page (one `useState` in `app/sessions/[kind]/[sessionId]/page.tsx`),
 * which hands it to the gallery (`selection`/`onSelect`) and to
 * `SessionInteractivePanel` (`selectedGeneration`, read only) — see
 * `scripts/session-generation-lock-one.test.ts` for the page-level call-site
 * pin.
 *
 * This file pins the RENDER-level half: given the SAME controlled selection
 * value, the gallery highlights it and the verdict card names it as the one
 * Approve locks — and a selection belonging to a DIFFERENT session must never
 * leak in. `GenerationGalleryActs.test.ts` pins what the press POSTS.
 * `renderToStaticMarkup` (no jsdom, see `SessionInteractivePanel.test.ts`'s
 * own header) proves INITIAL render only, which is sufficient: neither
 * component has internal fallback state.
 *
 * RUN: npx vitest run --root apps/studio apps/studio/tests/contract/SessionGenerationLockOne.test.ts
 */
import { test, expect } from 'vitest';
import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

import { GenerationGallery } from '../../components/studio/GenerationGallery';
import { SessionInteractivePanel } from '../../components/studio/session/SessionInteractivePanel';
import type { SessionAffordance, SessionArtifactPayload } from '@/lib/session-client';

function generationGallery(numbers: number[]): SessionArtifactPayload {
  return {
    kind: 'generation-gallery',
    label: 'Demo generations',
    sourcesScanned: [],
    generations: numbers.map((n) => ({ number: n, createdAt: '2026-08-15T00:00:00Z', feedback: null, targetElement: null, declaration: null, items: [] })),
  } as never;
}

const GALLERY_ARTIFACT = generationGallery([1, 2, 3]);

const VERDICT_AFFORDANCE: SessionAffordance = {
  id: 'awaiting-review-verdict',
  kind: 'verdict',
  phase: 'awaiting-review',
  meta: { verdicts: ['approve', 'reject'] },
};

/** The verdict card's own statement of the generation an approve locks. */
function lockLine(html: string): string {
  const found = html.match(/<div data-selected-generation="\d+"[^>]*>[^<]*<\/div>/g) ?? [];
  expect(found, `expected the verdict card to name one generation in: ${html}`).toHaveLength(1);
  return found[0]!.replace(/ style="[^"]*"/, '');
}

test('GenerationGallery renders the CONTROLLED selection, not an internal default — generation 2 chosen elsewhere must render as selected here', () => {
  const html = renderToStaticMarkup(
    React.createElement(GenerationGallery, {
      artifact: GALLERY_ARTIFACT,
      sessionId: 'sid-1',
      selection: { sessionId: 'sid-1', number: 2 },
      onSelect: () => {},
    } as never),
  );
  expect(html).toContain('data-selected-generation="2"');
  expect(html).toMatch(/data-action="select-generation" data-generation-number="2" data-generation-selected="true"/);
});

test("SessionInteractivePanel's verdict card names the CONTROLLED selection — generation 2 chosen in the gallery is the one Approve says it locks", () => {
  const html = renderToStaticMarkup(
    React.createElement(SessionInteractivePanel, {
      kind: 'demo',
      sessionId: 'sid-1',
      project: 'demoproj',
      phase: 'awaiting-review',
      affordances: [VERDICT_AFFORDANCE],
      artifact: GALLERY_ARTIFACT,
      events: [],
      terminal: false,
      selectedGeneration: { sessionId: 'sid-1', number: 2 },
    } as never),
  );
  expect(lockLine(html)).toBe('<div data-selected-generation="2">Approve locks generation #2</div>');
});

test("a selection made in a DIFFERENT session never leaks in — SessionInteractivePanel falls back to the newest generation (the same default GenerationGallery uses) when selectedGeneration.sessionId does not match the panel's own sessionId", () => {
  const html = renderToStaticMarkup(
    React.createElement(SessionInteractivePanel, {
      kind: 'demo',
      sessionId: 'sid-2',
      project: 'demoproj',
      phase: 'awaiting-review',
      affordances: [VERDICT_AFFORDANCE],
      artifact: GALLERY_ARTIFACT,
      events: [],
      terminal: false,
      selectedGeneration: { sessionId: 'sid-1', number: 2 },
    } as never),
  );
  expect(lockLine(html)).toBe('<div data-selected-generation="3">Approve locks generation #3</div>');
});

test('with no controlled selection at all, both controls default to the newest generation (#3) — the pre-existing, still-honoured default', () => {
  const galleryHtml = renderToStaticMarkup(
    React.createElement(GenerationGallery, {
      artifact: GALLERY_ARTIFACT,
      sessionId: 'sid-1',
      selection: null,
      onSelect: () => {},
    } as never),
  );
  expect(galleryHtml).toContain('data-selected-generation="3"');

  const panelHtml = renderToStaticMarkup(
    React.createElement(SessionInteractivePanel, {
      kind: 'demo',
      sessionId: 'sid-1',
      project: 'demoproj',
      phase: 'awaiting-review',
      affordances: [VERDICT_AFFORDANCE],
      artifact: GALLERY_ARTIFACT,
      events: [],
      terminal: false,
      selectedGeneration: null,
    } as never),
  );
  expect(lockLine(panelHtml)).toBe('<div data-selected-generation="3">Approve locks generation #3</div>');
});
