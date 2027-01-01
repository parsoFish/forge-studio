/**
 * The project-brain kind has no runner of its own: `forge agent run
 * project-brain` walks the kind's row of `studio/session-kinds.yaml` with the
 * generic turn runner, and the one thing that row cannot say — that the agent
 * reads the PROJECT REPO, from one turn section of its skill — arrives through
 * `AGENT_DISPATCH_DEPS.sessionKind.turnPlan`. Drop that binding and every test
 * that passes its own plan stays green while the real turn runs in the session
 * directory with the generic prompt and reads nothing of the project.
 *
 * So this drives the turn with the deps object production passes, unmodified.
 * Checked by removing `turnPlan` from `AGENT_DISPATCH_DEPS`: the first test
 * fails on `cwd`.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

import { loadSessionKinds, runInteractiveTurn, writeSessionStatus } from '@forge/sessions';
import type { QueryFn } from '@forge/sessions';
import { sessionDirSegments } from '@forge/kernel';

import { AGENT_DISPATCH_DEPS } from '../../session-kind-deps.ts';

const REPO_ROOT = resolve(import.meta.dirname, '..', '..', '..', '..');
const SESSION_ID = '2026-06-27T10-00-00';

test('the deps every agent turn is handed make the project-brain agent work in the project repo, with its staging dir named in the prompt', async () => {
  const forgeRoot = mkdtempSync(join(tmpdir(), 'pbrain-wiring-'));
  try {
    const logsRoot = join(forgeRoot, '_logs');
    const projectRoot = join(forgeRoot, 'projects', 'demoproj');
    const sessionDir = join(logsRoot, ...sessionDirSegments('demoproj', '_project-brain', SESSION_ID));
    mkdirSync(projectRoot, { recursive: true });
    mkdirSync(sessionDir, { recursive: true });
    writeSessionStatus(sessionDir, {
      session_id: SESSION_ID, project: 'demoproj', project_repo_path: projectRoot,
      phase: 'analyzing', prompt: 'focus on the build', updated_at: new Date().toISOString(),
    });
    const descriptor = loadSessionKinds(REPO_ROOT).find((d) => d.id === 'project-brain');
    assert.ok(descriptor, 'studio/session-kinds.yaml has a project-brain row');

    const seen: { cwd?: unknown; prompt?: string } = {};
    const queryFn: QueryFn = ({ prompt, options }) => {
      seen.prompt = prompt as string;
      seen.cwd = (options as { cwd?: unknown }).cwd;
      async function* gen(): AsyncGenerator<unknown> {
        mkdirSync(join(sessionDir, 'themes'), { recursive: true });
        writeFileSync(join(sessionDir, 'themes', 'structure.md'), '---\nname: structure\n---\n# Structure\n');
        yield { type: 'result', total_cost_usd: 0 };
      }
      return gen();
    };

    const r = await runInteractiveTurn(descriptor, {
      sessionId: SESSION_ID, project: 'demoproj', forgeRoot, logsRoot, queryFn, ...AGENT_DISPATCH_DEPS.sessionKind,
    });

    assert.equal(r.phase, 'awaiting-review');
    assert.equal(seen.cwd, projectRoot, 'the agent reads the project repo, not its session directory');
    assert.ok(seen.prompt?.includes(join(sessionDir, 'themes')), 'the prompt names the staging directory the agent may write');
    assert.ok(seen.prompt?.includes('focus on the build'), "the operator's brief reaches the agent");
  } finally {
    rmSync(forgeRoot, { recursive: true, force: true });
  }
});

test('the turn plan answers only for project-brain: every other kind keeps the generic plan', () => {
  const plan = AGENT_DISPATCH_DEPS.sessionKind.turnPlan({
    descriptor: { id: 'authoring' }, status: { phase: 'analyzing' }, forgeRoot: '/nowhere', logsRoot: '/nowhere/_logs', sessionId: SESSION_ID,
    writeRoots: ['/nowhere/staging'], feedback: null, skillFor: () => { throw new Error('must not load a skill for another kind'); },
  });
  assert.equal(plan, undefined);
});
