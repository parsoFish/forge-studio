/**
 * The agent-fix run status read — the wire shape and its parse, shared by
 * `getAgentFixStatus` (a per-finding fix-agent run, `readBrainFixState`
 * server-side) and `preflightFixStatus`.
 *
 * WHY THIS IS ITS OWN FILE. `studio-client.ts` is far over the 800-line cap
 * on a `file-size.json` exemption, and an exemption is a ceiling, not a
 * licence (see `studio-client-reset.ts`'s header for the same move).
 * `studio-client.ts` re-exports the type; the fetch stays there.
 */

import type { BridgeReadResult } from './bridge-result';

/** W7-FIX-A1 (A1-10): `'unknown'` is BOTH the bridge's own honest "no state
 *  recorded" (`ok:true`) AND the failed-read shape (`ok:false` + `error`, the
 *  bridge's text verbatim / "bridge unreachable (…)") — never a fabricated
 *  `'running'`. `agent-dispatch.ts`'s poll wrappers keep watching on `ok:false`
 *  (bounded), so a blip is a visible read failure, not a stopped run. */
export type AgentFixStatus = {
  ok: boolean;
  state: 'running' | 'cleared' | 'not-cleared' | 'failed' | 'unknown';
  cleared: boolean;
  /** Present only on a failed read (`ok:false`). */
  error?: string;
  /** On a failed read: the HTTP status iff the bridge ANSWERED (a 404 "no
   *  such run" is a definitive answer, not a blip); absent = transport. */
  status?: number;
};

export type AgentFixWire = { state?: string; cleared?: boolean };

export function parseAgentFixStatus(r: BridgeReadResult<AgentFixWire>): AgentFixStatus {
  if (!r.ok) return { ok: false, state: 'unknown', cleared: false, error: r.error, ...(r.status !== undefined ? { status: r.status } : {}) };
  return {
    ok: true,
    state: (r.data.state as AgentFixStatus['state']) ?? 'unknown',
    cleared: r.data.cleared === true,
  };
}
