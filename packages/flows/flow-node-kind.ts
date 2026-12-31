/**
 * Node-kind resolution — which executor shape a flow node resolves to.
 *
 * Beside the runner rather than inside it, so BOTH the runner (for the
 * reflection-close artifact exemption) and the factory-side executor table read
 * it without either importing the other (`docs/roadmaps/1.0.md` §4 M2 Lane B).
 * It imports no phase.
 */

import type { FlowNode, AgentDefinition } from '@forge/contracts';

export type NodeKind =
  | 'architect'   // has gate:'plan' — pre-satisfied, emit synthetic events
  | 'review'      // has gate:'verdict' — openPrInline + runClosure
  | 'agent';      // agent def exists — generic path (R2-01-F2); SPEC §1 declared dispatch: a band guard (wi-contract / reflection-close) or loopStrategy:'ralph' routes to its orchestrator band inside execAgent

/**
 * Gate id → node kind. A gate ALWAYS wins over the agent field (the architect
 * node carries both agent:'architect' and gate:'plan' and must classify as
 * 'architect'). Extend by adding a row — no control-flow edit.
 *
 * `contract: 'agent'` (R4-18; the OOTB onboard flow wrapper was retired in
 * W7-C1 — this stays authorable vocabulary): an onboard-shaped flow's
 * `contract-check` node carries BOTH `gate:'contract'` and `agent:'contract-check'` (SPEC §1
 * declared dispatch — no privileged executor enum). Mapping the gate id to
 * the ordinary `'agent'` kind does two things at once: it declares `contract`
 * as known gate vocabulary (so `resolveNodeKind` never falls through to
 * `null` for it), AND it routes the node through the SAME `execAgent` →
 * band-guard dispatch every other declared-dispatch node uses — so a
 * `{gate:'contract'}` node that lost its `agent:` field fails LOUD via
 * execAgent's "no agent definition" throw.
 */
const GATE_KIND: Readonly<Record<string, NodeKind>> = {
  plan: 'architect',
  verdict: 'review',
  contract: 'agent',
};

/**
 * Resolve a node's kind: its gate through GATE_KIND, else its agent, which must
 * be in the roster. `null` means nothing can execute the node (no gate row and
 * no agent the roster holds). The builder save path reads that as "no launch
 * surface to derive" (`packages/flows/studio/flow-kickoff.ts`), so this does not
 * throw; the runner goes through `requireNodeKind`.
 */
export function resolveNodeKind(node: FlowNode, agents: ReadonlyMap<string, AgentDefinition>): NodeKind | null {
  if (node.gate && GATE_KIND[node.gate]) return GATE_KIND[node.gate];
  return node.agent && agents.has(node.agent) ? 'agent' : null;
}

/** The runner's form: a node nothing can execute is an error that names it. */
export function requireNodeKind(flowId: string, node: FlowNode, agents: ReadonlyMap<string, AgentDefinition>): NodeKind {
  const kind = resolveNodeKind(node, agents);
  if (kind !== null) return kind;
  const missing = node.agent ? `agent "${node.agent}", which is not in the roster` : (node.gate ? `no agent, and gate "${node.gate}" has no executor` : 'neither an agent nor a gate');
  throw new Error(`flow-runner: flow "${flowId}" cannot run — node "${node.id}" names ${missing} (see \`forge studio lint\`)`);
}
