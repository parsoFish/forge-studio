/**
 * The session-kind runner registry — one row per bespoke session-kind runner
 * (SPEC §5), beside the kind modules it names.
 *
 * It is the ONE bespoke dispatch table: `cmdAgentRun`
 * (`apps/forge/agent-run.ts`) sends a turnSpec-bearing kind down the generic
 * interactive road and resolves every other agent-id here, reading the rows
 * straight off this table; `registry-entry-shape.test.ts` pins what each row
 * must carry.
 */
import { architectKind, runArchitectTurn } from './architect.ts';
import { demoKind, runDemoBuilderTurn } from './demo-builder.ts';
import { instructionsKind, runInstructionsTurn } from './instructions.ts';
import { projectBrainKind, runProjectBrainTurn } from './project-brain.ts';
import type { KindTurnInput } from './kind-turn.ts';

/**
 * What `forge agent run <agent-id> <session-id>` needs to know about one
 * bespoke session kind. The row's KEY is the agent-id, and the usage and error
 * text names the road it came in on: `forge agent run <agent-id>`.
 */
export interface SessionKindRunner {
  /** `--project <name>` is required (errors if absent) vs optional. */
  requiresProject: boolean;
  /** Whether the turn function's input needs `forgeRoot` threaded through. */
  needsForgeRoot?: boolean;
  /** ONE combined "missing arg(s)" check printing just the Usage line, instead
   *  of the sequential "missing <session-id>" / "--project is required" pair. */
  combinedArgCheck?: boolean;
  /** The ONE on-disk containment segment this kind's session dirs live under —
   *  read straight off the kind module's own variant, never re-typed here (the
   *  `_demo` / `demo-builder` trap is a real one: the registry key and the
   *  on-disk dir are intentionally different strings for that kind). */
  kindDir: string;
  /** Resolve the kind's turn function. */
  loadRunTurn: () => Promise<(input: KindTurnInput) => Promise<unknown>>;
  /** Print the kind-specific console summary. */
  printResult: (result: unknown) => void;
}

/**
 * ORDER IS PART OF THE OPERATOR SURFACE. `forge agent run`'s usage line prints
 * these keys in declaration order — architect, instructions, demo-builder,
 * project-brain — so the order here decides what the operator reads.
 */
export const SESSION_KIND_RUNNERS: Record<string, SessionKindRunner> = {
  architect: {
    // The only kind that does NOT require --project up front: `cmdAgentRun`
    // falls back to `findSessionProject` auto-discovery when it is omitted.
    requiresProject: false,
    kindDir: architectKind.kindDir,
    loadRunTurn: async () => runArchitectTurn,
    printResult: (raw) => {
      const result = raw as Awaited<ReturnType<typeof runArchitectTurn>>;
      console.log(`architect turn complete — phase=${result.phase}`);
      if (result.questions?.length) {
        console.log(`  ${result.questions.length} question(s) awaiting the operator`);
      }
      if (result.planPath) console.log(`  PLAN: ${result.planPath}`);
      if (result.promotedManifestPaths?.length) {
        console.log(`  promoted ${result.promotedManifestPaths.length} manifest(s) to _queue/pending/:`);
        for (const p of result.promotedManifestPaths) console.log(`    ${p}`);
      }
    },
  },
  instructions: {
    requiresProject: true,
    // R3-05-F3 — the kind reads the studio/instruction-seeds/ library under
    // forgeRoot to compose AGENTS.md from vetted blocks.
    needsForgeRoot: true,
    kindDir: instructionsKind.kindDir,
    loadRunTurn: async () => runInstructionsTurn,
    printResult: (raw) => {
      const result = raw as Awaited<ReturnType<typeof runInstructionsTurn>>;
      console.log(`instructions turn complete — phase=${result.phase}`);
      if (result.questions?.length) {
        console.log(`  ${result.questions.length} question(s) awaiting the operator`);
      }
      if (result.draftPath) console.log(`  DRAFT: ${result.draftPath}`);
      if (result.agentsPath) console.log(`  AGENTS.md: ${result.agentsPath}`);
    },
  },
  // The KEY is the agent-id the operator types; the KIND is `demo` and its dir
  // is `_demo`. Those three strings are intentionally different — see the kind
  // module's header. `kindDir` reads off the variant so the trap cannot be
  // re-typed wrong here.
  'demo-builder': {
    requiresProject: true,
    needsForgeRoot: true,
    kindDir: demoKind.kindDir,
    loadRunTurn: async () => runDemoBuilderTurn,
    printResult: (raw) => {
      const result = raw as Awaited<ReturnType<typeof runDemoBuilderTurn>>;
      console.log(`demo-builder turn complete — phase=${result.phase}`);
      if (result.demoPath) console.log(`  DEMO: ${result.demoPath}`);
      if (result.lockPath) console.log(`  LOCK: ${result.lockPath}`);
    },
  },
  'project-brain': {
    requiresProject: true,
    needsForgeRoot: true,
    combinedArgCheck: true,
    kindDir: projectBrainKind.kindDir,
    loadRunTurn: async () => runProjectBrainTurn,
    printResult: (raw) => {
      const result = raw as Awaited<ReturnType<typeof runProjectBrainTurn>>;
      console.log(`project-brain turn complete — phase=${result.phase} (${result.themes?.length ?? 0} theme(s))`);
    },
  },
};
