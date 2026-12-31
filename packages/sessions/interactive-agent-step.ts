/**
 * What one interactive turn DOES, once `runInteractiveTurn` has decided which
 * phase row it is running: the agent-style step, the finalize step, the write
 * fence they run under, and the prompt/feedback/status plumbing around them.
 *
 * Split out of `interactive-runner.ts` (M4 exit row 5). The parent keeps the
 * dispatch — read the descriptor, pick the phase row, delegate — and this module
 * keeps the work. The seam is one-way: the parent calls in, and nothing here
 * calls back. `runInteractiveTurn` appears in this file only inside ERROR
 * STRINGS, which is why a name-based cycle check flags it and a real one does
 * not; the strings name the operator-facing entry point on purpose and must
 * keep saying `runInteractiveTurn`.
 *
 * `InteractiveRunnerError` and the turn's input/output types travel with the
 * work rather than staying behind, because everything that constructs or
 * returns them is here.
 */
import { readFileSync, readdirSync, lstatSync, mkdirSync, rmSync } from 'node:fs';

import { type EventLogger, type Phase, resolveGuardedPath, guardedWriteFile, SLUG_RE } from '@forge/kernel';
import { pinnedSdkQuery as sdkQuery } from '@forge/agents';
import { resolveSessionModel, type ModelTier } from '@forge/agents';
import { deriveAgentSpec } from '@forge/agents';
import { loadAgentDefinition } from '@forge/agents';
import { skillPath, skillPathRelative, loadSkillTurnPrompt } from '@forge/agents';
import { resolveFinalizer, finalizerNeedsPackageId, type FinalizerContext, type QueuePorts, type ProjectRepoPathGuard } from './interactive-finalizers.ts';
import { BASH_FENCE_MODES, bashFenceModeState, type SessionKindDescriptor, type TurnSpec, type TurnSpecPhase } from './studio/session-kinds.ts';
import { runAgentTurn, runStructuredTurn, type QueryFn, type UnpricedTurnInfo } from './interactive-session.ts';
import { hooksSpreadForAgent } from './kinds/kind-turn.ts';
import { INTERVIEW_SCHEMA } from './kinds/instructions.ts';

/** bead 8vfn.6.6 item 1 — the turnSpec.schema resolver. A Map, not the
 *  frozen-array-+-.find() idiom other registries here use: a Map has no
 *  prototype chain to fall through for an id like "constructor", the same
 *  property those registries buy with `.find()`, at a third of the lines. */
const TURN_SCHEMAS: ReadonlyMap<string, unknown> = new Map([['interview-qa', INTERVIEW_SCHEMA]]);
function resolveTurnSchema(id: string): unknown | undefined {
  return TURN_SCHEMAS.get(id);
}
import type { BashFenceMode } from './session-write-fence.ts';
import { guardedWriteSessionStatus, statusWriteRefusalReason, CANCELLED_PHASE } from './session-status-io.ts';

/**
 * Named error type for this module (mirrors `interactive-finalizers.ts`'s
 * own `InteractiveFinalizerError` convention — same shape, deliberately NOT
 * cross-imported, so this module's error identity stays local). Every throw
 * this file adds for the R4-22 WI-3 adversarial-review findings (ghost
 * `next`, a guard-rejected `writes:` entry, a non-slug `packageId`) uses
 * this class so a caller can distinguish "the runner refused this turn" from
 * an unrelated crash bubbling up through the same call.
 */
export class InteractiveRunnerError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'InteractiveRunnerError';
    // Belt-and-suspenders under ES5-target transpilation — see
    // InteractiveFinalizerError's identical comment for why this matters.
    Object.setPrototypeOf(this, InteractiveRunnerError.prototype);
  }
}

/** Finding 5's dedicated, NON-scanned finalize-destination root — see the
 *  header note. Underscore-prefixed, matching `_queue`/`_logs`. PROVISIONAL:
 *  superseded once R4-21 wires the draft-gated `installSkillPackage` path. */
export const INTERACTIVE_LIBRARY_DIRNAME = '_interactive-library';

/** No dedicated `interactive`/`session` Phase value exists in the closed
 *  `Phase` union (`packages/kernel/logging.ts`) — adding one is out of this
 *  file's scope (logging.ts is not one of this WI's two files). `orchestrator`
 *  is the generic, non-committal bucket for cross-cutting spine plumbing. */
export const RUNNER_PHASE: Phase = 'orchestrator';
export const RUNNER_SKILL = 'interactive-runner';

// W6-B1: interactive sessions are operator-attended, low-volume turns (one
// turn per bridge action) — unlike the unattended dev-loop/PM/reflector phases
// `createToolEventSampler` also backs, there is no wedged-loop risk to guard
// against here, so `makeToolEventSink`'s sampler opts below pass tool-use
// events through effectively unsampled (rate 1) with a generous cap. The same
// literal opts are passed, per-runner (not a shared export — one line each,
// no new orchestrator surface), by the four legacy interactive runners +
// brain-fix-runner. The unattended flow phases (pm/dev/reflector bindings)
// are UNCHANGED and keep the sampler's defaults.

/** Generic over any `{ phase: string, … }` JSON — mirrors how
 *  `guardedReadSessionStatus<S>` is generic in interactive-session.ts. Every
 *  real session-kind status shape (InstructionsStatus, a project-brain
 *  session's status, any turnSpec-driven status) satisfies this structurally. An optional
 *  `modelTier` (SPEC §5, wave-6) rides here structurally too —
 *  the bridge's kickoff route already validated it before it ever reached
 *  disk (see `resolveKickoffModelTier`, apps/forge/ui-bridge.ts), so this module
 *  only needs to READ it back, never re-validate its shape. */
export type InteractiveTurnStatus = { phase: string } & Record<string, unknown>;

/** Pull `status.modelTier` back out as a (loosely-typed) requested tier for
 *  `resolveSessionModel`. Deliberately does NOT pre-filter an unrecognised
 *  string here — `resolveSessionModel` is the one place that validates it
 *  against the SKILL-declared envelope and throws naming the allowed set;
 *  duplicating that check here would just be a second, weaker copy of it.
 *  Only a non-string (or absent) value degrades to `undefined` — that is
 *  "no request was made," not "an invalid request," and `status.json` is
 *  never hand-authored, so a non-string `modelTier` can only mean corrupt
 *  session state, not a request this turn should refuse over. */
export function readRequestedModelTier(status: InteractiveTurnStatus): ModelTier | undefined {
  const raw = status.modelTier;
  return typeof raw === 'string' ? (raw as ModelTier) : undefined;
}

export type RunInteractiveTurnCtx = {
  sessionId: string;
  /** The managed project's id — names the session dir's home under the logs
   *  root (`<logsRoot>/_sessions/<project>/…`, forge-8vfn.8.5.58). */
  project: string;
  /** Forge install root (finalizer library root, log root default). Defaults
   *  to `resolve('.')` — NOT threaded into skill/agent-spec resolution (see
   *  header note — those always resolve against the real forge install). */
  forgeRoot?: string;
  /** Inject a fake `query` for tests. Defaults to the SDK. */
  queryFn?: QueryFn;
  /** `_logs/` root; defaults to `<forgeRoot>/_logs`. */
  logsRoot?: string;
  /** Logger override (tests). */
  logger?: EventLogger;
  /** Call-time seam, never a turnSpec field: picks a loadSkillTurnPrompt turn section instead of the whole SKILL.md. */
  turnId?: (args: { descriptor: SessionKindDescriptor; phaseRow: TurnSpecPhase; status: InteractiveTurnStatus }) => string | undefined;
  /** Call-time seam: where this turn's agent works and what it is told, for a kind whose agent reads somewhere
   *  other than its session dir (project-brain: the project repo or the cycle archives, from one turn section of
   *  its SKILL.md). Undefined ⇒ the session dir and the generic prompt. A plan may carry `verify`: called once
   *  the turn has staged its declared writes, it throws to refuse the turn (project-brain: a revise round that
   *  changed no staged theme); the session then stays where it is and feedback.md is kept for the retry. */
  turnPlan?: (args: {
    descriptor: SessionKindDescriptor;
    status: InteractiveTurnStatus;
    forgeRoot: string;
    logsRoot: string;
    sessionId: string;
    writeRoots: readonly string[];
    feedback: string | null;
    skillFor: (turnId: string) => string;
  }) => { cwd: string; prompt: string; verify?: () => void } | undefined;
  /** Extra prompt lines a caller injects (seed matching + provenance footer); appended after operator feedback. */
  promptContext?: (args: { descriptor: SessionKindDescriptor; phaseRow: TurnSpecPhase; status: InteractiveTurnStatus }) => readonly string[];
  /** promoteToQueue's manifest ports, bound at apps/forge (see QueuePorts). Absent ⇒ promoteToQueue refuses. */
  manifestPorts?: QueuePorts;
  /** writeToRepoRoot's project_repo_path re-validation, bound at apps/forge (see ProjectRepoPathGuard). Absent ⇒ writeToRepoRoot refuses. */
  isContainedProjectRepoPath?: ProjectRepoPathGuard;
};

export type RunInteractiveTurnResult = {
  phase: string;
  wrote: string[];
  artifacts: Record<string, unknown>;
};
/**
 * bead forge-eip (W6-CR-3) — derives `runAgentTurn`'s `writeRoots` from the
 * phase row's OWN declared `writes:` entries, never a hardcoded `staging`
 * literal (so kb-cleanup's `plan/` gets the identical fence authoring's
 * `staging/` does — this is a spine fix, not a per-kind one; the
 * `community-refresh` kind that originally motivated this alongside
 * authoring was retired in W8-B5b, but the rule stays general). Each
 * declared dir name is resolved through the SAME
 * `resolveGuardedPath` containment guard every other write in this file
 * uses, GUARD-TERMINAL `mkdirSync`'d into existence if absent — mirrors
 * `runFinalizeStep`'s own `libraryRootGuard` pattern exactly — so
 * `runAgentTurn`'s fence always has a REAL, already-existing root to
 * realpath at turn start, never a not-yet-created path a symlink could
 * race into being ahead of the agent's very first write.
 *
 * A guard-rejected dir name throws rather than silently degrading to an
 * empty (fence-disabling) `writeRoots` list — `writes:` entries are
 * forge-authored data (studio/session-kinds.yaml), never request data, so
 * a rejection here can only mean a malformed session-kinds row, which
 * should fail loud at the first turn that reaches it, not silently ship a
 * kind with no fence.
 */
export function resolveWriteRoots(sessionDir: string, writesDirs: readonly string[]): string[] {
  const roots: string[] = [];
  for (const dirName of writesDirs) {
    const guarded = resolveGuardedPath(sessionDir, [dirName]);
    if (!guarded.ok) {
      throw new InteractiveRunnerError(
        `runInteractiveTurn: declared writes entry "${dirName}" failed containment (${guarded.reason}) while provisioning the write-root fence.`,
      );
    }
    if (!guarded.exists) {
      mkdirSync(guarded.realPath, { recursive: true });
    }
    roots.push(guarded.realPath);
  }
  return roots;
}

/**
 * W7-FIX-A2 (W7A2-03, bead forge-w08) — the ONE authored Bash switch,
 * `turnSpec.bashFence` (studio/session-kinds.yaml), threaded to
 * `runAgentTurn`. Absent ⇒ `deny` (a fenced kind that did not opt in has no
 * ungated write-capable tool). A value outside BASH_FENCE_MODES is a studio
 * lint ERROR already; here it fails LOUD rather than being read as either
 * mode — declared data never fails open.
 */
function resolveBashFence(turnSpec: TurnSpec): BashFenceMode {
  const raw = turnSpec.bashFence;
  if (raw === undefined) return 'deny';
  const known = bashFenceModeState(raw);
  if (known === 'deny' || known === 'inspect') return known;
  throw new InteractiveRunnerError(
    `runInteractiveTurn: turnSpec.bashFence "${raw}" is not one of ${BASH_FENCE_MODES.map((m) => m.id).join(', ')} — refusing to start the turn (studio lint reports this).`,
  );
}

// ---------------------------------------------------------------------------
// step: agent — dispatches on turnSpec.style (runAgentTurn | runStructuredTurn)
// ---------------------------------------------------------------------------

export async function runAgentStyleStep(args: {
  descriptor: SessionKindDescriptor;
  turnSpec: TurnSpec;
  phaseRow: TurnSpecPhase;
  ctx: RunInteractiveTurnCtx;
  /** Resolved `<forgeRoot>/_logs` — the containment root of `dirSegments`. */
  logsRoot: string;
  /** Resolved forge install root — handed to `ctx.turnPlan`. */
  forgeRoot: string;
  sessionDir: string;
  dirSegments: string[];
  status: InteractiveTurnStatus;
  queryFn?: QueryFn;
  /** W8-B6 — required, so this step cannot spawn hook-blind. */
  logger: EventLogger;
  onToolUse: Parameters<typeof runAgentTurn>[0]['onToolUse'];
  onHeartbeat: () => void;
  onText: (text: string) => void;
  onThinking: (text: string) => void;
  /**
   * S9 beat 8 — called with the turn's own spend once it completes. The
   * emission belongs to the runner, which owns the log's identity.
   *
   * forge-8vfn.22 — also carries the model TIER actually resolved for this
   * turn (`readRequestedModelTier(status) ?? agentSpec.tier`, the same
   * resolution `resolveSessionModel` performs internally) and the concrete
   * model id, so the runner's event can name both without re-deriving either
   * — this step is the only place both are in scope together.
   */
  onTurnCost?: (costUsd: number, modelTier: ModelTier, modelId: string) => void;
  /** 7.6.55 — threaded to `runAgentTurn`; the runner emits the row. The shape
   *  is IMPORTED rather than restated (7.6.73): this file's own copy said
   *  `'abort' | 'died'`, so the primitive gaining a third reason would have
   *  been a type error here instead of a silently narrower relay. */
  onTurnEndedUnpriced?: (info: UnpricedTurnInfo) => void;
  /** Row 193b (T1 ruling 1973gq) — the runner's per-call cap getter
   *  (`turn-budget.ts`); evaluated right before the SDK call it bounds. */
  turnBudgetUsd?: () => number | undefined;
}): Promise<RunInteractiveTurnResult> {
  const { descriptor, turnSpec, phaseRow, ctx, logsRoot, sessionDir, dirSegments, status, onToolUse, onHeartbeat, onText, onThinking } = args;
  // The pinned SDK default lives with the code that SPAWNS, not with the
  // dispatcher that hands it down: a file that imports the query as a value
  // and wires no hooks is hook-blind by the enumeration ratchet's definition,
  // and it was right to say so when the split first moved the hook wiring here.
  const queryFn: QueryFn = args.queryFn ?? (sdkQuery as unknown as QueryFn);

  // SPEC §1: spec/model/prompt derivation from the agent's OWN SKILL.md —
  // resolved against the real forge install (deriveAgentSpec's default root),
  // never `ctx.forgeRoot` — the agent/skill roster is part of the forge
  // install, not per-project/per-test data (see header note).
  const agentSpec = deriveAgentSpec(skillPathRelative(descriptor.agent));
  const requestedTier = readRequestedModelTier(status);
  // forge-8vfn.22 — the ACTUAL tier this turn runs on: the operator's
  // requested tier when one was validated, else the spec's own default
  // (mirrors `resolveSessionModel`'s internal branch exactly, so `modelTier`
  // and `model` below can never disagree).
  const modelTier: ModelTier = requestedTier ?? agentSpec.tier;
  const model = resolveSessionModel(agentSpec, requestedTier);
  const skill = readSkillPrompt(descriptor.agent, ctx.turnId?.({ descriptor, phaseRow, status }));
  const extraContext = ctx.promptContext?.({ descriptor, phaseRow, status }) ?? [];
  let doneOutput: Record<string, unknown> | null = null; // set by the structured branch; read by the tail's doneField/ceiling check.
  let feedbackToClear = false; // set by the agent branch; feedback.md goes only once the turn has something to show for it.
  let verifyPlan: (() => void) | undefined; // set by the agent branch: the plan's own check of what the turn staged.

  if (turnSpec.style === 'agent') {
    // bead forge-eip (W6-CR-3) — a REAL write-root fence, derived from THIS
    // phase row's own declared `writes:` (never hardcoded to `staging`, so
    // kb-cleanup's `plan/` gets the identical protection authoring's
    // `staging/` does — community-refresh's `staging/` was a third example
    // here before that kind was retired in W8-B5b). Absent/empty `writes:`
    // yields an empty writeRoots, which `runAgentTurn` correctly reads as
    // "no fence" — matching this phase's pre-existing behaviour (an `agent`
    // step with no declared writes, e.g. a Q&A-only turn, never needed one).
    //
    // W7-B3 (sessions-kinds-32 / home-sessions-06): the roots are resolved
    // BEFORE the prompt is built so the prompt can name the EXACT realpaths
    // the fence accepts — the old relative "staging" instruction let a live
    // agent resolve it against the wrong base (beside status.registryPath)
    // and crash the session with "produced no files".
    const writeRoots = resolveWriteRoots(sessionDir, phaseRow.writes ?? []);
    const operatorFeedback = readOperatorFeedback(sessionDir);
    const plan = ctx.turnPlan?.({
      descriptor, status, forgeRoot: args.forgeRoot, logsRoot, sessionId: ctx.sessionId, writeRoots, feedback: operatorFeedback,
      skillFor: (turnId) => loadSkillTurnPrompt({ name: descriptor.agent, turnId }),
    });
    const prompt = plan?.prompt ?? buildTurnPrompt(descriptor, phaseRow, status, skill, writeRoots, operatorFeedback, extraContext);
    // W7-B3 (community-13): the turn budget comes from the agent's OWN
    // SKILL.md `budgets.maxTurns` — the same declared field every unattended
    // agent already carries (run-agent.ts reads it for one-shot spawns). A
    // skill that declares none keeps runAgentTurn's own prior 16 default
    // (maxTurns: undefined → `?? 16` there). Read via the SAME loader that
    // parsed the frontmatter for deriveAgentSpec — never a second parser.
    const maxTurns = loadAgentDefinition(skillPath(descriptor.agent)).budgets.maxTurns;
    await runAgentTurn({
      queryFn,
      maxBudgetUsd: args.turnBudgetUsd?.(),
      prompt,
      cwd: plan?.cwd ?? sessionDir,
      model,
      allowedTools: agentSpec.allowedTools,
      disallowedTools: agentSpec.disallowedTools,
      // W8-B6 — this session kind's agent may carry bound library hooks.
      // Derived from the SAME spec the model/tools came from, so a kind
      // re-pointed at another agent can never fire the old agent's hooks.
      ...hooksSpreadForAgent({ skill: agentSpec.skill, logger: args.logger, initiativeId: ctx.sessionId }),
      ...(maxTurns !== undefined ? { maxTurns } : {}),
      writeRoots,
      bashFence: resolveBashFence(turnSpec),
      onToolUse,
      onHeartbeat,
      onText,
      onThinking,
      label: `interactive-${descriptor.id}-${ctx.sessionId}`,
      ...(args.onTurnEndedUnpriced ? { onTurnEndedUnpriced: args.onTurnEndedUnpriced } : {}),
    }).then(({ costUsd }) => { if (costUsd !== null) args.onTurnCost?.(costUsd, modelTier, model); });
    // W7-C2 T1 review (P0-2, finding A5) — CONSUME-ONCE. `readOperatorFeedback`
    // runs on EVERY `step: agent` turn, not only the one a revise triggered,
    // and nothing used to clear feedback.md — so round 1's corrections kept
    // riding round 2's and round 3's prompts, silently steering turns the
    // operator never aimed. The words are not lost by this delete: the revise
    // that wrote them also recorded them on its own verdicts.json record
    // (cli/bridge-studio-affordances.ts), which is what the transcript renders
    // per round. Deleted only AFTER the turn actually folded them into a
    // prompt AND produced its declared writes (below) — a turn that threw,
    // staged nothing, or was refused by its plan leaves the note in place for
    // the retry.
    feedbackToClear = operatorFeedback !== null;
    verifyPlan = plan?.verify;
  } else if (turnSpec.style === 'structured') {
    // bead 8vfn.6.6 item 1 — resolve against TURN_SCHEMAS; fail LOUD (never
    // fabricate/fall back) on an undeclared or unresolvable schema id, the
    // same declared-data-fails-open discipline the agent branch's own throws
    // already carry.
    if (turnSpec.schema === undefined) {
      throw new InteractiveRunnerError(
        `runInteractiveTurn: session kind "${descriptor.id}" turnSpec.style is "structured" but declares no turnSpec.schema — a structured turnSpec requires one.`,
      );
    }
    const schema = resolveTurnSchema(turnSpec.schema);
    if (schema === undefined) {
      throw new InteractiveRunnerError(
        `runInteractiveTurn: session kind "${descriptor.id}" turnSpec.schema "${turnSpec.schema}" is not registered in TURN_SCHEMAS.`,
      );
    }
    const writeRoots = resolveWriteRoots(sessionDir, phaseRow.writes ?? []);
    const operatorFeedback = readOperatorFeedback(sessionDir);
    const prompt = buildTurnPrompt(descriptor, phaseRow, status, skill, writeRoots, operatorFeedback, extraContext);
    const { output, costUsd } = await runStructuredTurn({
      queryFn, prompt, schema, model, maxBudgetUsd: args.turnBudgetUsd?.(),
      allowedTools: agentSpec.allowedTools, disallowedTools: agentSpec.disallowedTools,
      ...hooksSpreadForAgent({ skill: agentSpec.skill, logger: args.logger, initiativeId: ctx.sessionId }),
      cwd: sessionDir, onToolUse, onHeartbeat, onText, onThinking,
      label: `interactive-${descriptor.id}-${ctx.sessionId}`,
      ...(args.onTurnEndedUnpriced ? { onTurnEndedUnpriced: args.onTurnEndedUnpriced } : {}),
    });
    doneOutput = output as Record<string, unknown> | null;
    if (costUsd !== null) args.onTurnCost?.(costUsd, modelTier, model);
    if (writeRoots.length > 0) {
      if (output === null) {
        throw new InteractiveRunnerError(
          `runInteractiveTurn: session kind "${descriptor.id}" phase "${phaseRow.phase}" structured turn produced no output to persist under its declared writes dir.`,
        );
      }
      if (guardedWriteFile(writeRoots[0]!, ['output.json'], JSON.stringify(output, null, 2)) === null) throw new InteractiveRunnerError(`runInteractiveTurn: ${phaseRow.phase}'s output.json failed containment under its writes dir (the agent's own dir — a planted symlink) — refusing to write through it.`);
    }
    if (operatorFeedback !== null) clearOperatorFeedback(sessionDir);
  } else {
    throw new Error(
      `runInteractiveTurn: session kind "${descriptor.id}" turnSpec.style "${turnSpec.style}" is unrecognised — expected "agent" or "structured".`,
    );
  }

  const wrote = listWrittenFiles(sessionDir, phaseRow.writes ?? []);
  // P1 fix (declared-data-fails-open, live adversarial-review finding): a
  // phase row that DECLARES a non-empty `writes:` must have SOMETHING to
  // show for it — a declared `writes:` dir that never appeared and one that
  // exists but is empty are the SAME "the turn produced nothing" shape (see
  // listWrittenFiles's own carve-out comment for why both collapse to
  // `wrote: []` here). Refuse loudly, BEFORE assertNextPhaseKnown/persisting
  // `next`, rather than silently advancing the session to an operator-facing
  // empty package. A phase row that declares NO `writes:` at all is the true
  // surviving carve-out — this only fires when `writes:` IS declared.
  if ((phaseRow.writes?.length ?? 0) > 0 && wrote.length === 0) {
    throw new InteractiveRunnerError(
      `runInteractiveTurn: session kind "${descriptor.id}" phase "${phaseRow.phase}" declares writes: [${(phaseRow.writes ?? []).join(', ')}], but the turn produced no files there — refusing to advance the session with an empty package rather than persisting a ghost turn to status.json.`,
    );
  }
  verifyPlan?.();
  if (feedbackToClear) clearOperatorFeedback(sessionDir);
  // Finding 1 fix: validate `next` BEFORE persisting it — see
  // assertNextPhaseKnown's own doc comment.
  assertNextPhaseKnown(descriptor, turnSpec, phaseRow);
  let nextPhase = phaseRow.next ?? status.phase;
  // Interview ceiling + fall-through: doneField true, or status.round at ceiling, jumps to nextOnDone instead of next.
  if (phaseRow.doneField !== undefined && phaseRow.nextOnDone !== undefined) {
    const round = (status as Record<string, unknown>).round;
    const ceilingHit = phaseRow.ceiling !== undefined && typeof round === 'number' && round >= phaseRow.ceiling;
    if (ceilingHit || doneOutput?.[phaseRow.doneField] === true) {
      assertNextPhaseKnown(descriptor, turnSpec, phaseRow, phaseRow.nextOnDone);
      nextPhase = phaseRow.nextOnDone;
    }
  }
  if (nextPhase !== status.phase) {
    writeStatus(logsRoot, dirSegments, { ...status, phase: nextPhase });
  }
  return { phase: nextPhase, wrote, artifacts: {} };
}

// ---------------------------------------------------------------------------
// step: finalize — resolves the named finalizer against FINALIZERS (never a
// hardcoded switch) and runs it.
// ---------------------------------------------------------------------------

export async function runFinalizeStep(args: {
  descriptor: SessionKindDescriptor;
  turnSpec: TurnSpec;
  phaseRow: TurnSpecPhase;
  ctx: RunInteractiveTurnCtx;
  logsRoot: string;
  sessionDir: string;
  dirSegments: string[];
  status: InteractiveTurnStatus;
  forgeRoot: string;
}): Promise<RunInteractiveTurnResult> {
  const { descriptor, turnSpec, phaseRow, ctx, logsRoot, sessionDir, dirSegments, status, forgeRoot } = args;

  const finalizerId = phaseRow.finalizer;
  if (!finalizerId) {
    throw new InteractiveRunnerError(
      `runInteractiveTurn: session kind "${descriptor.id}" turnSpec phase "${phaseRow.phase}" declares step "finalize" but no finalizer id.`,
    );
  }
  const finalizerFn = resolveFinalizer(finalizerId);
  if (!finalizerFn) {
    throw new InteractiveRunnerError(
      `runInteractiveTurn: session kind "${descriptor.id}" turnSpec phase "${phaseRow.phase}" names finalizer "${finalizerId}", which is not registered in FINALIZERS.`,
    );
  }

  // packageId — Finding 5(c), now GATED (bead 8vfn.6.6 item 3) on the
  // resolved finalizer's OWN needsPackageId (never a new turnSpec field —
  // the finalizer's contract already says whether it uses one). The
  // "declared package id" the session status itself carries
  // (`status.package_id`, when present as a string) is preferred over the
  // raw request identity `ctx.sessionId`; either way the resolved value
  // MUST be `SLUG_RE`-valid or this refuses loudly — never silently
  // sanitized/invented (see header note design call #2).
  let packageId: string | undefined;
  if (finalizerNeedsPackageId(finalizerId)) {
    const statusPackageId = (status as Record<string, unknown>).package_id;
    const rawPackageId = typeof statusPackageId === 'string' ? statusPackageId : ctx.sessionId;
    if (!SLUG_RE.test(rawPackageId)) {
      throw new InteractiveRunnerError(
        `runInteractiveTurn: finalize packageId "${rawPackageId}" is not a valid slug (must match ${SLUG_RE.source}) — refusing rather than silently accepting it into an oddly-named library directory.`,
      );
    }
    packageId = rawPackageId;
  }

  // libraryRoot — Finding 5(a)/(b): a dedicated, NON-scanned root, never
  // `skillsDir`/`hooksDir` (see header note design call #1). May legitimately
  // not exist yet (a fresh forge install / a test fixture); ensure it via a
  // GUARD-TERMINAL mkdirSync rather than inventing a root.
  const libraryRootGuard = resolveGuardedPath(forgeRoot, [INTERACTIVE_LIBRARY_DIRNAME]);
  if (!libraryRootGuard.ok) {
    throw new InteractiveRunnerError(
      `runInteractiveTurn: finalizer library root failed containment (${libraryRootGuard.reason}).`,
    );
  }
  if (!libraryRootGuard.exists) {
    mkdirSync(libraryRootGuard.realPath, { recursive: true });
  }
  const libraryRoot = libraryRootGuard.realPath;

  // bead 8vfn.6.6 item 4 — status + two common projections off it, so a
  // finalizer that needs session-scoped context (writeToRepoRoot) can reach
  // it without a new per-kind port. Derived from the already-read status,
  // never re-read.
  const statusRecord = status as Record<string, unknown>;
  // Structural parse only — UNTRUSTED, forgeable status.json content;
  // writeToRepoRoot is the one place that re-validates it (isContainedProjectRepoPath) before using it as a write root.
  const projectRepoPath = typeof statusRecord.project_repo_path === 'string' ? statusRecord.project_repo_path : undefined;
  const project = typeof statusRecord.project === 'string' ? statusRecord.project : undefined;
  // forge-7m2 — AUTHORED data (the SAME `writes:`-style field as an
  // `agent`-step phase, just meaningful on a `finalize` row instead): the
  // committing phase row names the dir its finalizer reads FROM, exactly as
  // an earlier `agent`-step row names the dir it writes INTO. Omitted
  // (never defaulted) when the row doesn't declare one — a finalizer that
  // needs it (copyStagingToLibrary) refuses loudly at that point instead.
  const artifacts: Record<string, unknown> = {};
  const finalizerCtx: FinalizerContext = {
    sessionDir,
    artifacts,
    forgeRoot,
    libraryRoot,
    status: statusRecord,
    logsRoot, // commitToCentralBrain's staged-themes home + promoteToQueue's ports below — call-time ctx seams.
    sessionId: ctx.sessionId,
    ...(ctx.manifestPorts !== undefined ? { manifestPorts: ctx.manifestPorts } : {}),
    ...(ctx.isContainedProjectRepoPath !== undefined ? { isContainedProjectRepoPath: ctx.isContainedProjectRepoPath } : {}),
    ...(packageId !== undefined ? { packageId } : {}),
    ...(projectRepoPath !== undefined ? { project_repo_path: projectRepoPath } : {}),
    ...(project !== undefined ? { project } : {}),
    ...(phaseRow.stagingDirName !== undefined ? { stagingDirName: phaseRow.stagingDirName } : {}),
  };

  const wrote = await finalizerFn(finalizerCtx);
  // Finding 1 fix: validate `next` BEFORE persisting it — see
  // assertNextPhaseKnown's own doc comment. The finalizer above already ran
  // to completion (a successful copy); this only gates what happens to
  // status.json AFTER that success.
  assertNextPhaseKnown(descriptor, turnSpec, phaseRow);
  const nextPhase = phaseRow.next ?? status.phase;
  if (phaseRow.next) {
    writeStatus(logsRoot, dirSegments, { ...status, phase: phaseRow.next });
  }
  return { phase: nextPhase, wrote, artifacts };
}

// ---------------------------------------------------------------------------
// Finding 1 — shared `next` validation for both call sites above.
// ---------------------------------------------------------------------------

/**
 * `phaseRow.next` must name a real row in `turnSpec.phases` BEFORE it is
 * ever persisted to status.json. Reviewer-reproduced: writing it
 * unconditionally let a session succeed a turn, land a ghost phase on disk,
 * and only throw the FOLLOWING turn (a session-bricking typo discovered one
 * turn late, recoverable only by hand-editing status.json). A phase that
 * declares no `next` at all (a legitimate terminal/awaiting row) is a no-op
 * here — this only fires when `next` IS declared but names nothing real.
 */
export function assertNextPhaseKnown(descriptor: SessionKindDescriptor, turnSpec: TurnSpec, phaseRow: TurnSpecPhase, nextOverride?: string): void {
  const next = nextOverride ?? phaseRow.next; // nextOverride lets nextOnDone reuse this same ghost-phase guard.
  if (!next) return;
  const known = turnSpec.phases.some((p) => p.phase === next);
  if (!known) {
    throw new InteractiveRunnerError(
      `runInteractiveTurn: session kind "${descriptor.id}" turnSpec phase "${phaseRow.phase}" declares next "${next}", which is not a phase present in turnSpec.phases — refusing to persist a ghost phase to status.json.`,
    );
  }
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/** SEC-04 leaf: guarded status.json write. Routes the WHOLE
 *  `<logsRoot>/<dirSegments...>/status.json` path (leaf included) through
 *  the containment guard and THROWS (fail closed) if the leaf escapes —
 *  never a silent skip.
 *
 *  W7-FIX-A2 (W7A2-01): the seam ALSO refuses when the on-disk phase is the
 *  reserved terminal `cancelled` and this write would move off it — the
 *  operator cancelled while the (possibly long) agent turn ran, and this
 *  runner's `{ ...status, phase: next }` is a STALE pre-turn object. The two
 *  refusals are told apart by re-reading the on-disk status: a sticky-cancel
 *  refusal throws a NAMED `InteractiveRunnerError` (so stderr.log records
 *  that a turn finished after the cancel and its advance was discarded —
 *  the lifecycle derivation still reads `terminal`, never `crashed`, because
 *  terminal wins), a containment refusal keeps its own message. */
export function writeStatus(logsRoot: string, dirSegments: readonly string[], status: InteractiveTurnStatus): void {
  const p = guardedWriteSessionStatus(logsRoot, dirSegments, status);
  if (p === null) {
    if (statusWriteRefusalReason(logsRoot, dirSegments, status.phase) === 'cancelled') {
      throw new InteractiveRunnerError(
        `runInteractiveTurn: the session was cancelled (phase "${CANCELLED_PHASE}") while this turn ran — the turn's advance to "${status.phase}" is discarded and status.json stays cancelled (the terminal cancelled phase is sticky).`,
      );
    }
    throw new Error(
      'runInteractiveTurn: status.json write failed containment (symlinked/escaping leaf) — refusing to write.',
    );
  }
}

/** Recursively enumerate every FILE under `<sessionDir>/<dirName>` for each
 *  declared `writes` entry, routing every discovered segment — directories
 *  included, before ever descending into one — through `resolveGuardedPath`
 *  anchored at the already SEC-04-guarded `sessionDir` (mirrors
 *  `interactive-finalizers.ts`'s own `discoverStagingEntries` walk: the same
 *  guard, reused, never reimplemented).
 *
 *  Finding 2/3 fix: a guard-rejected entry — a symlink planted inside an
 *  otherwise-real `writes:` dir, or the declared `writes:` dir itself being
 *  a symlink pointing outside the session — used to be silently dropped
 *  (`if (p === null) continue`), collapsing `result.wrote` to a silent
 *  under-report indistinguishable from the LEGITIMATE "this phase hasn't
 *  populated `writes:` yet" case. Every guard rejection now throws a NAMED
 *  error identifying the offending entry, matching
 *  `discoverStagingEntries`'s own convention — EXCEPT at the top level,
 *  where a `writes:` dir that genuinely does not exist yet (`resolveGuardedPath`
 *  reports `exists:false`, not a rejection) is the deliberate carve-out that
 *  must survive this fix: still no entries, still no throw. A NESTED entry
 *  that vanishes between its parent's `readdirSync` and its own guard check
 *  is a genuine TOCTOU race, not that same legitimate case, so it throws
 *  too — mirroring `discoverStagingEntries`'s own "vanished mid-walk". */
function listWrittenFiles(sessionDir: string, writesDirs: readonly string[]): string[] {
  const out: string[] = [];

  function walk(segments: string[], isTopLevel: boolean): void {
    const guarded = resolveGuardedPath(sessionDir, segments);
    if (!guarded.ok) {
      throw new InteractiveRunnerError(
        `runInteractiveTurn: writes entry "${segments.join('/')}" failed containment (${guarded.reason}) — refusing rather than silently dropping it from result.wrote.`,
      );
    }
    if (!guarded.exists) {
      if (isTopLevel) return; // legitimate: this phase hasn't populated this writes: dir yet
      throw new InteractiveRunnerError(
        `runInteractiveTurn: writes entry "${segments.join('/')}" vanished between being listed and its containment check.`,
      );
    }

    let st;
    try {
      // Safe: `guarded.realPath` is already identity-verified by
      // resolveGuardedPath above — this lstat is a pure file-vs-dir type
      // check on the real entry, not following anything new.
      st = lstatSync(guarded.realPath);
    } catch (err) {
      throw new InteractiveRunnerError(
        `runInteractiveTurn: writes entry "${segments.join('/')}" vanished after its containment check: ${(err as NodeJS.ErrnoException).message}`,
      );
    }

    if (st.isDirectory()) {
      let names: string[];
      try {
        names = readdirSync(guarded.realPath).sort();
      } catch (err) {
        throw new InteractiveRunnerError(
          `runInteractiveTurn: failed to list writes entry "${segments.join('/')}": ${(err as NodeJS.ErrnoException).message}`,
        );
      }
      for (const name of names) walk([...segments, name], false);
    } else if (st.isFile()) {
      out.push(guarded.realPath);
    } else {
      // A FIFO, socket, device node, etc. — never silently drop it.
      throw new InteractiveRunnerError(
        `runInteractiveTurn: writes entry "${segments.join('/')}" is neither a regular file nor a directory — refusing.`,
      );
    }
  }

  for (const dirName of writesDirs) walk([dirName], true);
  return out.sort();
}

/** Read `skills/<agentId>/SKILL.md` from the real forge install (default
 *  root — see header note). Falls back to a generic prompt if unreadable. */
function readSkillPrompt(agentId: string, turnId?: string): string {
  if (turnId !== undefined) return loadSkillTurnPrompt({ name: agentId, turnId }); // mode-conditional turn id (ctx.turnId).
  const path = skillPath(agentId);
  try {
    return readFileSync(path, 'utf8');
  } catch {
    return `You are the forge "${agentId}" agent.`;
  }
}

/** A generic, kind-agnostic turn prompt: the skill (single source of the
 *  agent's intent, SPEC §1), which phase/step this turn is, where to write,
 *  and the current session status as read-only context. */
/**
 * W7-B3 (sessions-kinds-32 / home-sessions-06): `writeRoots` are the SAME
 * already-realpath-resolved absolute directories `resolveWriteRoots` handed
 * the fence — the prompt names them verbatim so the instruction and the
 * enforcement can never disagree. The old relative wording ("the following
 * sub-directory of your working directory: staging") let a live
 * community-refresh agent resolve `staging` beside `status.registryPath`,
 * landing three files in the repo and crashing the session. (That kind was
 * retired in W8-B5b; the incident is kept as the motivating history — the
 * fix is general, applying to every `agent`-style phase's `writeRoots`.)
 */
function buildTurnPrompt(
  descriptor: SessionKindDescriptor,
  phaseRow: TurnSpecPhase,
  status: InteractiveTurnStatus,
  skill: string,
  writeRoots: readonly string[],
  feedback: string | null,
  extraContext: readonly string[] = [],
): string {
  const writes = phaseRow.writes ?? [];
  return [
    skill,
    '',
    `## Your task this turn: the "${phaseRow.phase}" step of the "${descriptor.id}" session`,
    '',
    writeRoots.length > 0
      ? [
          `Write your output files under ${writeRoots.length > 1 ? 'these exact absolute directories' : 'this exact absolute directory'} (the ${writes.join(', ')} sub-director${writes.length > 1 ? 'ies' : 'y'} of your own session directory):`,
          ...writeRoots.map((root) => `- ${root}`),
          'Use these absolute paths exactly as given — a write anywhere else (any other absolute path, or a relative path resolved against some other base) is refused by the tool fence.',
        ].join('\n')
      : 'Write your output where the skill above instructs.',
    // W7-C2 (revise verdict, sessions-kinds-09/23) — the operator's revision
    // feedback, when the generic affordance route sent this session back to
    // its drafting phase: mirrored from instructions-runner.ts's /
    // demo-builder-runner.ts's own feedback.md sections, so the generic
    // spine's revise turn actually carries the words that triggered it.
    ...(feedback !== null ? ['', 'Operator revision feedback on the previous draft (apply it):', feedback] : []),
    ...(extraContext.length > 0 ? ['', ...extraContext] : []), // ctx.promptContext's lines (seed matching etc.).
    '',
    'Session status (read-only context):',
    '```json',
    JSON.stringify(status, null, 2),
    '```',
  ].join('\n');
}

/** Read `feedback.md` (the operator's revise-verdict notes) from the session
 *  dir through the SAME containment choke point every other session-dir
 *  read here uses — an escaping symlink collapses to null == absent, same
 *  as `readFeedback` in instructions-runner.ts / demo-builder-runner.ts.
 *  Trimmed content, or null when absent/empty. */
function readOperatorFeedback(sessionDir: string): string | null {
  const guarded = resolveGuardedPath(sessionDir, ['feedback.md']);
  if (!guarded.ok || !guarded.exists) return null;
  try {
    const body = readFileSync(guarded.realPath, 'utf8').trim();
    return body.length > 0 ? body : null;
  } catch {
    return null;
  }
}

/** Delete `feedback.md` once a turn has folded it into its prompt (W7-C2 T1
 *  review, P0-2 / finding A5) — through the SAME containment choke point the
 *  read above uses, so an escaping symlink is never followed to an outside
 *  unlink. A failure is REPORTED, never swallowed: the turn itself already
 *  ran, so this must not throw the session away, but a note that survives
 *  its own consumption WILL re-steer the next turn and the operator needs to
 *  be able to see why. */
function clearOperatorFeedback(sessionDir: string): void {
  const guarded = resolveGuardedPath(sessionDir, ['feedback.md']);
  if (!guarded.ok || !guarded.exists) return;
  try {
    rmSync(guarded.realPath);
  } catch (err) {
    console.error(
      `interactive-runner: failed to clear feedback.md in ${sessionDir} after consuming it — the SAME operator feedback will be re-injected into the next turn's prompt:`,
      err,
    );
  }
}

// W6-B1 review round 2: the local makeReasoningSink/makeThinkingSink duplicates
// were removed — this file now consumes the ONE shared pair exported from
// interactive-session.ts (imported above), which also owns the per-turn
// SINK_ROW_CAP backstop and the raw-text (not truncated-text) coalescing fix.

// Re-export so callers don't need a second import for the shared QueryFn type.
export type { QueryFn } from './interactive-session.ts';
