/**
 * `forge agent run <agent-id> <session-id> [--project <name>]` — the ONE road
 * to a session-kind turn. The bridge spawns every turn through it
 * (`bridge-agent-dispatch.ts`); no session kind has a verb of its own.
 *
 * `cmdAgentRun` sends a turnSpec-bearing kind (`studio/session-kinds.yaml`)
 * down the generic interactive road, and resolves any other agent-id against
 * the bespoke dispatch table, `SESSION_KIND_RUNNERS` in `@forge/sessions`:
 * one parse/resolve/guard/call/print skeleton over whatever row it finds.
 *
 * `forgeRoot` is threaded in from the caller (apps/forge/cli.ts's
 * already-resolved `FORGE_ROOT`) rather than recomputed here — one SSOT,
 * mirroring how `cmdStudioLauncher` threads `forgeRoot` into `runWatch`.
 */

import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';

import { resolveGuardedPath, sessionDirSegments } from '@forge/kernel';
// `forge agent dispatch`'s command lives beside its parsing and guards; this
// file keeps `forge agent run`. `writeSessionTerminalPhase` is shared by both
// verbs and is exported from there — the dispatch module imports nothing from
// this one, so the pair has no cycle.
import {
  cmdAgentDispatch, writeSessionTerminalPhase, type AgentDispatchDeps,
} from './agent-dispatch-cmd.ts';
import { findSessionProject } from '@forge/agents';
import { defaultConfigPath, loadConfig, resolveProjectsDir } from '@forge/kernel';
import { runInteractiveTurn } from '@forge/sessions';
import { loadSessionKinds, type SessionKindDescriptor } from '@forge/sessions';
import { SESSION_KIND_RUNNERS } from '@forge/sessions';

/** Every agent-id `forge agent run` accepts in its usage line — DERIVED from
 *  the dispatch table, never typed out. */
const knownAgentIds = (): string[] => Object.keys(SESSION_KIND_RUNNERS);

export async function cmdAgent(rest: string[], forgeRoot: string, deps?: AgentDispatchDeps): Promise<void> {
  const sub = rest[0];
  if (sub === 'run') return await cmdAgentRun(rest.slice(1), forgeRoot, deps);
  if (sub === 'dispatch') return await cmdAgentDispatch(rest.slice(1), forgeRoot, deps);
  console.error('forge agent: subcommands: run <agent-id> <session-id> | dispatch <slug>');
  console.error('  forge agent run <agent-id> <session-id> [--project <name>]');
  console.error('  forge agent dispatch <slug> --run-id <id> [--project <name>] [--input k=v ...]');
  console.error(`  run <agent-id> is one of: ${knownAgentIds().join(', ')}`);
  process.exit(2);
}


/**
 * SPEC §5 (R4-22 WI-5) — dispatch-fork lookup for `cmdAgentRun`. Resolves
 * `agentId`'s session-kind descriptor from `studio/session-kinds.yaml`, if
 * any. `loadSessionKinds` throws on a missing file / unparseable YAML; none
 * of the bespoke `SESSION_KIND_RUNNERS` ids need this file at all, so a broken
 * or absent `studio/session-kinds.yaml` must never break them — the throw is
 * caught here and downgraded to "no descriptor found", falling through to
 * the bespoke lookup below, untouched. This is deliberately
 * NOT a silent swallow (the codebase's "fail loud; no silent fallbacks"
 * rule): the failure is still printed to stderr, so an operator pointing at
 * a genuinely broken `studio/session-kinds.yaml` sees why a turnSpec id
 * disappeared instead of a bare "unknown agent-id" with no clue — while a
 * bespoke id (found in `SESSION_KIND_RUNNERS` regardless of this file's
 * health) still runs to completion.
 */
function findSessionKindDescriptor(agentId: string, forgeRoot: string): SessionKindDescriptor | undefined {
  let descriptors: SessionKindDescriptor[];
  try {
    descriptors = loadSessionKinds(forgeRoot);
  } catch (err) {
    console.error(`forge agent run: studio/session-kinds.yaml failed to load — ${(err as Error).message}`);
    return undefined;
  }
  return descriptors.find((d) => d.id === agentId);
}

/**
 * SPEC §5 (R4-22 WI-5) — the "new road": a `turnSpec`-bearing session-kind
 * descriptor (by construction, one with NO bespoke dispatch row) drives the
 * generic `runInteractiveTurn` spine (`packages/sessions/interactive-runner.ts`,
 * R4-22 WI-3) instead of one of the 4 bespoke runners below. `args` is
 * `cmdAgentRun`'s `rest.slice(1)` — `args[0]` is the session-id, the
 * remainder is flags — mirroring the bespoke skeleton's own `rest[1]` /
 * `rest.slice(2)` split one level up, reusing the same `--project` parsing
 * shape rather than a second parser that could drift from it.
 *
 * `--project <name>` is REQUIRED on this road (AT-6, this WI's own pinned
 * contract) — there is no `findSessionProject` auto-discovery fallback
 * (architect's quirk on the bespoke road); omitting it is a loud usage error,
 * in the same two-line shape the bespoke `requiresProject` rows print.
 */
async function runTurnSpecAgent(
  agentId: string,
  descriptor: SessionKindDescriptor,
  args: string[],
  forgeRoot: string, deps?: AgentDispatchDeps, // bead 8vfn.6.6 item 2 — forwarded to runInteractiveTurn below, same as the bespoke branch.
): Promise<void> {
  const sessionId = args[0];
  const flagRest = args.slice(1);
  const projectIdx = flagRest.indexOf('--project');
  const projectArg = projectIdx >= 0 ? flagRest[projectIdx + 1] : undefined;

  if (!sessionId) {
    console.error(`forge agent run ${agentId}: missing <session-id>`);
    console.error(`Usage: forge agent run ${agentId} <session-id> --project <name>`);
    process.exit(2);
    return;
  }

  if (!projectArg) {
    console.error(`forge agent run ${agentId}: --project <name> is required`);
    console.error(`Usage: forge agent run ${agentId} <session-id> --project <name>`);
    process.exit(2);
    return;
  }

  // CONTAINMENT (R4-22 WI-5 review finding 1). A bare
  // `resolve('projects', projectArg)` would fold an unvalidated CLI value
  // into the ROOT: `--project /etc` discards `projects/` entirely and `--project ..`
  // walks out of it, and `resolveGuardedPath` performs NO identity check on its
  // `root` argument (see packages/kernel/path-guard.ts's CONTRACT section, which names
  // this "root-folding" shape a total containment bypass — the spine's SEC-04
  // preamble then guards [kindDir, sessionId] RELATIVE to an already-escaped root,
  // making the comparison tautological). So the untrusted project name rides as
  // its OWN guarded SEGMENT under the trusted projects root, never folded into
  // it — on this road and on the bespoke one below. This closes `..`, `/abs`,
  // `.`, separators and control chars at the door.
  //
  // R4-21 phase 2, correction B: the ROOT itself is now resolveProjectsDir's
  // single source of truth (honouring FORGE_PROJECTS_DIR / forge.config.json's
  // projectsDir), not a hardcoded `resolve('projects')` — every bridge route
  // already resolves the projects root this way (e.g. apps/forge/ui-bridge.ts's
  // POST /api/studio/authoring/start), and this CLI entry point is what
  // POST /api/studio/authoring/start's spawned turn actually runs, so the two
  // must agree or a session created under a non-default projectsDir is
  // unreachable by its own turn. The guarded-SEGMENT shape for `projectArg`
  // itself is UNCHANGED (AT-B3 regression pin).
  const projectsRoot = resolveProjectsDir(resolve(forgeRoot), loadConfig(defaultConfigPath(forgeRoot)));
  const projectGuard = resolveGuardedPath(projectsRoot, [projectArg]);
  if (!projectGuard.ok) {
    console.error(`forge agent run ${agentId}: --project "${projectArg}" is not a valid project name — ${projectGuard.reason}`);
    process.exit(2);
    return;
  }
  // bead forge-poc — `descriptor.turnSpec` is guaranteed present here: the
  // ONLY caller (`cmdAgentRun`'s SPEC §5 fork below) invokes this function
  // exclusively when `descriptor?.turnSpec` is truthy. Asserted rather than
  // silently trusted, per this codebase's declared-data-fails-open rule —
  // if this invariant is ever violated it fails loud, naming the id, instead
  // of a confusing crash three lines later inside `join(undefined, ...)`.
  const turnSpec = descriptor.turnSpec;
  if (!turnSpec) {
    throw new Error(`runTurnSpecAgent: session kind "${agentId}" has no turnSpec (internal invariant violated — the caller must only reach here for a turnSpec-bearing descriptor)`);
  }
  // bead forge-poc (defect 1, "a runner throw wedges a session at its
  // pre-turn phase forever") — `runInteractiveTurn` (like each of the 4
  // bespoke runners below) can throw synchronously (a declared-data-fails-open
  // guard, a cost-ceiling refusal, a containment refusal, …) with NOTHING
  // above this call catching it; the session's status.json then sits at
  // whatever phase it was in when the turn started, forever — the operator
  // UI polls status and shows silence, the only trace is stderr.log (R4-23
  // widened exactly this trigger set; SPEC §5).
  // The session dir mirrors `runInteractiveTurn`'s OWN SEC-04 containment
  // preamble (`sessionDirSegments(project, kindDir, sessionId)` under the logs
  // root) — same segments, same root, so the terminal write lands exactly
  // where the turn itself would have written its next status.
  const logsRoot = resolve(forgeRoot, '_logs');
  const sessionDir = join(logsRoot, ...sessionDirSegments(projectArg, turnSpec.kindDir, sessionId));
  let result: Awaited<ReturnType<typeof runInteractiveTurn>>;
  try {
    result = await runInteractiveTurn(descriptor, { sessionId, project: projectArg, forgeRoot, logsRoot, ...(deps?.sessionKind ?? {}) }); // same opaque spread as the bespoke-runner branch below.
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    // writeSessionTerminalPhase is best-effort (its own try/catch swallows
    // any failure) and honours the sticky-cancel rule via
    // guardedWriteSessionStatus — a session the operator cancelled while
    // this turn ran stays 'cancelled', never resurrected to 'failed'.
    writeSessionTerminalPhase(forgeRoot, sessionDir, 'failed', undefined, msg);
    throw err; // RETHROW — the exit code must still reflect the failure.
  }
  console.log(`${agentId} turn complete — phase=${result.phase}`);
  if (result.wrote.length) {
    console.log(`  wrote ${result.wrote.length} file(s):`);
    for (const p of result.wrote) console.log(`    ${p}`);
  }
}

/**
 * The parse/resolve/guard/call/print skeleton behind
 * `forge agent run <agent-id> <session-id> [--project <name>]`.
 */
export async function cmdAgentRun(rest: string[], forgeRoot: string, deps?: AgentDispatchDeps): Promise<void> {
  const agentId = rest[0];

  // SPEC §5 dispatch fork (R4-22 WI-5) — evaluated BEFORE the
  // unknown-agent-id bail-out below. A turnSpec-bearing session kind has NO
  // bespoke dispatch row, so checking `entry` first would reject every
  // new-style kind as "unknown agent-id" before this lookup is ever
  // consulted (see findSessionKindDescriptor's own doc for the
  // broken-yaml-must-not-break-bespoke-runners decision). Routing key is
  // `descriptor?.turnSpec` presence ALONE — a descriptor sharing an id with
  // a bespoke row, but carrying no turnSpec, still falls through to the
  // bespoke road below.
  if (agentId) {
    const descriptor = findSessionKindDescriptor(agentId, forgeRoot);
    if (descriptor?.turnSpec) {
      return await runTurnSpecAgent(agentId, descriptor, rest.slice(1), forgeRoot, deps);
    }
  }

  const entry = agentId ? SESSION_KIND_RUNNERS[agentId] : undefined;
  if (!agentId || !entry) {
    console.error(`forge agent run: unknown agent-id: ${agentId ?? '(missing)'}`);
    console.error('Usage: forge agent run <agent-id> <session-id> [--project <name>]');
    console.error(`  <agent-id> is one of: ${knownAgentIds().join(', ')}`);
    process.exit(2);
    return;
  }
  /** What the usage and error text calls this command. */
  const verb = `agent run ${agentId}`;

  const sessionId = rest[1];
  const flagRest = rest.slice(2);
  const projectIdx = flagRest.indexOf('--project');
  const projectArg = projectIdx >= 0 ? flagRest[projectIdx + 1] : undefined;

  if (entry.combinedArgCheck) {
    if (!sessionId || (entry.requiresProject && !projectArg)) {
      console.error(
        `Usage: forge ${verb} <session-id>${entry.requiresProject ? ' --project <name>' : ''}`,
      );
      process.exit(2);
      return;
    }
  } else {
    if (!sessionId) {
      console.error(`forge ${verb}: missing <session-id>`);
      console.error(
        `Usage: forge ${verb} <session-id>${entry.requiresProject ? ' --project <name>' : ' [--project <name>]'}`,
      );
      process.exit(2);
      return;
    }
    if (entry.requiresProject && !projectArg) {
      console.error(`forge ${verb}: --project <name> is required`);
      console.error(`Usage: forge ${verb} <session-id> --project <name>`);
      process.exit(2);
      return;
    }
  }

  let projectRoot: string;
  let project: string;
  if (projectArg) {
    // Parity with the interactive road (runTurnSpecAgent): guard the untrusted
    // --project value as a SEGMENT under the config-derived projects root,
    // never folded into the root. See packages/kernel/path-guard.ts's CONTRACT.
    const projectsRoot = resolveProjectsDir(resolve(forgeRoot), loadConfig(defaultConfigPath(forgeRoot)));
    const projectGuard = resolveGuardedPath(projectsRoot, [projectArg]);
    if (!projectGuard.ok) {
      console.error(`forge ${verb}: --project "${projectArg}" is not a valid project name — ${projectGuard.reason}`);
      process.exit(2);
      return;
    }
    projectRoot = projectGuard.realPath;
    project = projectArg;
  } else {
    // Only reachable when !requiresProject (architect today) — required-project
    // entries already returned above when --project was absent.
    const found = findSessionProject(resolve(forgeRoot, '_logs'), sessionId);
    if (!found) {
      console.error(
        `forge ${verb}: no project found containing session ${sessionId}. ` +
          `Pass --project <name> to disambiguate.`,
      );
      process.exit(2);
      return;
    }
    const foundGuard = resolveGuardedPath(resolveProjectsDir(resolve(forgeRoot), loadConfig(defaultConfigPath(forgeRoot))), [found]);
    if (!foundGuard.ok) {
      console.error(`forge ${verb}: discovered project "${found}" is not a valid project name — ${foundGuard.reason}`);
      process.exit(2);
      return;
    }
    projectRoot = foundGuard.realPath;
    project = found;
  }

  if (!existsSync(projectRoot)) {
    console.error(`forge ${verb}: project root not found: ${projectRoot}`);
    process.exit(2);
    return;
  }

  const runTurn = await entry.loadRunTurn();
  // bead forge-poc (defect 1) — same rationale as runTurnSpecAgent's own
  // catch above: a bespoke runner throw (architect's cost-ceiling refusal,
  // any runner's "no status.json"/containment refusal, …) previously had
  // NOTHING between it and the top-level `apps/forge/cli.ts` catch-all,
  // which only logs to stderr — invisible to the detached, unref'd spawn
  // `apps/forge/ui-bridge.ts`'s `spawnAgentTurn` uses. `entry.kindDir` is each
  // runner's own on-disk session-dir segment (see the registry row's doc for
  // the demo-builder/`_demo` trap).
  const logsRoot = resolve(forgeRoot, '_logs');
  const sessionDir = join(logsRoot, ...sessionDirSegments(project, entry.kindDir, sessionId));
  let result: unknown;
  try {
    result = await runTurn({
      sessionId,
      project,
      projectRoot,
      logsRoot,
      ...(entry.needsForgeRoot ? { forgeRoot } : {}),
      ...(deps?.sessionKind ?? {}),
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    writeSessionTerminalPhase(forgeRoot, sessionDir, 'failed', undefined, msg);
    throw err; // RETHROW — the exit code must still reflect the failure.
  }
  entry.printResult(result);
}

