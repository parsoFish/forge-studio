/**
 * RuntimeAdapter interface — the named contract formalising the two existing
 * injectable seams in the Ralph loop:
 *
 *   QueryFn          (packages/agents/ralph/claude-agent.ts:22) — the raw SDK-call boundary.
 *   AgentInvocation  (packages/agents/ralph/runner.ts:133)      — one Ralph iteration.
 *
 * M6-1 (SPEC §1): extraction, not redesign. The Claude adapter wraps
 * createClaudeAgent + sdkQuery and is the reference implementation.
 *
 * Re-exports the canonical contract types so adapter authors import from here,
 * not from the underlying implementation files.
 */

export type { AgentInvocation, AgentIterationInfo } from '../ralph/runner.ts';
export type { QueryFn, ClaudeAgentOptions } from '../ralph/claude-agent.ts';

import type { AgentInvocation } from '../ralph/runner.ts';
import type { QueryFn, ClaudeAgentOptions } from '../ralph/claude-agent.ts';

/**
 * The options an adapter's `createAgent` accepts. Starts as the full
 * ClaudeAgentOptions superset — a real second adapter implements the subset it
 * supports and documents any unsupported fields.
 *
 * R2-03-F4 — `externalSignal` (the fanout node's wedge-kill, chained so an
 * in-flight per-item subprocess is actually cancelled) is honoured by the
 * `claude` adapter. The conformance suite does not assert cancellation, so a
 * new adapter must wire it itself or document that a wedge-kill leaves its
 * in-flight iteration running (the SPEC §2 "no zombie work" guarantee).
 */
export type AdapterAgentOptions = ClaudeAgentOptions;

/**
 * RuntimeAdapter — the pluggable SDK seam (SPEC §1).
 *
 * Every adapter must satisfy this interface. The conformance suite
 * (packages/agents/_adapters/conformance.ts, M6-2) is the admission gate.
 *
 * Fields:
 *   id          — sdk id registered in the catalog (today: 'claude').
 *   available   — whether the underlying SDK/dep is present and usable.
 *   createAgent — returns the Ralph-runner callable (AgentInvocation).
 *   query       — the raw SDK-call boundary used by direct-stream phases
 *                 (PM / reflector / architect inject this as QueryFn).
 */
export type RuntimeAdapter = {
  id: string;
  available: boolean;
  createAgent(opts: AdapterAgentOptions): AgentInvocation;
  query: QueryFn;
};
