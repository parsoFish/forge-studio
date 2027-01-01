/**
 * Characterization (golden) test — pins the EXACT `{prompt, options}` object
 * `runReleaseFinalize` passes into its injected SDK query, for a project that
 * declares every release input (version file, docs directory, a `docs` step).
 * The finaliser's system prompt is `skills/release-finalizer/SKILL.md` verbatim,
 * so an edit to that file moves this fixture: read the diff as the change to
 * what the model is told.
 *
 * Regenerate:
 *   UPDATE_SNAPSHOT=1 node --experimental-strip-types --test packages/stations/tests/contract/release-finalizer-spawn-capture.test.ts
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

import { createLogger } from '@forge/kernel';

import { runReleaseFinalize } from '../../phases/release-finalize.ts';
import { normalizeForSnapshot, assertMatchesJsonSnapshot } from '../../../kernel/tests/test-fixtures/spawn-capture/normalize.ts';

const FIXTURE_PATH = resolve(import.meta.dirname, '..', '..', '..', 'kernel', 'tests', 'test-fixtures', 'spawn-capture', 'release-finalizer.json');

test('runReleaseFinalize: pins the exact {prompt, options} spawn call (characterization)', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'forge-release-spawn-capture-'));
  try {
    const worktree = join(dir, 'wt');
    const logsRoot = join(dir, '_logs');
    mkdirSync(join(worktree, '.forge'), { recursive: true });
    mkdirSync(logsRoot, { recursive: true });
    writeFileSync(join(worktree, '.forge', 'project.json'), JSON.stringify({
      testProcess: { local: { cmd: ['true'] } },
      releaseProcess: {
        changelogPath: 'CHANGELOG.md',
        versionFile: 'VERSION',
        docsDir: 'docs',
        steps: [
          { kind: 'changelog', phase: 'in-cycle', text: 'draft an Unreleased entry' },
          { kind: 'docs', phase: 'pre-merge', text: 'regenerate the reference', command: ['npm', 'run', 'docs'] },
          { kind: 'version', phase: 'pre-merge', text: 'bump the version' },
        ],
      },
    }));

    const captured: Array<{ prompt: string; options: Record<string, unknown> }> = [];
    const cycleId = 'CYCLE-release-spawn-capture';
    await runReleaseFinalize(
      { initiativeId: 'INIT-2026-01-01-spawn-capture', cycleId, projectName: 'testproj', worktreePath: worktree, projectRepoPath: worktree, logsRoot },
      createLogger(cycleId, logsRoot),
      {
        currentBranch: () => 'forge/spawn-capture',
        sdkQuery: async function* (call) {
          captured.push(call);
          yield { type: 'result', subtype: 'success', total_cost_usd: 0.01, duration_ms: 1 };
        },
      },
    );

    assert.equal(captured.length, 1, 'the finaliser spawns exactly once');
    assertMatchesJsonSnapshot(FIXTURE_PATH, normalizeForSnapshot(captured[0], [{ value: dir, placeholder: '<TMP>' }]));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
