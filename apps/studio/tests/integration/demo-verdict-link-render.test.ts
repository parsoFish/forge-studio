/**
 * The demo page of a run waiting for its verdict points at the one page that
 * can give it. The demo page itself is read-only, so without this link an
 * operator who lands there has no way forward.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { test, expect } from 'vitest';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

import { DemoVerdictLink } from '@/components/studio/artifact/DemoVerdictLink';
import { resolveArtifactMode } from '../../lib/artifact-mode';
import type { Run } from '../../lib/studio-client';

function run(over: Partial<Run>): Run {
  return {
    id: '2026-01-01T00-00-00_INIT-2026-01-01-x', flowId: 'forge-develop', initiativeId: 'INIT-2026-01-01-x', initiative: 'x',
    status: 'gated', origin: 'architect', costUsd: 0, phases: {}, phaseMeta: {},
    artifactsReady: { demo: 'view' }, flowLineage: [], ...over,
  };
}

const render = (r: Run | null): string => renderToStaticMarkup(React.createElement(DemoVerdictLink, { run: r }));

test('a gated run\'s demo page links to a verdict page that is armed for that run', () => {
  const gated = run({});
  const href = render(gated).match(/href="([^"]+)"/)?.[1]?.replaceAll('&amp;', '&');
  const url = new URL(href ?? '', 'http://studio');
  expect(url.pathname).toBe('/artifact');
  expect(url.searchParams.get('run')).toBe(gated.id);
  expect(url.searchParams.get('type')).toBe('verdict');
  const opts = { architect: false, architectArmed: false };
  expect(resolveArtifactMode(url.searchParams.get('mode'), 'verdict', gated, opts), 'the target can take the verdict').toBe('gate');
  expect(resolveArtifactMode(null, 'demo', gated, opts), 'the demo page cannot').toBe('view');
});

test('a run that awaits no verdict offers no link', () => {
  for (const status of ['planned', 'active', 'complete', 'failed'] as const) expect(render(run({ status })), status).toBe('');
  expect(render(null)).toBe('');
});

test('the artifact page mounts the link on the demo type only', () => {
  const src = readFileSync(resolve(__dirname, '..', '..', 'app/artifact/page.tsx'), 'utf8');
  expect(src).toMatch(/\{type === 'demo' && <DemoVerdictLink run=\{run\} \/>\}/);
  expect(src.match(/<DemoVerdictLink/g)).toHaveLength(1);
});
