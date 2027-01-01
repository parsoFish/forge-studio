/**
 * The injectable phase set behind the `PhaseExecutor` port, and the real
 * implementations it defaults to.
 *
 * Every import of a phase module lives in this file and its sibling
 * `executor-table.ts`; `@forge/flows/flow-runner.ts` has none — that IS the
 * port (`docs/roadmaps/1.0.md` §4 M2 Lane B, SPEC.md §2 Station). F3 (operator
 * ruling, items 81/83) moved both files, and every phase they wire, to
 * `@forge/stations` — the platform's execution machinery, independent of
 * `@forge/factory` (the develop/plan example).
 */

import { basename, join } from 'node:path';
import { readFileSync } from 'node:fs';
import type { EventLogger } from '@forge/kernel';
import { parseManifest } from '@forge/flows';
import { runPreflight } from '@forge/projects';
import { FORGE_ROOT } from '@forge/kernel';
import type { AgentDefinition } from '@forge/contracts';
import type { ProjectGate } from '@forge/kernel';
import { type ClosureResult, type CycleInput, type ReviewerOutcome } from '@forge/flows';
import { runProjectManager as realRunProjectManager } from './project-manager.ts';
import { requireCycleId } from './cycle-id.ts';
import type { DemoPlannerPort } from '../demo-planner-port.ts';
import { runDeveloperLoop as realRunDeveloperLoop, emitDeliverySummary } from './developer-loop.ts';
import { runIntegrateBand, type IntegrateResult } from './integrate.ts';
import { runAdversarialReview as realRunAdversarialReview, type AdversarialReviewResult } from './adversarial-review.ts';
import { requireClassProfiles, type ClassProfilePort } from '../class-profile-port.ts';
import { changedMarkdownFiles, runClassMergeBoundary } from './merge-boundary.ts';
import { runDocsGate } from '../gates/docs-gate.ts';
import { runClosure, promoteMergedToDone } from '@forge/flows';
import { runReflector } from './reflector.ts';
import { openPrInline, assertNonEmptyDelivery, commitDevLoopBoundary, enforceDevLoopCloseInvariant, enforceFinalCiGate, runMergeBoundaryGate, rebaseForResume, type MergeGateEvidence, type MergeGateResult } from '@forge/flows';


/**
 * Injectable executor set for testability. Every field defaults to the real
 * implementation. Tests supply spies so the DAG walk can be asserted without
 * touching the filesystem or spawning agents.
 */
export type FlowRunnerDeps = {
  /** `def` (seam F4): the executing node's own def, never a hardcoded canonical slug. */
  runProjectManager: (input: CycleInput, logger: EventLogger, def: AgentDefinition) => Promise<void>;

  /** `def` — see `runProjectManager`'s doc; here for the ralph dev-loop. */
  runDeveloperLoop: (
    input: CycleInput,
    logger: EventLogger,
    def: AgentDefinition,
  ) => Promise<void>;

  /**
   * The integrate band (spec §5 item 4): derive the demo bundle and the PR body
   * from the acceptance criteria, the gate evidence and the diff, render, and
   * capture where the class says so. Wrapped by execIntegrate, which runs the
   * close-contract gates before it and hands it their evidence. Synchronous by
   * construction — it waits on no model.
   */
  runIntegrate: (
    input: CycleInput,
    logger: EventLogger,
    gateEvidence: readonly MergeGateEvidence[],
    def: AgentDefinition,
  ) => IntegrateResult | Promise<IntegrateResult>;

  /**
   * R4-10-F1 review node: the R4-08 adversarial-review pipeline (assemble the
   * diff, critique, persist the `review-findings` artifact for the verdict
   * gate). Wrapped by execAdversarialReview. `def` — see
   * `runProjectManager`'s doc.
   */
  runAdversarialReview: (
    input: CycleInput,
    logger: EventLogger,
    def: AgentDefinition,
  ) => Promise<AdversarialReviewResult>;

  /**
   * Branch delivery ground-truth (commits-ahead / files-changed / insertions),
   * emitted as the reflector's `dev-loop.delivered` grounding event and fed to
   * `assertNonEmptyDelivery`. Formerly returned by the unifier phase; the demo
   * node computes it now (execIntegrate). Injectable so hermetic tests need no git.
   */
  computeDeliveryStats: (
    input: CycleInput,
    logger: EventLogger,
  ) => { commitsAhead: number; filesChanged: number; insertions: number };

  /**
   * R4-10-F2 merge-boundary full-suite gate: runs testProcess.local (the
   * relocated composedUnifierGate.initiative_gate — the full suite, unscoped) +
   * testProcess.ci on the integrated branch tip, and RETURNS the verdict (never
   * throws) so execIntegrate can drive the bounded gate-fix loop. Injectable so
   * hermetic tests need no real suite run.
   */
  runMergeBoundaryGate: (input: CycleInput, logger: EventLogger) => MergeGateResult;

  openPrInline: (input: CycleInput, logger: EventLogger) => Promise<ReviewerOutcome>;

  runClosure: (
    input: CycleInput,
    logger: EventLogger,
    reviewerOutcome: ReviewerOutcome,
  ) => Promise<ClosureResult>;

  /** `def` — see `runProjectManager`'s doc. */
  runReflector: (
    input: CycleInput,
    logger: EventLogger,
    def: AgentDefinition,
  ) => Promise<{ reflection_status: string; lint_status: string }>;

  /**
   * R4-11-F1 — the second terminal move of a confirmed merge: promotes the
   * manifest `merged/ → done/`. `packages/flows/finalize-merged.ts` is the
   * production caller for the normal (deferred) merge-confirmation path; a
   * flow that combines a review node with a downstream reflect node in ONE
   * DAG pass (the retired forge-cycle monolith shape, kept as a generic
   * DAG-engine fixture) needs this call too — finalize-merged.ts only scans
   * `ready-for-review/`, and closure's own terminal move already left this
   * manifest sitting in `merged/`, not there. `phases/closure.ts` remains
   * the single terminal-move authority (this is that same function, not a
   * duplicate); injectable so tests needn't touch the fs.
   */
  promoteMergedToDone: (input: CycleInput, logger: EventLogger, parentEventId?: string) => void;

  /**
   * Dev-loop close contract helpers. Injected for testability (tests supply
   * no-ops; production uses the real implementations from cycle.ts).
   */
  commitDevLoopBoundary: (worktreePath: string, logger: EventLogger, initiativeId: string) => void;
  enforceDevLoopCloseInvariant: (worktreePath: string, logger: EventLogger, initiativeId: string) => void;
  assertNonEmptyDelivery: (
    outcome: { commitsAhead: number; filesChanged: number; insertions: number },
    initiativeId: string,
    worktreePath: string,
    logger: EventLogger,
  ) => void;
  enforceFinalCiGate: (input: CycleInput, logger: EventLogger) => void;

  /**
   * Resume rebase: preserving .forge scratch dirs, rebase the preserved branch
   * onto main. Returns the rebase result object.
   */
  rebaseForResume: (
    input: CycleInput,
    logger: EventLogger,
  ) => void;

};


/** Best-effort manifest `cost_budget_usd` read (resolves a def's declared
 *  share cap; a fixture/dry manifest simply yields undefined → flat floor). */
function readCostBudgetUsd(input: CycleInput): number | undefined {
  try {
    return parseManifest(readFileSync(input.manifestPath, 'utf8')).cost_budget_usd;
  } catch {
    return undefined;
  }
}

/**
 * A1 (handoff, agents s4): this was `resolve('_logs')` at the two call sites
 * below — relative to the PROCESS's cwd, so a cycle started from anywhere but
 * the repo root wrote its demo and review evidence into a `_logs` tree beside
 * whatever directory the operator happened to be in, and every later reader
 * looked in the checkout and found nothing. Same class as 5.37.
 *
 * `FORGE_ROOT` resolves from this module's own dirname, so it is the checkout
 * whatever the cwd. Named once here rather than inlined twice: two call sites
 * computing the same path independently is how the first one drifted.
 * `executor-deps-logs-root.test.ts` pins it from a child process with a
 * different cwd, which is the only vantage point that can tell the two
 * implementations apart.
 */
export const DEFAULT_LOGS_ROOT = join(FORGE_ROOT, '_logs');

/**
 * The real dep set, closed over the ONE port (operator ruling, items 81/83):
 * `classProfiles` is threaded to every band that reads the class table, so a
 * caller with no factory installed still gets a working executor — a band
 * that actually needs a profile refuses BY NAME (`requireClassProfiles`)
 * rather than this file silently picking a default. A function, not a module-
 * level constant, because the port is per-`createPhaseExecutor()` call, not
 * per-process: two callers in the same process (a live bridge and a test) may
 * bind different tables, or none.
 */
export function buildDefaultDeps(classProfiles?: ClassProfilePort, demoPlanner?: DemoPlannerPort): FlowRunnerDeps {
  return {
    // Thread the executing node's own agent def (seam F4) into real phase
    // functions.
    runProjectManager: (input, logger, def) =>
      realRunProjectManager(input, logger, { classProfiles, agentDef: def }),
    runDeveloperLoop: (input, logger, def) =>
      realRunDeveloperLoop(input, logger, def, classProfiles),
    runIntegrate: (input, logger, gateEvidence, def) =>
      runIntegrateBand(
        {
          initiativeId: input.initiativeId,
          worktreePath: input.worktreePath,
          manifestPath: input.manifestPath,
          projectRepoPath: input.projectRepoPath,
          // cycleId is read only when the planner actually runs, so a class that captures no checkpoints never needs one.
          ...(demoPlanner ? { planner: { port: demoPlanner, def, get cycleId() { return requireCycleId(input, 'runIntegrate'); } } } : {}),
        },
        logger,
        gateEvidence,
        classProfiles,
      ),
    runAdversarialReview: (input, logger, def) =>
      realRunAdversarialReview(
        {
          initiativeId: input.initiativeId,
          worktreePath: input.worktreePath,
          cycleId: requireCycleId(input, 'runAdversarialReview'),
          logsRoot: DEFAULT_LOGS_ROOT,
          costBudgetUsd: readCostBudgetUsd(input),
          projectName: basename(input.projectRepoPath),
          changeClass: requireClassProfiles(classProfiles, 'adversarial-review').readChangeClass(input.manifestPath),
          forgeRoot: FORGE_ROOT,
          // Seam F6 half 2 (operator ruling 97): threaded from the running
          // flow's OWN `review.lenses` (flow-runner.ts's `input`) — never
          // re-read here.
          flowReview: input.flowReview,
        },
        logger,
        { classProfiles, agentDef: def },
      ),
    computeDeliveryStats: (input, logger) => {
      const s = emitDeliverySummary(input, logger);
      return { commitsAhead: s.commits, filesChanged: s.filesChanged, insertions: s.insertions };
    },
    // Spec §5 item 1's merge-boundary columns: the CLASS decides which of the
    // project's declared gates run and whether a verb runs with them. The value
    // goes down into `@forge/flows`' gate; the verb's implementation lives here,
    // because `@forge/flows` may not import this package.
    runMergeBoundaryGate: (input, logger) => {
      const cp = requireClassProfiles(classProfiles, 'merge-boundary');
      return runClassMergeBoundary(cp.profileFor(cp.readChangeClass(input.manifestPath)), input, logger, {
        runTestGate: runMergeBoundaryGate,
        changedMarkdown: (worktreePath) => changedMarkdownFiles(worktreePath),
        docsGate: (paths) => runDocsGate(paths, { links: true }),
      });
    },
    openPrInline,
    runClosure,
    runReflector: (input, logger, def) => runReflector(input, logger, { agentDef: def }),
    promoteMergedToDone,
    commitDevLoopBoundary,
    enforceDevLoopCloseInvariant,
    assertNonEmptyDelivery,
    enforceFinalCiGate,
    rebaseForResume,
  };
}

/**
 * The shipped `ProjectGate`: the real contract preflight (SPEC §6). It lives
 * here, beside the real phase implementations, because `flow-runner.ts` may
 * hold only the port (SPEC.md §6 Project).
 */
export function createProjectGate(): ProjectGate {
  return { runPreflight };
}

/**
 * The shipped early-terminate closure. `runFlow` takes it directly (not through
 * the phase port) because stopping the walk is the runner's own act; exporting
 * it here keeps the runner's caller free of a phase import. Not classProfiles-
 * dependent (`runClosure` never reads the class table), so it needs no port.
 */
export const defaultRunClosure = runClosure;
