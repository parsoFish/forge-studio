/**
 * W7-B6 WI-5 — roadmap/ledger loop-closure pins (projects-27/-33).
 *
 * Killed implementations, one per section:
 *  - a ledger that renders "—" for every date because it only reads a
 *    `startedAt` the cycles payload never carries (the cycleId EMBEDS the
 *    stamp), and `$0.00`/nothing for costs the cost route knows;
 *  - a FAILED card wearing a green ✓ completion badge.
 *
 * RUN: npx vitest run lib/b6-loop-links.test.ts   (from forge-ui/)
 */
import { test, expect } from 'vitest';
import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

import { deriveProjectCycleLedgerRows, cycleIdEmbeddedIso } from '../../lib/project-cycle-ledger';
import { RoadmapCanvas } from '../../components/studio/RoadmapCanvas';
import type { Cycle, ProjectRoadmap } from '../../lib/bridge-client';

const cyc = (over: Partial<Cycle>): Cycle => ({
  cycleId: '2026-07-11T17-26-34_INIT-x',
  initiativeId: 'INIT-x',
  project: 'gitpulse',
  status: 'done',
  ...over,
});

// ---- ledger (projects-27) --------------------------------------------------

test('cycleIdEmbeddedIso parses the leading stamp; garbage → null', () => {
  expect(cycleIdEmbeddedIso('2026-07-11T17-26-34_INIT-cli-sort-flag')).toBe('2026-07-11T17:26:34Z');
  expect(cycleIdEmbeddedIso('INIT-no-stamp')).toBeNull();
  expect(cycleIdEmbeddedIso('')).toBeNull();
});

test('ledger rows: when falls back to the cycleId-embedded stamp (no more em-dash dates), cost comes from the cost route map', () => {
  const rows = deriveProjectCycleLedgerRows(
    [cyc({ cycleId: '2026-07-11T17-26-34_INIT-a', initiativeId: 'INIT-a' })],
    { '2026-07-11T17-26-34_INIT-a': 1.23 },
  );
  expect(rows[0].when).toBe('2026-07-11T17:26:34Z');
  expect(rows[0].costUsd).toBe(1.23);
  // href carries the FULL cycleId as the run handle (P0 census, unchanged).
  expect(rows[0].href).toBe('/flows/forge-develop/run/2026-07-11T17-26-34_INIT-a');
});

test('ledger rows: a cycle with NO fetched cost stays null (honest em dash) — never a fabricated 0', () => {
  const rows = deriveProjectCycleLedgerRows([cyc({})]);
  expect(rows[0].costUsd).toBeNull();
});

// ---- failed-card badge (projects-33) ----------------------------------------

test('RoadmapCanvas: a FAILED card with completedAt wears the failed badge (✕, status colour) — never a green ✓', () => {
  const roadmap: ProjectRoadmap = {
    projectId: 'gitpulse',
    initiatives: [
      {
        initiativeId: 'INIT-failed',
        title: 'Design decisions',
        status: 'failed',
        dependsOnInitiatives: [],
        ready: false,
        blockedBy: [],
        workItems: [],
        completedAt: '2026-08-03T01:18:00Z',
      },
    ],
  };
  const html = renderToStaticMarkup(
    React.createElement(RoadmapCanvas, { roadmap, cycleGroups: [], developByInitiative: {}, planByInitiative: {} }),
  );
  const badge = html.match(/data-badge="completed-at"[^>]*/)?.[0] ?? '';
  expect(badge).toContain('data-badge-status="failed"');
  expect(html).toContain('✕ 01:18');
  expect(html).not.toContain('✓ 01:18');
});
