/**
 * Acceptance tests for the shared log-line renderer's PURE mapping half
 * (R6-04 WI-4 item 2) — turning one real orchestrator event (the
 * `EventLogEntry` shape mirrored client-side in `./bridge-client.ts`) into a typed,
 * renderable `RunLogLine`. `./run-log-line.ts` does not exist yet — it is a
 * NEW pure file this test pins into existence; every import below is a
 * legitimate RED (module not found) until the implementer creates it with
 * the exact exports named here.
 *
 * WHY THREE KINDS, NOT ELEVEN: `packages/kernel/logging.ts`'s `EventType`
 * union has 11 members (start / end / log / error / tool_use / iteration /
 * file_change / test_run / phase_transition / agent_heartbeat /
 * brain-query). The mockup's `NODE_LOGS` / `AGENT_RUN.log` fixtures
 * established the DISPLAY vocabulary as exactly
 * three kinds — think / tool / out — so `RunLogLine.kind` is a mapping FROM
 * the 11 real types ONTO those 3 display buckets, never a new event-type
 * vocabulary of its own (task brief, explicit: "Do NOT invent new event
 * types" — 'start'/'end' ARE the real terminals; the mockup's
 * "SessionStart …" text is PRESENTATION of those, not a fourth type).
 *
 * Deliberately NOT pinned here (left to the implementer, genuinely
 * ambiguous given only 3 display buckets for 11 real types): the exact
 * `kind` chosen for 'error' / 'phase_transition' / 'agent_heartbeat' /
 * 'brain-query' / 'file_change' / 'test_run'. What IS pinned for 'error' is
 * that its real `message` detail is never discarded (see the test below) —
 * an unambiguous, meaningful acceptance criterion regardless of which of
 * the 3 kinds it lands in.
 *
 * ASSUMED EXPORTS from `./run-log-line.ts`:
 *
 *   export type RunLogLine = {
 *     kind: 'think' | 'tool' | 'out';
 *     text: string;
 *     eventType: string;   // the RAW event_type this line was derived from
 *   };
 *   export function deriveLogLine(event: EventLogEntry): RunLogLine
 *
 * RUN: npx vitest run lib/run-log-line.test.ts   (from forge-ui/)
 */

import { test, expect } from 'vitest';
import type { EventLogEntry } from '../../lib/bridge-client.ts';
import { activityEvents, deriveLogLine, deriveStationLogLine } from '../../lib/run-log-line.ts';

function ev(overrides: Partial<EventLogEntry> & { event_type: string }): EventLogEntry {
  return {
    event_id: 'EV_1',
    initiative_id: 'init-1',
    started_at: '2026-08-07T00:00:00.000Z',
    phase: 'orchestrator',
    skill: 'issue-triage',
    ...overrides,
  } as EventLogEntry;
}

test('tool_use -> kind "tool" — kills a mapper that routes every event to "out"', () => {
  const line = deriveLogLine(ev({ event_type: 'tool_use', message: 'Bash · npm test' }));
  expect(line.kind).toBe('tool');
});

test('iteration -> kind "think" — the closest real analogue to the mockup\'s reasoning-step entries — kills a mapper with only two live buckets (tool/out) that never produces "think" at all', () => {
  const line = deriveLogLine(ev({ event_type: 'iteration', message: 'iteration 2' }));
  expect(line.kind).toBe('think');
});

test('start -> kind "out", and the text surfaces the REAL skill field rather than a hardcoded generic string — kills "SessionStart" (or any fixed literal) rendered verbatim regardless of which agent actually ran', () => {
  const lineA = deriveLogLine(ev({ event_type: 'start', skill: 'issue-triage' }));
  const lineB = deriveLogLine(ev({ event_type: 'start', skill: 'developer' }));
  expect(lineA.kind).toBe('out');
  expect(lineA.text).toContain('issue-triage');
  expect(lineB.text).toContain('developer');
  expect(lineA.text).not.toBe(lineB.text);
});

test('end -> kind "out" with non-empty text — kills "kind out but text empty/undefined"', () => {
  const line = deriveLogLine(ev({ event_type: 'end', skill: 'issue-triage', cost_usd: 0.34 }));
  expect(line.kind).toBe('out');
  expect(line.text.length).toBeGreaterThan(0);
});

test('error: the event\'s own `message` is preserved VERBATIM in the rendered text, never replaced by a generic "an error occurred" — kills a mapper that discards the real failure detail', () => {
  const line = deriveLogLine(ev({ event_type: 'error', message: 'ENOENT: brain-query.md not found' }));
  expect(line.text).toContain('ENOENT: brain-query.md not found');
});

test('an event_type OUTSIDE the real 11-member EventType union does not crash the mapper AND does not silently vanish — the raw type stays visible, both structurally and in the text — kills BOTH "throws, taking the whole log render down with it" AND "swallows unknown types into an empty/undefined line"', () => {
  const line = deriveLogLine(ev({ event_type: 'made_up_future_event_type' }));
  expect(['think', 'tool', 'out']).toContain(line.kind);
  expect(line.eventType).toBe('made_up_future_event_type');
  expect(line.text).toContain('made_up_future_event_type');
});

test('end with metadata.status "failed" renders FAILED and the real error detail — kills a mapper that renders a crash end identically to a clean one', () => {
  const line = deriveLogLine(ev({
    event_type: 'end',
    skill: 'developer',
    cost_usd: 0.12,
    metadata: { status: 'failed', error: 'TypeError: cannot read properties of undefined' },
  }));
  expect(line.kind).toBe('out');
  expect(line.text).toContain('FAILED');
  expect(line.text).toContain('TypeError: cannot read properties of undefined');
  // The cost is real spend even on a crashed run — never dropped alongside
  // the failure marker.
  expect(line.text).toContain('0.1200');
});

test('end with metadata.status "failed" but no metadata.error still renders FAILED — the status marker is never silently dropped for want of a detail string', () => {
  const line = deriveLogLine(ev({ event_type: 'end', skill: 'developer', metadata: { status: 'failed' } }));
  expect(line.text).toContain('FAILED');
});

test('end with no metadata.status renders the ordinary clean-end line, unchanged — kills a fix that renders FAILED for every end regardless of status', () => {
  const line = deriveLogLine(ev({ event_type: 'end', skill: 'developer', cost_usd: 0.34 }));
  expect(line.text).not.toContain('FAILED');
  expect(line.text).toContain('developer');
});

test('a bookkeeping `log` event is NOT filtered out of the mapped stream — kills "the renderer drops this event_type from the scrolling log entirely"', () => {
  const line = deriveLogLine(
    ev({
      event_type: 'log',
      message: 'agent-run.dispatched',
      metadata: { agent_slug: 'issue-triage' },
    }),
  );
  expect(line.text.length).toBeGreaterThan(0);
  expect(['think', 'tool', 'out']).toContain(line.kind);
});

test('row 207: a cycle.end with metadata.status "stopped" renders STOPPED with its detail — an operator-stopped attempt never reads like a clean end', () => {
  const line = deriveLogLine(ev({
    event_type: 'end', skill: 'cycle', message: 'cycle.end',
    metadata: { status: 'stopped', error: 'OperatorStopError: operator-stop: the operator requested this run stop' },
  }));
  expect(line.text).toContain('STOPPED');
  expect(line.text).toContain('OperatorStopError: operator-stop:');
  expect(line.text).not.toContain('FAILED');
});

// ---------------------------------------------------------------------------
// What the live logs need from the one mapper: the tool's input, the agent's
// thinking, and which events a live log shows at all.
// ---------------------------------------------------------------------------

test('tool_use names the tool and its input summary', () => {
  const line = deriveLogLine(ev({
    event_type: 'tool_use', message: 'tool.Read', metadata: { tool: 'Read', input_summary: 'src/index.ts', seq: 1 },
  }));
  expect(line.kind).toBe('tool');
  expect(line.text).toBe('tool.Read · src/index.ts');
});

test('a coalesced tool row says how many calls it stands for, and omits a zero count', () => {
  const both = deriveLogLine(ev({
    event_type: 'tool_use', message: 'tool.coalesced', metadata: { coalesced: true, coalesced_count: 12, sampled_out_count: 3 },
  }));
  expect(both.text).toBe('tool.coalesced · 12 coalesced · 3 sampled out');
  const one = deriveLogLine(ev({
    event_type: 'tool_use', message: 'tool.coalesced', metadata: { coalesced: true, coalesced_count: 4, sampled_out_count: 0 },
  }));
  expect(one.text).toBe('tool.coalesced · 4 coalesced');
});

test.each(['thinking', 'reasoning'])('a log event of kind "%s" is the agent thinking, its text verbatim', (kind) => {
  const line = deriveLogLine(ev({ event_type: 'log', message: 'The plan misses the CLI flag.', metadata: { kind } }));
  expect(line.kind).toBe('think');
  expect(line.text).toBe('The plan misses the CLI flag.');
});

test('redacted and capped thinking keep their literal marker', () => {
  const redacted = deriveLogLine(ev({ event_type: 'log', message: '[thinking redacted]', metadata: { kind: 'thinking' } }));
  expect(redacted).toMatchObject({ kind: 'think', text: '[thinking redacted]' });
  const capped = deriveLogLine(ev({ event_type: 'log', message: '[thinking capped after 300 rows]', metadata: { kind: 'thinking', capped: true } }));
  expect(capped).toMatchObject({ kind: 'think', text: '[thinking capped after 300 rows]' });
});

test('a classified failure shows its reason and the runner error beside its message', () => {
  const line = deriveLogLine(ev({
    event_type: 'error', message: 'failure_classification', metadata: { reason: 'transient', runner_error: 'socket hang up' },
  }));
  expect(line.text).toBe('error: failure_classification — transient — socket hang up');
});

test('a line carries the time of its event', () => {
  expect(deriveLogLine(ev({ event_type: 'log', message: 'x', started_at: '2026-08-06T12:00:01.000Z' })).at).toBe('2026-08-06T12:00:01.000Z');
});

test('a line of a log that mixes stations is led by its station; an event with no station reads as before', () => {
  expect(deriveStationLogLine(ev({ event_type: 'tool_use', phase: 'developer-loop', message: 'tool.bash' })).text).toBe('[developer-loop] tool.bash');
  expect(deriveStationLogLine(ev({ event_type: 'error', phase: 'review-loop', message: 'node.failed' })).text).toBe('[review-loop] error: node.failed');
  expect(deriveStationLogLine(ev({ event_type: 'log', phase: '', message: 'gate.pass' }))).toEqual(deriveLogLine(ev({ event_type: 'log', phase: '', message: 'gate.pass' })));
});

test('activityEvents keeps tool calls and log rows of kind thinking, reasoning or progress, in order', () => {
  const kept = activityEvents([
    ev({ event_type: 'start', message: 'start' }),
    ev({ event_type: 'tool_use', message: 'tool.Read' }),
    ev({ event_type: 'log', message: 'plain operator line' }),
    ev({ event_type: 'log', message: 'thinking', metadata: { kind: 'thinking' } }),
    ev({ event_type: 'log', message: 'reasoning', metadata: { kind: 'reasoning' } }),
    ev({ event_type: 'log', message: 'kb-drain.round-start (round 1)', metadata: { kind: 'progress' } }),
    ev({ event_type: 'agent_heartbeat', message: 'agent.heartbeat' }),
  ]);
  expect(kept.map((e) => e.message)).toEqual(['tool.Read', 'thinking', 'reasoning', 'kb-drain.round-start (round 1)']);
});

test('activityEvents keeps only the newest 150 rows', () => {
  const kept = activityEvents(Array.from({ length: 160 }, (_, i) => ev({ event_type: 'tool_use', message: `tool.${i}` })));
  expect(kept).toHaveLength(150);
  expect(kept[0].message).toBe('tool.10');
  expect(kept[149].message).toBe('tool.159');
});
