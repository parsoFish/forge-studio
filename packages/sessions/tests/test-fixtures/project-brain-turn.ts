/**
 * One project-brain turn, driven the way production drives it: the kind's own
 * row of `studio/session-kinds.yaml` through `runInteractiveTurn`, with the
 * turn-plan binding `apps/forge/session-kind-deps.ts` hands every turn.
 */
import { join, resolve } from 'node:path';

import { sessionDirSegments } from '@forge/kernel';
import { loadSkillTurnPrompt } from '@forge/agents';
import { PROJECT_BRAIN_KIND_DIR, projectBrainTurnPlan } from '@forge/knowledge';
import type { KbBinding } from '@forge/contracts';

import { runInteractiveTurn, type RunInteractiveTurnCtx, type RunInteractiveTurnResult } from '../../interactive-runner.ts';
import { loadSessionKinds, type SessionKindDescriptor } from '../../studio/session-kinds.ts';

/** The repository root: the yaml row and the skill are the shipped ones. */
const REPO_ROOT = resolve(import.meta.dirname, '..', '..', '..', '..');

/** A project-brain session's status.json. */
export type ProjectBrainStatus = {
  session_id: string;
  project: string;
  project_repo_path: string;
  phase: 'briefing' | 'analyzing' | 'awaiting-review' | 'committing' | 'committed' | 'abandoned';
  prompt: string;
  round?: number;
  updated_at: string;
  kb_id?: string;
  kb_binding?: KbBinding;
  modelTier?: string;
};

export function projectBrainDescriptor(): SessionKindDescriptor {
  const descriptor = loadSessionKinds(REPO_ROOT).find((d) => d.id === 'project-brain');
  if (!descriptor) throw new Error('studio/session-kinds.yaml has no project-brain row');
  return descriptor;
}

/** `<logsRoot>/_sessions/<project>/_project-brain/<sessionId>`. */
export function projectBrainSessionDir(logsRoot: string, project: string, sessionId: string): string {
  return join(logsRoot, ...sessionDirSegments(project, PROJECT_BRAIN_KIND_DIR, sessionId));
}

/**
 * Run one turn. `skillPromptPath` reads the turn sections from a fixture
 * SKILL.md in place of the shipped one; everything else is the production plan.
 */
export function runProjectBrain(
  ctx: RunInteractiveTurnCtx & { skillPromptPath?: string },
): Promise<RunInteractiveTurnResult> {
  const { skillPromptPath, ...rest } = ctx;
  return runInteractiveTurn(projectBrainDescriptor(), {
    ...rest,
    turnPlan: (args) => projectBrainTurnPlan(skillPromptPath === undefined ? args : {
      ...args,
      skillFor: (turnId) => loadSkillTurnPrompt({ name: 'project-brain-builder', turnId, skillPromptPath }),
    }),
  });
}
