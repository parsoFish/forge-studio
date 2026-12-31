/**
 * flow-runner.ts — Definition-driven DAG executor (SPEC §2).
 *
 * Walks a `FlowDefinition` in topological order and executes each node through
 * ONE port: `PhaseExecutor { run(nodeId, ctx) -> CycleOutcome }`
 * ([SPEC.md](../SPEC.md) §2 Station, `docs/roadmaps/1.0.md` §4 M2 Lane B). This
 * file imports no phase and no preflight; the executors, the injectable phase
 * set and the band registrations live in `packages/stations/phases/executor-table.ts`
 * and `executor-deps.ts`, and `apps/forge/tests/contract/flow-runner.port-conformance.test.ts`
 * asserts that this source keeps neither import.
 *
 * What the runner still owns, because none of it is a station:
 *   - topological order, node-kind resolution (`./flow-node-kind.ts`) and the
 *     per-node context it hands the port (`./flow-node-context.ts`);
 *   - the D-09 inbound-artifact guard, with the reflection-close exemption
 *     (that node's `verdict` is produced out of band by the human gate);
 *   - budgets and safety (SPEC §2): `costCeilingUsd` warns at 70% and stops
 *     at a CLEAN NODE BOUNDARY at 100%, never mid-write; per-node `wedgeKillMs`
 *     races a concurrent timer so a hung executor is killed even if it never
 *     returns; the rate-limit gate waits before a spawn and records `resetsAt`
 *     when an executor throws one;
 *   - early termination (R4-10-F2): when a node sets `terminateEarly` the walk
 *     STOPS, the manifest routes to `ready-for-review` through the injected
 *     `runClosure`, and NO PR is opened. That call is deliberately outside the
 *     node's try/catch, so a closure failure is never reclassified as the
 *     node's rate-limit error;
 *   - the `ProjectGate` port (SPEC.md §6) — declared here, threaded onto the
 *     node context, never imported;
 *   - `on: flow-complete` trigger dispatch and the synthetic architect events.
 *
 * The architect node is a marker: its PLAN gate is satisfied before the queue
 * picks the run up (the architect ran out-of-cycle via the UI), so the runner
 * emits the same synthetic start/end pair the hardcoded sequence emitted and
 * proceeds.
 */

import { resolve, basename, dirname } from 'node:path';
import { readFileSync } from 'node:fs';
import type { EventLogEntry, EventLogger } from '@forge/kernel';
import { type ClosureResult, type CycleInput, type CycleOutcome, type ReviewerOutcome } from './cycle-context.ts';
import type { FlowDefinition, FlowNode, AgentBudgets, AgentDefinition } from '@forge/contracts';
import { CostTracker, WedgeDetector, RateLimitGate, type CeilingSource } from './flow-budgets.ts';
// §15.43: all three were reached through `orchestrator/studio/registry.ts`,
// which only re-exports them. Imported from their real owners instead — every
// one is a strictly lower rank, so the carve-in costs no boundary row.
import { listArtifactTemplates } from '@forge/library';
import { listAgentDefinitions } from '@forge/agents';
import { normalizeProjectId } from '@forge/kernel';
import { resolveBandGuard } from '@forge/agents';
// §15.6: FORGE_ROOT via `@forge/agents` is a re-export detour —
// it type-checks and it is the wrong owner. Kernel is the owner.
import { FORGE_ROOT } from '@forge/kernel';
import { flowRoots, resolveIdAcrossRoots, skillRoots } from '@forge/kernel';
import { findFanOutViolations } from './flow-fanout.ts';
import { assertInboundArtifacts, type ArtifactContract } from './flow-artifacts.ts';
import { fireFlowTriggers } from './flow-trigger.ts';
import { stageFlowRunRequest } from './flow-run-requests.ts';
import { readOperatorStopRequest, OperatorStopError } from './operator-stop.ts';

import type { PhaseExecutor, ProjectGate } from '@forge/kernel';
import type { NodeExecContext, NodeRunState } from './flow-node-context.ts';
import { requireNodeKind, resolveNodeKind } from './flow-node-kind.ts';
import { hasWorkItemFiles } from './work-item.ts';

/**
 * `resolveNodeKind` moved to its own module in M2-B so the executor table can
 * read it without the runner importing a phase. It is re-exported here because
 * the runner uses it for the reflection-close artifact exemption and two pinned
 * golden tests import it from this path.
 */
export { resolveNodeKind };

// ---------------------------------------------------------------------------
// Public types
// ---------------------------------------------------------------------------


// ---------------------------------------------------------------------------
// Topological sort (Kahn's algorithm)
// ---------------------------------------------------------------------------

/**
 * Returns node ids in topological order over the flow's edges.
 * Preserves the original node declaration order for nodes at equal depth
 * (stable, deterministic).
 * Throws if the graph contains a cycle (validated by validateFlow, but
 * belt-and-suspenders here since the runner must never execute a cyclic graph).
 */
function topoSort(flow: FlowDefinition): string[] {
  const nodeIds = flow.nodes.map((n) => n.id);
  const inDegree = new Map<string, number>();
  const adj = new Map<string, string[]>();

  for (const id of nodeIds) {
    inDegree.set(id, 0);
    adj.set(id, []);
  }
  for (const edge of flow.edges) {
    adj.get(edge.from)!.push(edge.to);
    inDegree.set(edge.to, (inDegree.get(edge.to) ?? 0) + 1);
  }

  // Seeds: nodes with no incoming edges, in declaration order
  const queue: string[] = nodeIds.filter((id) => inDegree.get(id) === 0);
  const result: string[] = [];

  while (queue.length > 0) {
    const current = queue.shift()!;
    result.push(current);
    for (const neighbor of adj.get(current) ?? []) {
      const newDeg = (inDegree.get(neighbor) ?? 0) - 1;
      inDegree.set(neighbor, newDeg);
      if (newDeg === 0) queue.push(neighbor);
    }
  }

  if (result.length !== nodeIds.length) {
    throw new Error(`flow-runner: flow "${flow.id}" contains a cycle — cannot execute`);
  }

  return result;
}


/**
 * Stage C — flow-TRIGGER enqueue (declarative `flow.triggers[]`, `on: complete`,
 * fired on terminal success). Stages a CLAIMABLE flow-run request into
 * `_queue/flow-runs/` (carrying the source initiative), which the scheduler's
 * drain repoints at the target flow. Lives outside `_queue/pending/` so the
 * initiative claim never mis-reads it.
 *
 * NOTE (S7): the operator-driven "start development" path does NOT go through
 * here — it threads a real initiative + cycle_id via `enqueue-develop-run.ts`
 * (behind `POST /api/develop/start`). This path covers auto-chaining BETWEEN
 * flows. No seed flow declares an `on: complete` trigger today (reflect fires on
 * `merged`, via finalize-merged), so the drain has no live consumer yet.
 */
function defaultEnqueueFlowRun(
  flowId: string,
  opts: {
    origin: 'trigger';
    triggeredBy: string;
    sourceInitiativeId?: string;
    targetKind?: 'flow' | 'agent';
    projects?: string[];
    eventProject?: string;
  },
): void {
  stageFlowRunRequest({
    target: { kind: opts.targetKind ?? 'flow', ref: flowId },
    origin: opts.origin,
    triggeredBy: opts.triggeredBy,
    sourceInitiativeId: opts.sourceInitiativeId,
    // R2-08-F1: absent stays absent — never coerce `undefined` to `[]`.
    ...(opts.projects !== undefined ? { projects: opts.projects } : {}),
    ...(opts.eventProject !== undefined ? { eventProject: opts.eventProject } : {}),
  });
}


// ---------------------------------------------------------------------------
// runFlow
// ---------------------------------------------------------------------------

export type FlowRunArgs = {
  flow: FlowDefinition;
  input: CycleInput;
  logger: EventLogger;
  /**
   * The one port every station executes through (SPEC.md §2 Station,
   * `docs/roadmaps/1.0.md` §4 M2 Lane B). The runner imports no phase; the
   * caller supplies the table — `createPhaseExecutor()` in
   * `@forge/factory`'s `createPhaseExecutor()` builds the shipped one; `packages/flows/phase-wiring.ts` is the port it arrives through (D-32).
   */
  executor: PhaseExecutor<NodeExecContext>;
  /**
   * The project contract's preflight, injected (SPEC.md §6 Project). The runner
   * declares the port and never imports `packages/projects/preflight.ts`; the caller supplies
   * the implementation — `createProjectGate()` in
   * `@forge/factory`'s `createProjectGate()` builds the shipped one; it arrives through `packages/flows/phase-wiring.ts` (D-32).
   */
  projectGate: ProjectGate;
  /**
   * Cost-bearing events this cycle incurred BEFORE this call's own tracker
   * existed (spec §5 item 7, ruling 257): the architect (out-of-cycle), and,
   * on a cycle RE-ENTERED after the PLAN gate (bead forge-8vfn.8.1.5), every
   * phase that finished in an earlier entry — `cycle.ts`'s
   * `readPriorCycleCostEvents` supplies both. Declared as EVENTS so
   * `isAuthoritativeCostEvent` decides them like any other.
   */
  priorSpendEvents?: readonly EventLogEntry[];
  /**
   * Close the run when a node asks to terminate early (R4-10-F2). It is the
   * RUNNER's act, not a station's — the walk stops here — so it stays outside
   * the port and outside the node's try/catch, where a closure failure keeps
   * being classified as itself and never as the node's rate-limit error. The
   * runner imports no phase, so it is injected: `@forge/factory`'s
   * `defaultRunClosure` is the shipped one, injected through `phase-wiring.ts` (D-32).
   */
  runClosure: (
    input: CycleInput,
    logger: EventLogger,
    reviewerOutcome: ReviewerOutcome,
  ) => Promise<ClosureResult>;
  /**
   * Row 167 (ruling 1916): the re-entry rebase (see `runFlow`'s own doc,
   * below). Injected — never imported directly — for the SAME reason
   * `executor`/`projectGate`/`runClosure` are: it is resume machinery, not a
   * station, so it is not part of the `PhaseExecutor` port, and it needs the
   * SAME dependency a test (or a future factory) injects into the executor
   * table, not a second independent implementation. No default and no
   * fallback (CLAUDE.md) — `cycle.ts` binds the one real implementation
   * (`cycle-helpers.ts`'s `rebaseForResume`) directly; a caller that cannot
   * name it has no business resuming a cycle.
   */
  rebaseForResume: (input: CycleInput, logger: EventLogger) => void;
  /**
   * Stage a triggered flow run. Injectable because the trigger tests assert the
   * call, not its side effect on disk. It is NOT part of the phase set: staging
   * a request is the runner's own act, and the port carries phases only.
   */
  enqueueFlowRun?: typeof defaultEnqueueFlowRun;
  /**
   * Optional per-node agent budget overrides keyed by node id.
   * Used to supply wedgeKillMs for wedge detection without requiring a full
   * agent registry query inside the runner. Falls back to undefined (no
   * wedge detection) when absent.
   */
  nodeBudgets?: Map<string, AgentBudgets>;
  /**
   * Injectable rate-limit gate. Default: a fresh RateLimitGate (no wait).
   * Inject a shared gate across calls to preserve recorded resetsAt across retries.
   */
  rateLimitGate?: RateLimitGate;
  /**
   * Optional per-run cost ceiling (USD) that OVERRIDES the flow's own
   * `costCeilingUsd` for this run. Resolved by the caller (cycle.ts) from
   * `FORGE_COST_CEILING_USD` env ?? manifest `cost_ceiling_usd`. Absent =
   * fall back to `flow.costCeilingUsd`. Lets one initiative carry a higher
   * ceiling than the shared seed flow without mutating the flow file.
   */
  costCeilingUsd?: number;
  /** Which knob `costCeilingUsd` came from (bead forge-8vfn.6.10.23). */
  costCeilingSource?: CeilingSource;
};

// ---------------------------------------------------------------------------
// Budget helpers
// ---------------------------------------------------------------------------

/**
 * Wrap the logger so every emitted event is fed to the CostTracker. Passes
 * the WHOLE entry (not a bare cost_usd number) — M0-A Task 1: the tracker
 * needs to see every event, cost-bearing or not, to apply the event-cost.ts
 * restatement rule (a phase's first `iteration` event latches it, regardless
 * of that particular event's own cost_usd).
 */
function wrapLoggerForCost(logger: EventLogger, tracker: CostTracker): EventLogger {
  return {
    ...logger,
    emit(partial) {
      const entry = logger.emit(partial);
      tracker.noteEvent(entry);
      return entry;
    },
  };
}

/**
 * Wrap the logger so every emitted event feeds the WedgeDetector.
 * Heartbeat events advance the detector's heartbeat clock;
 * tool_use / file_change / test_run events reset the progress clock.
 */
function wrapLoggerForWedge(
  logger: EventLogger,
  detector: WedgeDetector,
  getNow: () => number,
): EventLogger {
  return {
    ...logger,
    emit(partial) {
      const entry = logger.emit(partial);
      const t = getNow();
      // Read event_type from the partial (the caller's input) so this wrapper
      // works with any EventLogger implementation, including test stubs that
      // only return { event_id } from emit().
      const et = partial.event_type;
      if (et === 'agent_heartbeat') {
        detector.onHeartbeat(t);
      } else if (et === 'tool_use' || et === 'file_change' || et === 'test_run') {
        detector.onToolProgress(t);
      }
      return entry;
    },
  };
}

/** True if an error message carries a rate-limit signature. */
function isRateLimitError(err: unknown): boolean {
  const msg = (err instanceof Error ? err.message : String(err)).toLowerCase();
  return (
    msg.includes('rate_limit') ||
    msg.includes('rate-limit') ||
    msg.includes('429') ||
    msg.includes('usage limit') ||
    msg.includes('overloaded')
  );
}

/**
 * Extract a resetsAt timestamp (ms) from a rate-limit error if the SDK
 * or error message carries one. Returns null when not parseable.
 *
 * The Claude SDK does not currently expose a structured resetsAt on
 * rate-limit errors — this function is the extension point for when it does.
 * For now it returns null (gate falls back to conservative backoff in callers).
 */
function extractResetsAt(_err: unknown): number | null {
  // TODO: when the Claude SDK surfaces resetsAt on RateLimitError, read it here.
  // For now, use a conservative 60s backoff so the gate still protects spawns.
  return Date.now() + 60_000;
}


// ---------------------------------------------------------------------------
// Edit-lock version seam (SPEC §2, M3-6 minimal)
// ---------------------------------------------------------------------------

/**
 * Synchronously re-read the flow version from disk using a lightweight regex.
 * Returns null when the path is unavailable or the version field cannot be parsed.
 * Exported for tests.
 */
export function readOnDiskFlowVersion(flowPath: string): number | null {
  try {
    const content = readFileSync(flowPath, 'utf8');
    const m = content.match(/^version:\s*(\d+)/m);
    if (!m) return null;
    const v = parseInt(m[1], 10);
    return isNaN(v) ? null : v;
  } catch {
    return null;
  }
}

/**
 * Check the on-disk flow version against the version the runner started with.
 * Emits a `flow.version-changed-during-run` warning when they differ.
 * Full edit-lock enforcement (refusing in-flight mutations) is M4.
 * Exported for tests.
 */
export function checkFlowVersionSeam(
  flow: FlowDefinition,
  startVersion: number,
  initiativeId: string,
  logger: EventLogger,
): void {
  if (!flow.path) return; // no path — test stub or seed flow
  const currentVersion = readOnDiskFlowVersion(flow.path);
  if (currentVersion === null) return; // unreadable — skip
  if (currentVersion !== startVersion) {
    logger.emit({
      initiative_id: initiativeId,
      phase: 'orchestrator',
      skill: 'flow-runner',
      event_type: 'log',
      input_refs: [flow.path],
      output_refs: [],
      message: 'flow.version-changed-during-run',
      metadata: {
        flow_id: flow.id,
        start_version: startVersion,
        current_version: currentVersion,
        note: 'M3 seam: full edit-lock enforcement is M4',
      },
    });
  }
}



// ---------------------------------------------------------------------------
// runFlow
// ---------------------------------------------------------------------------

/**
 * Row 167 (bead forge-8vfn.8.1.61, ruling 1916): the three `resumeFrom`
 * values that re-enter the develop flow directly, skipping past the
 * architect/PM pair that only ever run on `forge-architect`. `'plan'` (row
 * 157) is deliberately absent — that one re-enters `forge-architect`'s own
 * `pm` node, which still rebases itself (executor-table.ts's `execPm`).
 */
const RESUME_POINTS_INTO_DEVELOP: ReadonlySet<CycleInput['resumeFrom']> = new Set([
  'integrate', 'pr-open', 'develop', 'review',
]);

/**
 * forge-mfv5.1.37 (R39): does this run rebase its branch onto main once, at
 * entry, before the first node? Yes for a resume into the develop flow
 * (D-06), and yes for a run with no `resumeFrom` that reuses a preserved
 * branch — the Kickoff Start, whose branch was cut when the PM ran and may
 * predate a dependency's merge. One predicate, one `rebaseForResume`, one
 * rebase per entry. `'plan'` stays `execPm`'s own (row 157).
 */
export function rebasesAtEntry(input: Pick<CycleInput, 'resumeFrom' | 'reusesPreservedWorktree'>): boolean {
  if (input.resumeFrom === undefined) return input.reusesPreservedWorktree === true;
  return RESUME_POINTS_INTO_DEVELOP.has(input.resumeFrom);
}

/**
 * Walk the flow's nodes in topological order and execute each node.
 *
 * Threading: CycleInput is passed UNCHANGED to every executor — same object,
 * no mutation. Matches the contract of the hardcoded cycle.ts sequence.
 *
 * The caller (runCycle) must have already resolved resolveQualityGateCmd and
 * threaded inputWithGate — runFlow receives the already-resolved input (item 1).
 *
 * resumeFrom: Row 167 (ruling 1916) — a resume that re-enters the develop flow
 * ('integrate' D-06, 'pr-open' row 122, 'develop' D-20 fix loop) rebases
 * the preserved worktree onto current main EXACTLY ONCE here, before the first
 * node runs (`RESUME_POINTS_INTO_DEVELOP`, below). This is resume machinery,
 * not a phase's job — no node on the shipped `forge-develop` flow is the PM,
 * so a phase executor never saw these three resume points rebase anything.
 * `rebaseForResume` arrives on `FlowRunArgs` as an injected dependency (its
 * own field doc), never a direct import — the same seam the executor table
 * binds its own copy of `cycle-helpers.ts`'s `rebaseForResume` through, so a
 * test that injects a mock rebase sees it here too. A failed rebase throws,
 * having already emitted the `cycle.resume-needs-rebase` event
 * `classifyCycleFailure` classifies as `terminal` — the SAME classified-
 * failure path `'plan'`'s rebase (still inside `execPm`, unchanged) has
 * always gone through. The manifest's own `resume_from` is never touched
 * here, so a later requeue still targets the same point once the conflict is
 * resolved by hand.
 *
 * With `input.resumeFrom === 'integrate'`, the dev node then runs but
 * self-no-ops the per-WI work (toRun=[], still emitting its start/end
 * {resumed:true} events so the dev hex resolves complete), and the
 * `integrate` node (declared `resumable`) is the resume target — the DAG walk
 * re-enters the post-develop band (integrate → adversarial-review → verdict)
 * against the preserved (now rebased) branch without rebuilding any WI.
 *
 * Row 122 (bead forge-8vfn.8.1.55): `input.resumeFrom === 'pr-open'` is a
 * narrower resume for the SAME kind of environment failure, classified
 * specifically at the review node's PR-open call — dev self-no-ops exactly as
 * above, and `execIntegrate`/`execAdversarialReview` ALSO self-no-op (a
 * `flow-runner.*-skipped-resume` log event each, no re-derivation), so the
 * `review` node (openPrInline + runClosure) is the only node that actually
 * runs, against the demo bundle / PR description / review-findings the prior
 * attempt already produced.
 *
 * Returns enough for runCycle to build the full CycleResult.
 */
export async function runFlow({
  flow,
  input: rawInput,
  logger,
  executor,
  projectGate,
  runClosure,
  rebaseForResume,
  enqueueFlowRun = defaultEnqueueFlowRun,
  nodeBudgets,
  rateLimitGate: injectedGate,
  costCeilingUsd,
  costCeilingSource,
  priorSpendEvents,
}: FlowRunArgs): Promise<{
  cycleOutcome: CycleOutcome;
  reflectionStatus: string;
  lintStatus: string;
}> {

  // G6: fan-out truth — a node declaring `fanOut` must be fed by an inbound
  // edge carrying a matching artifact (an entry node, having no inbound edges
  // at all, can never satisfy this). `forge studio lint` already rejects this
  // shape at authoring time via the SAME predicate (findFanOutViolations);
  // this is belt-and-suspenders here since the runner must never execute a
  // flow with an illegal fanOut — fail fast, before any node runs, not
  // mid-run.
  const fanOutViolations = findFanOutViolations(flow);
  if (fanOutViolations.length > 0) {
    const detail = fanOutViolations
      .map((v) => `"${v.nodeId}" declares fanOut:"${v.fanOut}" with no inbound edge carrying that artifact`)
      .join('; ');
    throw new Error(`flow-runner: flow "${flow.id}" has an illegal fanOut — ${detail} (see \`forge studio lint\`)`);
  }

  // M3-3: Budget setup — additive, no-ops when ceiling is 0/absent.
  // Per-run override (cycle.ts resolves FORGE_COST_CEILING_USD ?? manifest
  // cost_ceiling_usd) wins over the flow's own ceiling when provided.
  const costTracker = new CostTracker({
    ceilingUsd: costCeilingUsd ?? flow.costCeilingUsd ?? 0,
    // Falling through to the flow's own ceiling means the FLOW bounds this run.
    ceilingSource: costCeilingUsd !== undefined ? (costCeilingSource ?? 'none') : (flow.costCeilingUsd !== undefined ? 'flow' : 'none'),
    initiativeId: rawInput.initiativeId,
    logger,
  });
  // Seed the tracker with spend from before it existed (see `priorSpendEvents`).
  // Through `noteEvent`, so the authoritative rule and the per-bucket
  // attribution apply as to any node's event — never by adding to a total.
  for (const entry of priorSpendEvents ?? []) costTracker.noteEvent(entry);

  const rateLimitGate = injectedGate ?? new RateLimitGate();

  // M0-A Task 1: give the dev-loop node a way to consult the ceiling at a
  // WORK-ITEM boundary — before a WI's worktree is created — instead of only
  // at the next clean NODE boundary (costTracker.checkCeiling, below). Build
  // this ONCE, here: CycleInput is threaded UNCHANGED to every executor (see
  // the threading note above `runFlow`), so this shadows the destructured
  // `rawInput` with a single augmented object rather than mutating it
  // in place or rebuilding it per node.
  // D-11 amendment (M7 row 150, ruling 1774): the operator-stop flag file is
  // a SECOND trigger on this SAME clean-boundary halt, checked at the identical
  // two boundaries as the cost ceiling (here, and at the node boundary below).
  // `inFlightDir` is `dirname(rawInput.manifestPath)` — while a cycle RUNS, its
  // manifest always sits in `_queue/in-flight/` (`scheduler-run-one.ts`'s
  // `claim()` hands `runCycle` exactly that path), which is also where the
  // bridge's stop route writes the flag. Non-destructive, existence-only read.
  const inFlightDir = dirname(rawInput.manifestPath);
  const checkOperatorStop = () => readOperatorStopRequest(inFlightDir, rawInput.initiativeId);

  const input: CycleInput = {
    ...rawInput,
    shouldStopBeforeWorkItem: (workItemId: string) => {
      const costReason = costTracker.stopReasonBeforeNextWorkItem(workItemId);
      if (costReason !== null) return costReason;
      return checkOperatorStop() ? new OperatorStopError().message : null;
    },
    operatorStopRequested: () => checkOperatorStop() !== null,
    // M7-A: the SAME tracker's live remaining-budget reading (field doc above).
    remainingCostBudgetUsd: () => costTracker.remainingUsd,
    // Operator ruling 97 (seam F6 half 2): THIS flow's own declared review
    // lenses narrowing, read once off the already-loaded `flow` — never
    // re-read by the review band itself (field doc on CycleInput).
    flowReview: flow.review ? { flowId: flow.id, lenses: flow.review.lenses } : undefined,
  };

  const order = topoSort(flow);
  const nodeById = new Map<string, FlowNode>(flow.nodes.map((n) => [n.id, n]));

  // Wrap the logger once for cost tracking. Node-level wedge wrapping happens
  // per-node below so each node gets a fresh WedgeDetector.
  const costLogger = wrapLoggerForCost(logger, costTracker);

  // Row 167 (ruling 1916) + forge-mfv5.1.37: entry rebase, ONCE, before the
  // first node runs — a resume into develop or a Start on a preserved branch
  // (`rebasesAtEntry`; see this function's own doc above). A failed rebase throws here — before
  // any node's try/catch, so it is never reclassified as a node's own error —
  // and `rebaseForResume` has already emitted the classified `cycle.resume-
  // needs-rebase` event the caller's `classifyCycleFailure` reads.
  if (rebasesAtEntry(input)) {
    rebaseForResume(input, costLogger);
  }

  // Track outcome state — mirrors cycle.ts. 'failed' never appears here:
  // failures throw and are caught by runCycle's outer try/catch.
  const state: NodeRunState = {
    cycleOutcome: 'ready-for-review',
    reflectionStatus: 'skipped',
    lintStatus: 'skipped',
    reviewerOutcome: 'ready-for-review',
    closure: null,
    terminateEarly: false,
  };

  // D-09 runtime artifact contracts — built once per run (7 small files; an
  // absent template dir → empty map → the guard no-ops).
  const artifactTemplates = new Map<string, ArtifactContract>(
    listArtifactTemplates(FORGE_ROOT).map((t) => [t.id, { id: t.id, kind: t.kind, schema: t.schema }]),
  );

  // R2-01-F2: the run's agent roster, built once per run (cheap — a handful
  // of skill dirs). Node-kind resolution reads this map, never a slug table.
  const agents = new Map<string, AgentDefinition>(
    listAgentDefinitions(skillRoots(FORGE_ROOT)).map((a) => [a.slug, a]),
  );

  // Every node must resolve before the first one runs, so a flow that cannot
  // finish spends nothing.
  for (const node of flow.nodes) requireNodeKind(flow.id, node, agents);

  for (const nodeId of order) {
    const node = nodeById.get(nodeId);
    if (!node) continue; // defensive

    const kind = requireNodeKind(flow.id, node, agents);

    // M3-3: Rate-limit gate — before every node spawn, wait if a prior
    // rate-limit recorded a resetsAt. No-op when nothing is recorded.
    await rateLimitGate.waitIfNeeded();

    // M3-6 edit-lock version seam: check at each node boundary whether the
    // on-disk flow version has changed since claim time. Logs a warning;
    // full enforcement is M4.
    checkFlowVersionSeam(flow, flow.version, input.initiativeId, costLogger);

    // M3-3: Per-node wedge detector. Each node gets a fresh detector so the
    // clock starts from the first event seen within that node's execution.
    const nodeBudget = nodeBudgets?.get(nodeId);
    const wedgeDetector = new WedgeDetector({
      wedgeKillMs: nodeBudget?.wedgeKillMs,
      nodeId,
    });
    // Wrap costLogger with wedge tracking for this node's execution.
    const nodeLogger = wrapLoggerForWedge(costLogger, wedgeDetector, () => Date.now());

    const inboundArtifacts = flow.edges.filter((e) => e.to === nodeId).map((e) => e.artifact);

    const ctx: NodeExecContext = {
      node,
      nodeId,
      kind,
      projectGate,
      input,
      nodeLogger,
      costLogger,
      wedgeDetector,
      nodeBudget,
      state,
      agents,
      inboundArtifacts,
    };

    // D-09: assert the node's inbound artifacts exist before it runs. The
    // reflect node (the agent carrying the reflection-close band, SPEC §1) is
    // exempt — its inbound `verdict` is produced by the human review gate
    // (async in unattended mode); verdict.json is persisted at the decision
    // point, not by a producing node. A dry run produces no real artifacts,
    // so enforcement is skipped there.
    const nodeDefForExemption = node.agent ? agents.get(node.agent) : undefined;
    const isReflectionCloseNode =
      kind === 'agent' &&
      nodeDefForExemption !== undefined &&
      resolveBandGuard(nodeDefForExemption) === 'reflection-close';
    if (!isReflectionCloseNode && !input.dryRun) {
      assertInboundArtifacts({
        flow,
        nodeId,
        input,
        forgeRoot: FORGE_ROOT,
        templates: artifactTemplates,
        onMissing: (detail) =>
          nodeLogger.emit({
            initiative_id: input.initiativeId,
            phase: 'orchestrator',
            skill: 'flow-runner',
            event_type: 'error',
            input_refs: [],
            output_refs: [],
            message: 'flow-runner.artifact-missing',
            metadata: detail,
          }),
      });
    }

    try {
      // The port, and nothing else. The runner does not know which phase this
      // node is — only that the injected executor runs it and reports the run's
      // outcome as of this node (SPEC.md §2 Station).
      state.cycleOutcome = await executor.run(nodeId, ctx);
    } catch (err) {
      // M3-3: Rate-limit recording — if the executor threw a rate-limit error,
      // record the resetsAt so the next spawn will wait. Then rethrow so the
      // scheduler's auto-retry machinery handles the actual retry.
      if (isRateLimitError(err)) {
        const resetsAt = extractResetsAt(err);
        if (resetsAt !== null) rateLimitGate.recordRateLimit(resetsAt);
      }
      throw err;
    }

    // R4-10-F2: a node (execIntegrate, on a red merge-boundary full-suite gate)
    // requested early termination — the branch is not shippable, so STOP the
    // DAG walk (no integrate/adversarial/verdict, no PR) and route the manifest to
    // ready-for-review via closure. The gate-fix WIs it compiled make the drain
    // re-enter resume_from:'develop'; only a green baseline ever reaches openPr.
    // R4-10-F2: a node (execIntegrate on a red merge-boundary gate, execOnboardPreflight
    // on a red contract) asked to terminate. The branch is not shippable, so STOP
    // the walk (no integrate, no adversarial review, no verdict, NO PR) and route the
    // manifest to ready-for-review via closure. One branch, run once, outside the
    // node's try: the walk ends here, so nothing can call it twice.
    if (state.terminateEarly) {
      state.reviewerOutcome = 'ready-for-review';
      const closure = await runClosure(input, nodeLogger, 'ready-for-review');
      state.closure = closure;
      state.cycleOutcome = closure.outcome;
      break;
    }

    // M3-3: Cost-ceiling check — at every clean node boundary (after the node
    // completes, before the next spawns). Never mid-write.
    //
    // Peek at the NEXT node id so we can report it in the stop event metadata.
    const currentIdx = order.indexOf(nodeId);
    const nextNodeId = currentIdx >= 0 ? (order[currentIdx + 1] ?? null) : null;
    costTracker.checkCeiling({ throw: true, nextNodeId: nextNodeId ?? undefined });

    // D-11 amendment (ruling 1774): the operator-stop flag, checked at the
    // SAME clean node boundary — never mid-write, same as the ceiling above.
    if (checkOperatorStop()) {
      nodeLogger.emit({
        initiative_id: input.initiativeId,
        phase: 'orchestrator',
        skill: 'flow-budgets',
        event_type: 'log',
        input_refs: [],
        output_refs: [],
        message: 'flow.operator-stop',
        metadata: { stoppedBeforeNode: nextNodeId ?? null },
      });
      throw new OperatorStopError();
    }
  }

  // Fire `on: flow-complete` triggers on terminal SUCCESS only — failures exit
  // via throw before reaching here, and forge-8vfn.5.20 closes the THIRD way
  // out: `state.terminateEarly` (execDemo on a red merge-boundary gate,
  // execOnboardPreflight on a red contract) breaks the walk above and routes
  // the manifest to `ready-for-review` via `runClosure` — a parked, unshippable
  // branch, not a completed one. Firing here would stage a downstream run
  // against exactly that branch. Through the generic declaration-driven path.
  // `on: merged` triggers — e.g. forge-develop's reflect trigger — are NOT
  // fired here regardless: the develop flow terminates at `ready-for-review`
  // (PR open), before the operator merges, so finalize-merged fires those
  // post-merge.
  if (!state.terminateEarly) await fireFlowTriggers(flow, 'flow-complete', {
    onFire: (trigger) => {
      logger.emit({
        initiative_id: input.initiativeId,
        phase: 'orchestrator',
        skill: 'flow-runner',
        event_type: 'log',
        input_refs: [],
        output_refs: [],
        message: 'flow-runner.trigger-firing',
        metadata: { on: trigger.on, target: trigger.target, source_flow: flow.id },
      });
    },
    dispatch: (trigger) => {
      // R2-08-F1 (D-10 amendment; N2, round-4 correction): carry the
      // trigger's own `projects:` declaration + a resolved `eventProject`
      // onto EVERY staged request UNCONDITIONALLY — including `projects: []`.
      // `drainFlowRunRequests` is the ONE enforcement point (rule 2); a
      // fire-time filter made its `skipped-out-of-scope` status unreachable
      // for this kind and turned an out-of-scope event into a silent drop —
      // no staged file, no notify, no result row — forbidden by rule 3.
      // `eventProject` is normalized via the SAME `normalizeProjectId`
      // `discoverProjects` uses (N1, round-4): a raw `basename()` diverges
      // from the normalized ids `forge studio lint` validates `projects:`
      // against, so a project directory like `My_Project` would lint-validate
      // fine but never dispatch-match.
      const eventProject = normalizeProjectId(basename(input.projectRepoPath));
      enqueueFlowRun(trigger.target.ref, {
        origin: 'trigger',
        triggeredBy: flow.id,
        sourceInitiativeId: input.initiativeId,
        targetKind: trigger.target.kind,
        ...(trigger.projects !== undefined ? { projects: trigger.projects } : {}),
        eventProject,
      });
    },
  });

  // Bead forge-mfv5.1.25: no closure ran, the walk did not stop early, and the
  // run left work items (the same evidence `enqueue-flow-run.ts` reads) — a
  // decomposition-only flow parks at the Kickoff gate, not a review.
  const awaitingKickoff = state.closure === null && !state.terminateEarly
    && hasWorkItemFiles(resolve(input.worktreePath, '.forge', 'work-items'));
  return {
    cycleOutcome: awaitingKickoff ? 'awaiting-kickoff' : state.cycleOutcome,
    reflectionStatus: state.reflectionStatus,
    lintStatus: state.lintStatus,
  };
}

// ---------------------------------------------------------------------------
// Convenience: resolve a flow.yaml path by id
// ---------------------------------------------------------------------------

/**
 * Resolve a flow's `flow.yaml` path by id, searching every flow root (SEAM
 * F1) — `studio/flows/` first, then every `packages/<pkg>/flows/`. S8/DEC-3:
 * still no FLOW fallback — an id absent everywhere resolves to the
 * conventional `studio/flows/<id>/flow.yaml` (a clear downstream ENOENT).
 * THROWS, naming both paths, if the id resolves under more than one root.
 */
export function flowPathForId(flowId: string, forgeRoot: string = FORGE_ROOT): string {
  const roots = flowRoots(forgeRoot);
  // Bead 5.53's class, in production: a hand-counted `'..'` chain is correct
  // only at the depth the file happens to sit at, and this file just moved.
  // Anchored on kernel's FORGE_ROOT (via flowRoots[0]) so the next move
  // cannot break it.
  return resolveIdAcrossRoots(roots, flowId, ['flow.yaml'])?.path ?? resolve(roots[0], flowId, 'flow.yaml');
}
