/**
 * The manifest ports a ported session kind needs, bound HERE because this is
 * the one place that may import them (M4 rulings 79 and 81).
 *
 * `packages/flows` is rank 5 and `packages/sessions` is rank 4, so sessions may
 * not import the manifest FUNCTIONS. The manifest SHAPE is a different matter:
 * ruling 81 lifted `InitiativeManifest` into `@forge/contracts`, so both sides
 * name one type and neither declares a structural stand-in for the other's.
 *
 * `apps/forge` is unranked assembly and may import both, which is what makes
 * this file the honest seam rather than a workaround.
 */
import {
  parseManifest,
  serializeManifest,
  mintAndPersistManifestCycleId,
} from '@forge/flows';
import { promoteManifests } from '@forge/flows';
import { isCanonicalInitiativeId, getPaths, listAllInitiativeIds } from '@forge/flows';
import { isContainedProjectRepoPath } from '@forge/flows';
import { projectBrainTurnPlan } from '@forge/knowledge';
import type { ArchitectManifestPorts } from '@forge/sessions';
import type { ParseManifestPort } from '@forge/sessions';

/** Bound once; the same object is handed to every architect turn. bead
 *  8vfn.6.6 item 2 follow-up: `promoteManifests`/`mintAndPersistManifestCycleId`
 *  are also the exact two functions the turnSpec-driven `promoteToQueue`
 *  finalizer's `QueuePorts` needs — no second binding; `AGENT_DISPATCH_DEPS`
 *  below carries this SAME object down `runTurnSpecAgent`'s fork too. */
export const architectManifestPorts: ArchitectManifestPorts = {
  parseManifest,
  serializeManifest,
  mintAndPersistManifestCycleId,
  promoteManifests,
  isCanonicalInitiativeId,
  takenInitiativeIds: (queueRoot) => listAllInitiativeIds(getPaths(queueRoot)),
};

/** The single port the `roadmap-draft` artifact renderer needs. */
export const parseManifestPort: ParseManifestPort = parseManifest;

/**
 * The agent-dispatch deps, defined ONCE (G1 P1) and beside the ports they
 * carry. Every path that can reach `cmdAgentRun` must pass this — the four
 * legacy `cmd<X>Run` delegates as well as the generic `case 'agent'` arm, AND
 * (bead 8vfn.6.6 item 2 follow-up) `cmdAgentRun`'s SPEC §5 turnSpec fork
 * (`runTurnSpecAgent`), which now forwards `deps.sessionKind` into
 * `runInteractiveTurn`'s ctx the SAME way the legacy branch always has.
 * `spawn-deps-parity.test.ts` is the structural control and carries the full
 * account of the defect it closes.
 */
export const AGENT_DISPATCH_DEPS = {
  // isContainedProjectRepoPath — bead 8vfn.6.6 review: writeToRepoRoot and
  // instructions' runFinalizeStep both re-validate status.json's untrusted
  // project_repo_path through this SAME shipped guard before using it as a
  // write root (mirrors ContainmentCheck's HTTP-route binding, apps/forge/routes.ts).
  // turnPlan — project-brain's analyze turn reads the project repo (or the
  // cycle archives) from one turn section of its skill; every other kind gets
  // the generic plan (the function answers undefined for them).
  sessionKind: { manifestPorts: architectManifestPorts, isContainedProjectRepoPath, turnPlan: projectBrainTurnPlan },
} as const;

