/**
 * runFinalizeStep's SLUG_RE packageId gate is conditional on the resolved
 * finalizer needing one. A real session id (YYYY-MM-DDTHH-mm-ss-<8hex>,
 * which SLUG_RE rejects outright — leading digit) reaches a finalizer that
 * uses no packageId, and still refuses at the gate for one that does.
 */
import { loadFixtureDescriptor, logger, setup } from './test-fixtures/interactive-runner-fixtures.ts';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { runInteractiveTurn } from '../../interactive-runner.ts';
import { writeSessionStatus } from '../../interactive-session.ts';
import { neverCalledQueryFn } from './test-fixtures/interactive-runner-fixtures.ts';

// A REAL session-shaped id — SLUG_RE requires a leading
// lowercase letter, and this one starts with a digit.
const INSTRUCTIONS_SHAPED_ID = '2026-09-19T00-00-00-a1b2c3d4';

type Status = { session_id: string; phase: string; updated_at: string; project?: string };

test('committing + finalizer:commitToCentralBrain reaches the finalizer with a real (non-slug) session id — needsPackageId:false skips the gate', async () => {
  const { forgeRoot, logsRoot } = setup();
  const sessionDir = join(logsRoot, '_sessions', 'fixture-project', '_project-brain', INSTRUCTIONS_SHAPED_ID);
  mkdirSync(join(sessionDir, 'themes'), { recursive: true });
  writeFileSync(join(sessionDir, 'themes', 'patterns.md'), '# Patterns\n');
  writeSessionStatus<Status>(sessionDir, {
    session_id: INSTRUCTIONS_SHAPED_ID, phase: 'committing', updated_at: new Date().toISOString(), project: 'fixture-project',
  });

  const descriptor = loadFixtureDescriptor(forgeRoot, 'test-kind-commitbrain');
  const result = await runInteractiveTurn(descriptor, {
    sessionId: INSTRUCTIONS_SHAPED_ID, project: 'fixture-project', forgeRoot, logsRoot,
    queryFn: neverCalledQueryFn(), logger: logger(logsRoot, INSTRUCTIONS_SHAPED_ID),
  });

  assert.equal(result.phase, 'committed');
  assert.ok(
    existsSync(join(forgeRoot, 'brain', 'projects', 'fixture-project', 'themes', 'patterns.md')),
    'commitToCentralBrain must actually have run',
  );
});

test('committing + finalizer:copyStagingToLibrary with the SAME non-slug id still refuses — needsPackageId:true is unchanged', async () => {
  const { forgeRoot, logsRoot } = setup();
  mkdirSync(join(forgeRoot, 'library'), { recursive: true });
  mkdirSync(join(forgeRoot, 'studio', 'library'), { recursive: true });
  const sessionDir = join(logsRoot, '_sessions', 'proj', '_interactivetest', INSTRUCTIONS_SHAPED_ID);
  mkdirSync(join(sessionDir, 'staging'), { recursive: true });
  writeFileSync(join(sessionDir, 'staging', 'README.md'), '# fixture\n');
  writeSessionStatus<Status>(sessionDir, { session_id: INSTRUCTIONS_SHAPED_ID, phase: 'committing', updated_at: new Date().toISOString() });

  const descriptor = loadFixtureDescriptor(forgeRoot, 'test-kind');
  await assert.rejects(
    () => runInteractiveTurn(descriptor, {
      sessionId: INSTRUCTIONS_SHAPED_ID, project: 'proj', forgeRoot, logsRoot,
      queryFn: neverCalledQueryFn(), logger: logger(logsRoot, INSTRUCTIONS_SHAPED_ID),
    }),
    /not a valid slug/,
  );
});
