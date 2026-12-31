/**
 * Render pins for the /hooks library page's local list + community union
 * (W8-B4, library-38 S2 REGRESSION).
 *
 * ACTUAL, as measured at the wave-7 gate: the empty state was gated on the
 * LOCAL list alone, so the page asserted "no hooks" directly above a
 * community card. The empty state needs BOTH lists empty.
 *
 * This file renders the REAL `HookLibraryResults` component
 * (components/studio/HookLibraryResults.tsx) — the presentational results
 * block `app/hooks/page.tsx` now delegates to, extracted specifically so
 * this file can pin it with fixed props via react-dom/server's
 * renderToStaticMarkup, mirroring lib/library-hub-render.test.ts's own
 * precedent for `components/studio/LibraryHub.tsx` (same rationale: a page
 * component with its own fetch/useEffect can't be usefully pinned this way,
 * so the pure, props-driven render block is extracted and exported).
 * It lives under components/studio/, NOT inside app/hooks/page.tsx itself —
 * a page.tsx file may only export Next's own whitelisted route exports
 * (default, metadata, ...); a stray extra named export there fails
 * `next build`'s generated route-type check (confirmed by reproducing that
 * exact tsc error before moving this component out). No jsdom (this repo's
 * vitest config is `environment: 'node'`, per hook-library-view.test.ts's
 * own header) — renderToStaticMarkup needs none.
 *
 * Also pins library-09 (S2 PARTIAL — approval invisible on the index) at
 * ITS first call site (`app/hooks/page.tsx`'s `HookCard`, rendered here via
 * `HookLibraryResults`) — see lib/library-hub-render.test.ts for the SECOND
 * call site's pin (`components/studio/LibraryHub.tsx`'s `ShelfHookCard`).
 *
 * RUN: npx vitest run lib/hooks-page-render.test.ts   (from forge-ui/)
 */
import { test, expect } from 'vitest';
import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

import { HookLibraryResults } from '@/components/studio/HookLibraryResults';
import type { HookLibraryEntry, HookLibraryEntryOk } from '../../lib/hook-client.ts';
import type { CommunityItem } from '../../lib/community-client.ts';

// ---------------------------------------------------------------------------
// Fixtures — mirrors hook-library-view.test.ts's okEntry + community-view /
// library-hub-render.test.ts's makeCommunityItem conventions exactly.
// ---------------------------------------------------------------------------

function okEntry(overrides: Partial<HookLibraryEntryOk> & { id: string }): HookLibraryEntryOk {
  return {
    ok: true,
    name: overrides.id,
    description: '',
    on: 'PreToolUse',
    permissions: { env: [], read: [], network: false },
    carriedBy: [],
    carriedByDerivation: { source: 'skills/*/SKILL.md (composition.hooks)', scanned: 0 },
    scanVerdict: 'clean',
    trust: 'needs-review',
    runnable: false,
    // forge-8vfn.8.3.7: server-attested, mandatory on every real entry.
    origin: 'ootb',
    ...overrides,
  };
}

function communityHookItem(id: string, overrides: Partial<CommunityItem> = {}): CommunityItem {
  return {
    // W8-B5 landed schemaVersion 2: `category` is REQUIRED (`string | null`) on
    // CommunityItem. Resolved FORWARD
    // onto B5's shape -- the fixture supplies the field rather than the type being
    // loosened back to optional.
    id, kind: 'hook', name: id, desc: '', category: null, upstream: '', hub: null, signals: null,
    vendored: false, upstreamFetchableAs: null, installState: 'not-installed', probeState: null, origin: 'catalog',
    fetchedAt: null, fetchedBy: 'seed', upstreamUpdatedAt: null,
    ...overrides,
  };
}

function render(props: Parameters<typeof HookLibraryResults>[0]): string {
  return renderToStaticMarkup(React.createElement(HookLibraryResults, props));
}

const EMPTY_TEXT = 'No hooks yet — author one to get started.';

// ---------------------------------------------------------------------------
// Pin 1 (library-38): ONLY a community hook to show renders the
// community card AND does NOT render the empty state. This is the EXACT
// contradiction the gate observed — assert both halves in one test.
// ---------------------------------------------------------------------------

test('library-38 pin 1: only a community hook to show renders its card and NOT the empty state', () => {
  const html = render({
    status: 'ready',
    error: null,
    entries: [], // nothing in the local library
    communityHooks: [communityHookItem('block-protected-branch-push', { name: 'block-protected-branch-push' })],
  });
  expect(html).toContain('data-card-type="community-hook"');
  expect(html).toContain('data-hook-id="block-protected-branch-push"');
  expect(html).not.toContain(EMPTY_TEXT);
});

// ---------------------------------------------------------------------------
// Pin 2 (library-38, the CONTROL): nothing in EITHER list
// DOES render the empty state. Without this pin, pin 1 could be satisfied
// by "never show the empty state at all" — this proves the empty state
// still fires for a genuinely empty library.
// ---------------------------------------------------------------------------

test('library-38 pin 2 (control): nothing in either list renders the empty state', () => {
  const html = render({
    status: 'ready',
    error: null,
    entries: [],
    communityHooks: [],
  });
  expect(html).toContain(EMPTY_TEXT);
});

// ---------------------------------------------------------------------------
// Pin 3 (library-38, no regression): only a LOCAL hook to show
// still renders that card, with no empty state, exactly as before the fix.
// ---------------------------------------------------------------------------

test('library-38 pin 3: only a local hook to show still renders its card, no regression', () => {
  const html = render({
    status: 'ready',
    error: null,
    entries: [okEntry({ id: 'pre-pr-security-review', name: 'pre-pr-security-review' })],
    communityHooks: [],
  });
  expect(html).toContain('data-card-type="hook"');
  expect(html).toContain('data-hook-id="pre-pr-security-review"');
  expect(html).not.toContain(EMPTY_TEXT);
});

// ---------------------------------------------------------------------------
// Pin 4 (library-09, first call site): hookBadges() emits a positive
// "approved" badge for an approved entry, and it is actually VISIBLE in the
// rendered card markup here — not just returned by the pure function (see
// hook-library-view.test.ts for the function-level pin). See
// lib/library-hub-render.test.ts for the SECOND call site
// (components/studio/LibraryHub.tsx's ShelfHookCard).
// ---------------------------------------------------------------------------

test('library-09 pin 4 (call site 1: app/hooks/page.tsx HookCard): an approved hook renders a visible "approved" badge', () => {
  const html = render({
    status: 'ready',
    error: null,
    entries: [okEntry({ id: 'approved-hook', name: 'approved-hook', trust: 'approved', scanVerdict: 'clean' })],
    communityHooks: [],
  });
  expect(html).toContain('data-hook-trust="approved"');
  expect(html).toContain('>approved<');
});

// ---------------------------------------------------------------------------
// Pin 5 (library-09, negative arms unchanged): needs-review / overridden /
// blocked still render their own badges — the fix is not "always show
// approved" or "stop showing the others".
// ---------------------------------------------------------------------------

test('library-09 pin 5: needs-review, overridden and blocked badges still render (the fix is not "always show approved")', () => {
  const html = render({
    status: 'ready',
    error: null,
    entries: [
      okEntry({ id: 'needs-review-hook', name: 'needs-review-hook', trust: 'needs-review', scanVerdict: 'clean' }),
      okEntry({ id: 'overridden-hook', name: 'overridden-hook', trust: 'overridden', scanVerdict: 'blocked' }),
    ],
    communityHooks: [],
  });
  expect(html).toContain('data-hook-trust="needs-review"');
  expect(html).toContain('>needs-review<');
  expect(html).toContain('data-hook-trust="overridden"');
  expect(html).toContain('>overridden<');
  // the overridden hook's verdict STAYS blocked — never laundered, at the
  // render layer too (mirrors hook-library-view.test.ts's own pin).
  expect(html).toContain('data-hook-verdict="blocked"');
  expect(html).toContain('>blocked<');
});

// ---------------------------------------------------------------------------
// Supporting coverage: data-section="community-hooks" data-count reflects
// the communityHooks length it was given, not a re-derivation.
// ---------------------------------------------------------------------------

test('the community section\'s data-count matches the communityHooks length it was given', () => {
  const html = render({
    status: 'ready',
    error: null,
    entries: [],
    communityHooks: [communityHookItem('a'), communityHookItem('b')],
  });
  expect(html).toContain('data-section="community-hooks" data-count="2"');
});

// ---------------------------------------------------------------------------
// forge-8vfn.8.3.7 — the OOTB-provenance badge (ProvenanceBadge), the SAME
// component every other Studio object type's list card already renders
// (components/studio/LibraryCard.tsx). An 'ootb' hook shows the badge; an
// 'operator' hook (the unbadged default) shows nothing — a badge is only
// ever a REAL positive signal, never fabricated.
// ---------------------------------------------------------------------------

test('forge-8vfn.8.3.7: an ootb hook renders the ProvenanceBadge ("ootb", machine-readable data-provenance)', () => {
  const html = render({
    status: 'ready',
    error: null,
    entries: [okEntry({ id: 'shipped-hook', name: 'shipped-hook', origin: 'ootb' })],
    communityHooks: [],
  });
  expect(html).toContain('data-provenance="ootb"');
  expect(html).toContain('badge-ootb');
});

test('forge-8vfn.8.3.7: an operator hook renders NO ProvenanceBadge — operator is the unbadged default', () => {
  const html = render({
    status: 'ready',
    error: null,
    entries: [okEntry({ id: 'authored-hook', name: 'authored-hook', origin: 'operator' })],
    communityHooks: [],
  });
  expect(html).not.toContain('data-provenance="ootb"');
  expect(html).not.toContain('badge-ootb');
});

test('an empty communityHooks array renders no community section at all', () => {
  const html = render({
    status: 'ready',
    error: null,
    entries: [okEntry({ id: 'a' })],
    communityHooks: [],
  });
  expect(html).not.toContain('data-section="community-hooks"');
});
