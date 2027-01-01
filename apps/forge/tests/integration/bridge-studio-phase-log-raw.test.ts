/**
 * The per-node event log a phase drawer and a run-detail row open, driven at
 * the REAL bridge route:
 *
 *   GET /api/runs/<id>/phases/<node>/log
 *     -> 200 { lines: <the node's own event records, capped to the last 200> }
 *
 * The client maps each record with `deriveLogLine`
 * (`apps/studio/lib/run-log-line.ts`), which reads `event_type`, `message`,
 * `skill`, `cost_usd` and `metadata`, so the route must send them as written.
 *
 * Harness pattern copied from `apps/forge/tests/contract/bridge-studio-flow-run-detail.test.ts`:
 * `startBridge({ forgeRoot, port: 0 })` — port 0 only, never 4123/4124.
 */

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

import { startBridge } from '../../ui-bridge.ts';

const INIT_ID = 'INIT-r6-01-f5-raw-1';
const CYCLE_ID = '2026-01-01T00-00-00_INIT-r6-01-f5-raw-1';

function manifest(): string {
  return [
    '---',
    `initiative_id: ${INIT_ID}`,
    'project: test-project',
    'project_repo_path: /tmp/test-project',
    'origin: architect',
    'created_at: 2026-01-01T00:00:00.000Z',
    'iteration_budget: 5',
    'cost_budget_usd: 2.0',
    'class: code',
    `cycle_id: ${CYCLE_ID}`,
    'flow_id: forge-develop',
    '---',
    '',
    '# R6-01 WI-3 (F5) raw-per-node-log fixture',
  ].join('\n');
}

// architect -> node 'architect'; developer-loop -> node 'dev'
// (packages/flows/run-model.ts FALLBACK_PHASE_TO_NODE, lines 202/204) — both
// measured [exec] against the real buildNodeMapping() in the task report.
function eventsJsonl(): string {
  const base = { cycle_id: CYCLE_ID, initiative_id: INIT_ID, input_refs: [], output_refs: [] };
  const events = [
    { ...base, event_id: 'EV_A1', phase: 'architect', skill: 'architect', event_type: 'start', started_at: '2026-01-01T00:00:01.000Z', message: 'architect.start' },
    { ...base, event_id: 'EV_A2', phase: 'architect', skill: 'architect', event_type: 'tool_use', started_at: '2026-01-01T00:00:02.000Z', message: 'ARCHITECT-ONLY-TOOL-MARKER', metadata: { tool_name: 'Read' } },
    { ...base, event_id: 'EV_A3', phase: 'architect', skill: 'architect', event_type: 'phase_transition', started_at: '2026-01-01T00:00:03.000Z', metadata: { from: 'architect', to: 'pm', reason: 'handoff' } },
    { ...base, event_id: 'EV_A4', phase: 'architect', skill: 'architect', event_type: 'error', started_at: '2026-01-01T00:00:04.000Z', message: 'ARCHITECT-ONLY-ERROR-MARKER' },
    { ...base, event_id: 'EV_A5', phase: 'architect', skill: 'architect', event_type: 'end', started_at: '2026-01-01T00:00:05.000Z', cost_usd: 0.5 },
    { ...base, event_id: 'EV_D1', phase: 'developer-loop', skill: 'developer-loop', event_type: 'start', started_at: '2026-01-01T00:00:10.000Z', message: 'DEV-ONLY-START-MARKER' },
    { ...base, event_id: 'EV_D2', phase: 'developer-loop', skill: 'developer-loop', event_type: 'iteration', started_at: '2026-01-01T00:00:11.000Z', iteration: 1 },
    { ...base, event_id: 'EV_D3', phase: 'developer-loop', skill: 'developer-loop', event_type: 'end', started_at: '2026-01-01T00:00:20.000Z', metadata: { cost_usd: 1.0 } },
  ];
  return events.map((e) => JSON.stringify(e)).join('\n') + '\n';
}

let forgeRoot: string;
let bridgeUrl: string;
let closeBridge: () => Promise<void>;

before(async () => {
  forgeRoot = mkdtempSync(join(tmpdir(), 'bridge-phase-log-raw-'));
  mkdirSync(join(forgeRoot, '_queue', 'done'), { recursive: true });
  writeFileSync(join(forgeRoot, '_queue', 'done', `${INIT_ID}.md`), manifest());
  mkdirSync(join(forgeRoot, '_logs', CYCLE_ID), { recursive: true });
  writeFileSync(join(forgeRoot, '_logs', CYCLE_ID, 'events.jsonl'), eventsJsonl());

  process.env.FORGE_ARCHITECT_NO_SPAWN = '1';
  const result = await startBridge({ forgeRoot, port: 0 });
  bridgeUrl = result.url;
  closeBridge = result.close;
});

after(async () => {
  if (closeBridge) await closeBridge();
  if (forgeRoot) rmSync(forgeRoot, { recursive: true, force: true });
});

// ---------------------------------------------------------------------------
// The node's own events, event_type preserved
// ---------------------------------------------------------------------------

test('the phase log returns the node\'s own event_type per line, in order', async () => {
  // KILLS: a route that returns a display kind ('tool') in place of the real
  // `event_type` ('tool_use').
  const res = await fetch(`${bridgeUrl}/api/runs/${encodeURIComponent(CYCLE_ID)}/phases/architect/log`);
  assert.equal(res.status, 200);
  const body = await res.json() as { lines: Array<{ event_type?: string }> };
  assert.ok(Array.isArray(body.lines), 'body.lines is an array');
  const eventTypes = body.lines.map((l) => l.event_type);
  assert.deepEqual(eventTypes, ['start', 'tool_use', 'phase_transition', 'error', 'end']);
});

test('the phase log keeps the message, skill and cost_usd deriveLogLine reads, not just event_type', async () => {
  // KILLS: an implementation that strips the line down to `{event_type}`
  // only, which would make deriveLogLine's textFor() fall through to the
  // generic `${event_type} (${skill})` fallback for every line instead of
  // rendering the agent's ACTUAL message/skill/cost — silently discarding
  // the real content this feature exists to surface.
  const res = await fetch(`${bridgeUrl}/api/runs/${encodeURIComponent(CYCLE_ID)}/phases/architect/log`);
  const body = await res.json() as { lines: Array<Record<string, unknown>> };
  const start = body.lines.find((l) => l.event_type === 'start');
  assert.equal(start?.message, 'architect.start');
  assert.equal(start?.skill, 'architect');
  const end = body.lines.find((l) => l.event_type === 'end');
  assert.equal(end?.cost_usd, 0.5);
  const toolLine = body.lines.find((l) => l.event_type === 'tool_use');
  assert.equal(toolLine?.message, 'ARCHITECT-ONLY-TOOL-MARKER');
});

// ---------------------------------------------------------------------------
// Node scoping — a node's lines are THAT node's own, never a neighbour's
// ---------------------------------------------------------------------------

test('the phase log scopes to the requested node ONLY — the architect node never leaks dev\'s events', async () => {
  // KILLS: a route that forgets the node filter and returns the WHOLE run's
  // events regardless of which node was asked for — "a node's log lines are
  // that node's own, never the whole run's".
  const res = await fetch(`${bridgeUrl}/api/runs/${encodeURIComponent(CYCLE_ID)}/phases/architect/log`);
  const body = await res.json() as { lines: Array<Record<string, unknown>> };
  assert.equal(body.lines.length, 5, `expected exactly the 5 architect events, got ${body.lines.length}`);
  assert.ok(body.lines.every((l) => typeof l.event_type === 'string'), 'every line must carry a real event_type string');
  const messages = body.lines.map((l) => l.message).filter(Boolean);
  assert.ok(!messages.includes('DEV-ONLY-START-MARKER'), 'dev marker must not appear in the architect node\'s log');
});

test('the phase log scopes to the requested node ONLY — the dev node never leaks architect\'s events', async () => {
  // KILLS: the same defect as above, checked from the other node — a filter
  // that accidentally unions both nodes' events (e.g. an `||` where a `&&`
  // belongs) can pass a single-direction check while still leaking.
  const res = await fetch(`${bridgeUrl}/api/runs/${encodeURIComponent(CYCLE_ID)}/phases/dev/log`);
  const body = await res.json() as { lines: Array<Record<string, unknown>> };
  assert.equal(body.lines.length, 3, `expected exactly the 3 dev events, got ${body.lines.length}`);
  const eventTypes = body.lines.map((l) => l.event_type);
  assert.deepEqual(eventTypes, ['start', 'iteration', 'end']);
  const messages = body.lines.map((l) => l.message).filter(Boolean);
  assert.ok(!messages.includes('ARCHITECT-ONLY-TOOL-MARKER'), 'architect marker must not appear in the dev node\'s log');
  assert.ok(!messages.includes('ARCHITECT-ONLY-ERROR-MARKER'), 'architect marker must not appear in the dev node\'s log');
});

test('the phase log of a node the run never touched honestly 200s with an empty array, never an error', async () => {
  // KILLS: a route that 404s or 500s for a real, but idle, node.
  const res = await fetch(`${bridgeUrl}/api/runs/${encodeURIComponent(CYCLE_ID)}/phases/demo/log`);
  assert.equal(res.status, 200);
  const body = await res.json() as { lines: unknown[] };
  assert.deepEqual(body.lines, []);
});
