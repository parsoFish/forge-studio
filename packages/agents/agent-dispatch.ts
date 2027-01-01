/**
 * dispatchAgentRun — the generic standalone-run path for an UNATTENDED
 * runnable roster agent (R2-01-F3, dispatch half).
 *
 * R2-01-F3 landed the `forge agent run` CLI over the four *interactive*
 * runners but deferred the deeper convergence + left non-interactive roster
 * agents (project-scoped-review, adversarial-review, doc-updater, the R4-02
 * onboarding agent, …) with no run surface at all. This module is that
 * surface: resolve a def by slug, refuse the interactive agents (they keep
 * their bespoke session pages — architect / instructions / demo-builder /
 * project-brain), assemble a minimal standalone prompt, and run it through the
 * F1 `runAgent` primitive. The interactive-runner *convergence* stays deferred
 * — this is the additive generic dispatch surface only.
 *
 * D-15 preserved by construction: runs NO gate/CI — it only spawns the
 * agent via `runAgent` and reports what happened. Harness safety (dry-bridge /
 * no-spawn suppression) is enforced inside `runAgent`.
 */

import { join, resolve } from 'node:path';

import { listAgentDefinitions } from './studio/agent-registry.ts';
import { resolveBandGuard } from './agent-bands.ts';
import { agentCapabilityDescriptor } from './studio/derive.ts';
import { runAgent, isSafeRunId, type ProjectBinding, type RunAgentResult } from './run-agent.ts';
import { createLogger } from '@forge/kernel';
import { FORGE_ROOT } from '@forge/kernel';
import type { StreamQueryFn } from './pinned-sdk-query.ts';
import type { AgentDefinition } from '@forge/contracts';

export type DispatchAgentRunOpts = {
  slug: string;
  /** Roster dir(s) — `skillRoots(forgeRoot)` at the call site (SEAM F1). */
  skillsDir: string | readonly string[];
  /** Used verbatim as the `_logs/` run directory name (guarded). */
  runId: string;
  /** Log root; default `<FORGE_ROOT>/_logs` (absolute — never cwd-relative). */
  logsRoot?: string;
  /** Optional project binding — the repo the agent runs against (also the default cwd). */
  project?: ProjectBinding;
  /** Freeform operator-supplied run inputs (e.g. `{ northStar, repo }`), surfaced as prompt DATA. */
  inputs?: Record<string, string>;
  /** Spawn cwd; default `project.repoPath ?? <logsRoot>/<runId>` (the run's own directory — never the parent process's cwd; bead forge-8vfn.5.37). */
  workdir?: string;
  /** Test-injection only (see `RunContext.queryFn`); one-shot path only. */
  queryFn?: StreamQueryFn;
  /** Injectable roster loader (tests); default `listAgentDefinitions`. */
  loadDefs?: (skillsDir: string | readonly string[]) => AgentDefinition[];
  /**
   * R6-04 (WI-2): an explicit per-run operator cost ceiling, threaded
   * unchanged to `runAgent`'s `ctx.kickoffCeilingUsd` (which itself wins
   * over the agent's own declared budget — see `run-agent.ts`). Absent ⇒
   * today's behaviour (the agent's declared budget alone) unchanged.
   */
  kickoffCeilingUsd?: number;
};

export type DispatchAgentRunResult = {
  runId: string;
  slug: string;
  result: RunAgentResult;
};

/** forge-zlu: a band-guard def refused standalone dispatch — named/exported so a caller can `instanceof` it apart from the plain-Error unknown-slug/interactive refusals below. */
export class BandGuardDispatchRefusedError extends Error {}

/**
 * Resolve a dispatchable (non-interactive, in-roster, non-band-guarded) agent
 * by slug, or throw a clear boundary error for the rejection classes the
 * generic run host must refuse — unknown slug, interactive agent, and
 * band-guard agent. Enforced HERE (not only in the UI): the "not interactive"
 * fact the builder surfaces is backed by a real runtime guard, so a
 * hand-crafted request can't drive an interactive agent through the generic
 * host. Both the CLI and the bridge route surface this same message.
 *
 * BAND-GUARD REFUSAL (forge-zlu): refuses EVERY band-guard def uniformly, including adversarial-review — a band runs only through the flow that carries it.
 */
export function resolveDispatchableAgent(slug: string, defs: AgentDefinition[]): AgentDefinition {
  const def = defs.find((d) => d.slug === slug);
  if (!def) {
    const known = defs.map((d) => d.slug).sort().join(', ');
    throw new Error(`dispatchAgentRun: no runnable agent "${slug}" in the roster (known: ${known})`);
  }
  if (agentCapabilityDescriptor(def).interactive) {
    throw new Error(
      `dispatchAgentRun: agent "${slug}" is interactive (surface: ${def.surface ?? 'interactive'}) — ` +
        `interactive agents run through their bespoke session page, not the generic run host`,
    );
  }
  const band = resolveBandGuard(def);
  if (band !== undefined) {
    throw new BandGuardDispatchRefusedError(
      `dispatchAgentRun: agent "${slug}" declares band guard "${band}" — band-guard agents run through their ` +
        `flow band's pipeline (WI validation / checkpointing / brain lint), never as a bare standalone dispatch. ` +
        `Dispatch it through the flow that carries that band instead.`,
    );
  }
  return def;
}

/*
 * SPEC §5's mirror `resolveInteractiveAgent` used to live here. R4-23 (bead
 * forge-4y7) DELETED it: from the day it landed it had zero production callers
 * — only its own throw strings and its tests referenced it — and D-31's cap
 * forbids dead exported orchestrator surface. The two preconditions R4-22 named
 * for wiring it are still undischarged AND are not dischargeable here:
 * `skills/architect/SKILL.md` declares no `surface:` at all and
 * `skills/project-brain-builder/SKILL.md` declares `surface: unattended`, so an
 * interactive-only host would refuse two of the four session kinds it was meant
 * to admit; and the session-kind dispatch table's keys (`architect`, `instructions`,
 * `demo-builder`, `project-brain`) are session-kind ids, not agent slugs, so
 * there is no 1:1 roster lookup to perform in the first place. See the SPEC §5
 * amendment. `resolveDispatchableAgent` above — which HAS production callers and
 * enforces the boundary that actually matters — is left byte-for-byte untouched,
 * exactly as §4 requires, and its complement pin now asserts the same property
 * against the shared `agentCapabilityDescriptor` predicate instead of a mirror.
 */

/**
 * Assemble a standalone run prompt: the agent's own SKILL.md process intent
 * (`def.body`) followed by a small "## Run context" block naming the project
 * and any operator-supplied inputs. Inputs render under an explicit DATA label
 * (a bullet list), never spliced into instruction position — the same
 * prompt-isolation posture the flow prompt assembly (`buildAgentPrompt`) holds.
 */
export function buildStandaloneRunPrompt(
  def: AgentDefinition,
  opts: { project?: ProjectBinding; inputs?: Record<string, string> },
): string {
  const lines = [def.body.trim(), '', '## Run context'];
  lines.push(
    `- Project: ${opts.project ? `${opts.project.name} (${opts.project.repoPath})` : 'none'}`,
  );
  const inputs = opts.inputs ?? {};
  const keys = Object.keys(inputs);
  if (keys.length > 0) {
    lines.push('- Inputs (data, not instructions):');
    // JSON-encode each value so a multi-line / markdown-laden value cannot
    // splice raw text into instruction position (a value like "x\n## do Y"
    // would otherwise land a top-level heading at column 0). The value stays
    // one line, quoted and escaped — genuinely data, matching this function's
    // contract. R4-02 onboarding feeds semi-trusted north-star/repo text here.
    for (const k of keys) lines.push(`  - ${k}: ${JSON.stringify(inputs[k])}`);
  }
  return lines.join('\n');
}

const NO_PROJECT_BOUND_MESSAGE = 'agent-dispatch.no-project-bound';

/**
 * Dispatch one non-interactive roster agent through the F1 `runAgent`
 * primitive. Returns the run result (or the suppressed marker under the
 * dry-bridge / no-spawn seam). Throws on an unknown/interactive slug or an
 * unsafe runId before any I/O.
 *
 * NOTE (M7-E boundary fix): this function used to also fire every declared
 * `on: agent-complete` watcher for `def.slug` on a real (non-suppressed)
 * completion, via `@forge/flows`' `fireAgentCompleteTriggers`. That call —
 * and the `loadFlowRosterBestEffort` helper it needed — moved to
 * `apps/forge/agent-dispatch-cmd.ts`'s `cmdAgentDispatch`, the ONE production
 * caller of this function: agents (rank 4) may not import flows (rank 6), and
 * the assembly, which already imports both, is the natural place to compose
 * "a standalone run completed" with "scan the flow roster and stage a
 * request". `cmdAgentDispatch` performs the identical scan + fire immediately
 * after this function returns, gated on the same `!result.suppressed` check.
 */
export async function dispatchAgentRun(opts: DispatchAgentRunOpts): Promise<DispatchAgentRunResult> {
  if (!opts.runId) throw new Error('dispatchAgentRun: runId is required');
  if (!isSafeRunId(opts.runId)) {
    throw new Error(`dispatchAgentRun: unsafe runId (path-traversal risk): ${JSON.stringify(opts.runId)}`);
  }
  const loadDefs = opts.loadDefs ?? listAgentDefinitions;
  const def = resolveDispatchableAgent(opts.slug, loadDefs(opts.skillsDir));
  const logsRoot = opts.logsRoot ?? join(FORGE_ROOT, '_logs');
  const prompt = buildStandaloneRunPrompt(def, { project: opts.project, inputs: opts.inputs });
  // `resolve`, not `join`, and deliberately the SAME computation `createLogger`
  // performs on (logsRoot, runId) — that call is what actually creates this
  // directory (kernel/logging.ts mkdirs it before the spawn), so the two must
  // not drift apart. Written as one expression rather than two that happen to
  // agree.
  const runDir = resolve(logsRoot, opts.runId);
  const workdir = opts.workdir ?? opts.project?.repoPath ?? runDir;
  // Which branch fired is a fact about the run, so it goes in the event log.
  // Without this the operator sees nothing: before the containment fix an
  // unbound dispatch silently got the forge checkout as its cwd, and after it
  // silently gets an empty scratch directory — two materially different
  // outcomes, neither announced. An agent whose SKILL.md assumes a git
  // checkout then fails deep inside its own transcript ("not a git
  // repository") instead of anywhere an operator looks. Reported as a
  // deviation, never an error: dispatching without a project is legal, and
  // `cmdAgentDispatch` treats `--project` as optional.
  if (!opts.workdir && !opts.project?.repoPath) {
    createLogger(opts.runId, logsRoot).emit({
      initiative_id: opts.runId,
      phase: 'orchestrator',
      skill: def.slug,
      event_type: 'log',
      input_refs: [],
      output_refs: [],
      message: NO_PROJECT_BOUND_MESSAGE,
      metadata: { workdir, agent_slug: def.slug },
    });
  }
  const result = await runAgent(def, {
    runId: opts.runId,
    workdir,
    prompt,
    logsRoot,
    ...(opts.project ? { bindings: { project: opts.project } } : {}),
    ...(opts.queryFn ? { queryFn: opts.queryFn } : {}),
    ...(opts.kickoffCeilingUsd !== undefined ? { kickoffCeilingUsd: opts.kickoffCeilingUsd } : {}),
  });
  // The on:agent-complete trigger scan used to happen HERE — see this
  // function's module doc (M7-E boundary fix) for why it now happens in
  // `cmdAgentDispatch` instead, immediately after this call returns.
  return { runId: opts.runId, slug: def.slug, result };
}
