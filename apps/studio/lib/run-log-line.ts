/**
 * Pure mapper from a real orchestrator event (`EventLogEntry`,
 * `./bridge-client.ts`) to the shared run-view display vocabulary: exactly THREE kinds —
 * `think | tool | out` — never a fourth. See `./run-log-line.test.ts`'s
 * header for the full rationale: `packages/kernel/logging.ts`'s real `EventType`
 * union has 11 members; this maps ONTO the mockup's 3-bucket display
 * vocabulary, it never invents a new event-type vocabulary of its own.
 *
 * Mapping (11 real types -> 3 display kinds):
 *   - `tool_use`                          -> 'tool'   (an actual tool call)
 *   - `iteration`                         -> 'think'  (closest real analogue
 *                                             to the mockup's reasoning-step
 *                                             entries)
 *   - `start` / `end`                     -> 'out'    (session terminals —
 *                                             the REAL terminals; there is no
 *                                             separate 'SessionStart' type)
 *   - `error`                             -> 'out'    (surfaced as output —
 *                                             its real `message` is ALWAYS
 *                                             preserved verbatim, never
 *                                             replaced by a generic string)
 *   - `phase_transition`                  -> 'think'  (an orchestrator-level
 *                                             deliberation boundary, not a
 *                                             concrete tool call or a final
 *                                             output)
 *   - `agent_heartbeat`                   -> 'think'  (a liveness pulse
 *                                             during a silent SDK call — the
 *                                             agent is "thinking", not
 *                                             producing output or invoking a
 *                                             tool)
 *   - `brain-query`                       -> 'tool'   (a planner querying the
 *                                             brain index is, mechanically, a
 *                                             tool-shaped lookup)
 *   - `file_change` / `test_run`          -> 'tool'   (both are effects of a
 *                                             tool invocation — Edit/Write,
 *                                             or a test-runner command)
 *   - `log` with `metadata.kind` `thinking` or
 *     `reasoning`                         -> 'think'  (the agent's own words)
 *   - every other `log` (incl. spawn-suppressed, dispatch-failed
 *     markers)                            -> 'out'    (freeform narration —
 *                                             never filtered out of the
 *                                             mapped stream)
 *   - anything outside the 11-member union -> 'out'    (unrecognised — never
 *                                             crashes, never vanishes; the
 *                                             raw `event_type` stays visible
 *                                             both structurally, via
 *                                             `eventType`, and in `text`)
 */

import type { EventLogEntry } from './bridge-client.ts';

export type RunLogLine = {
  kind: 'think' | 'tool' | 'out';
  text: string;
  /** The RAW event_type this line was derived from — never dropped, even
   *  for a type outside the real 11-member union. */
  eventType: string;
  /** `started_at` of the event. */
  at?: string;
};

const TOOL_TYPES = new Set(['tool_use', 'brain-query', 'file_change', 'test_run']);
const THINK_TYPES = new Set(['iteration', 'phase_transition', 'agent_heartbeat']);

const THINKING_LOG_KINDS = new Set<unknown>(['thinking', 'reasoning']);

function kindFor(event: EventLogEntry): RunLogLine['kind'] {
  if (TOOL_TYPES.has(event.event_type)) return 'tool';
  if (THINK_TYPES.has(event.event_type)) return 'think';
  return event.event_type === 'log' && THINKING_LOG_KINDS.has(event.metadata?.['kind']) ? 'think' : 'out';
}

/** What a tool call was given, or how many calls a sampled row stands for. */
function toolDetail(event: EventLogEntry): string {
  const m = event.metadata ?? {};
  const counts = ([['coalesced_count', 'coalesced'], ['sampled_out_count', 'sampled out']] as const)
    .filter(([key]) => typeof m[key] === 'number' && m[key] !== 0)
    .map(([key, label]) => `${m[key]} ${label}`);
  const parts = typeof m['input_summary'] === 'string' && m['input_summary'] !== '' ? [m['input_summary'], ...counts] : counts;
  return parts.map((p) => ` · ${p}`).join('');
}

/** W7-B5 (agents-19): the structured failure reason a server-side marker
 *  records (`agent-dispatch.failed` → `metadata.error`; a classified failure
 *  → `reason` and `runner_error`) — previously UNREACHABLE from this
 *  renderer, so a failed run's only visible trace was the bare marker name.
 *  Appended verbatim to the line body whenever an event carries one. */
function metadataError(event: EventLogEntry): string | null {
  const found = ['error', 'reason', 'runner_error']
    .map((key) => event.metadata?.[key])
    .filter((v): v is string => typeof v === 'string' && v.length > 0);
  return found.length > 0 ? found.join(' — ') : null;
}

/** Row 206 follow-on (MEDIUM-9) — `errorEndMetadata` (`@forge/kernel`,
 *  every runner that terminates on a thrown error: `runAgent`/
 *  `runKindTurn`/`runFixTurn`) marks a crash `end`
 *  event `{ status: 'failed', error: '<Class>: <message>' }`. Checked by
 *  bare equality, not re-derived from `endMetaIndicatesFailure`
 *  (`@forge/flows`) — that predicate additionally reasons about per-WI
 *  cycle-level work-item counts this single-agent session/standalone
 *  renderer never sees, and `apps/studio` carries no `@forge/*` dependency
 *  at all (this file stays a pure mapper over the client-mirrored
 *  `EventLogEntry` shape — see the module header). */
function isFailedEnd(event: EventLogEntry): boolean {
  return event.metadata?.['status'] === 'failed';
}

/** Row 207 — an operator-stopped cycle attempt ends `{ status: 'stopped',
 *  error }` (`cycle.ts`): a stop the operator asked for, not a crash, and
 *  never a clean end either. */
function isStoppedEnd(event: EventLogEntry): boolean {
  return event.metadata?.['status'] === 'stopped';
}

function textFor(event: EventLogEntry): string {
  const detail = metadataError(event);
  switch (event.event_type) {
    case 'start':
      return `start · ${event.skill}`;
    case 'end': {
      const base = `end · ${event.skill}${typeof event.cost_usd === 'number' ? ` · $${event.cost_usd.toFixed(4)}` : ''}`;
      // A crashed run's end carries metadata.status 'failed': it reads FAILED,
      // with the error detail beside it when the end carries one, so a crash
      // never reads like a clean end.
      const marker = isFailedEnd(event) ? 'FAILED' : isStoppedEnd(event) ? 'STOPPED' : null;
      if (marker === null) return base;
      return detail !== null ? `${base} · ${marker} — ${detail}` : `${base} · ${marker}`;
    }
    case 'error': {
      // The real failure detail is never discarded — no "an error occurred"
      // placeholder even when `message` happens to be present.
      const base = event.message ? `error: ${event.message}` : `error (${event.skill})`;
      return detail !== null && detail !== event.message ? `${base} — ${detail}` : base;
    }
    default: {
      const base = `${event.message ?? `${event.event_type} (${event.skill})`}${event.event_type === 'tool_use' ? toolDetail(event) : ''}`;
      return detail !== null ? `${base} — ${detail}` : base;
    }
  }
}

/** Map one real orchestrator event onto the shared 3-kind display vocabulary. */
export function deriveLogLine(event: EventLogEntry): RunLogLine {
  return {
    kind: kindFor(event),
    text: textFor(event),
    eventType: event.event_type,
    at: event.started_at || undefined,
  };
}

/** The same line led by its station, for a log that shows every station's events together. */
export function deriveStationLogLine(event: EventLogEntry): RunLogLine {
  const line = deriveLogLine(event);
  return event.phase ? { ...line, text: `[${event.phase}] ${line.text}` } : line;
}

const ACTIVITY_LOG_KINDS = new Set<unknown>([...THINKING_LOG_KINDS, 'progress']);
const ACTIVITY_MAX_ROWS = 150;

/** What a live activity log shows of a run's events: each tool call, the
 *  agent's thinking, and a job's own progress lines; the newest 150. */
export function activityEvents(events: readonly EventLogEntry[]): EventLogEntry[] {
  return events
    .filter((e) => e.event_type === 'tool_use' || (e.event_type === 'log' && ACTIVITY_LOG_KINDS.has(e.metadata?.['kind'])))
    .slice(-ACTIVITY_MAX_ROWS);
}
