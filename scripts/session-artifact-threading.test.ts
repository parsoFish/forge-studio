/**
 * Acceptance test — W7-B1 (sessions-kinds-07, S1): the generic session
 * page's artifact pane is wired for real.
 *
 * THE DEFECT: `/sessions/demo/<sid>` rendered
 * `<SessionArtifactPane artifact activeStage/>` ONLY — `project` and
 * `sessionId` were never threaded, even though the pane's own props already
 * accept and forward both into `GenerationGallery`. Result: on the DEDICATED
 * demo-session screen the demo itself could not be opened (canView needs
 * project+sessionId) — the deliverable unreachable from its own page.
 *
 * Source-level pin (same technique as `home-no-new-polling.test.ts` /
 * `not-found-consolidation.test.ts`): the page component is a hook-heavy
 * client page with two poll loops — a renderToStaticMarkup harness would
 * need the whole bridge mocked, so the wiring is pinned structurally
 * instead: the ONE `<SessionArtifactPane` call site must thread the
 * props. The pane/gallery BEHAVIOUR for present-vs-absent props is already
 * render-tested (`session-artifact-view.test.ts` et al.); what was missing
 * was only this call site.
 *
 * RUN: node --test --experimental-strip-types scripts/session-artifact-threading.test.ts
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const PAGE = join(ROOT, 'apps', 'studio', 'app', 'sessions', '[kind]', '[sessionId]', 'page.tsx');

function paneCallSite(src: string): string {
  const i = src.indexOf('<SessionArtifactPane');
  assert.ok(i !== -1, 'the session page must render <SessionArtifactPane');
  const end = src.indexOf('/>', i);
  assert.ok(end !== -1, 'the <SessionArtifactPane …/> call site must be self-closing');
  return src.slice(i, end);
}

test('W7-B1 (sessions-kinds-07): the session page threads project + sessionId into SessionArtifactPane, so generation "view →" links resolve on the session screen', () => {
  const site = paneCallSite(readFileSync(PAGE, 'utf8'));
  assert.ok(/\bproject=/.test(site), 'SessionArtifactPane must receive project= (canView needs it)');
  assert.ok(/\bsessionId=/.test(site), 'SessionArtifactPane must receive sessionId= (canView needs it)');
});

test('W7-B1 (sessions-kinds-07): a demo generation can be picked and locked from the session\'s own page — the gallery sets the selection, the verdict panel posts it', () => {
  const src = readFileSync(PAGE, 'utf8');
  assert.match(paneCallSite(src), /\bonSelectGeneration=/, 'SessionArtifactPane must receive onSelectGeneration=, or no generation can be picked');
  assert.match(src, /<SessionInteractivePanel[^>]*\bselectedGeneration=/, 'the verdict panel must receive the picked generation');
});
