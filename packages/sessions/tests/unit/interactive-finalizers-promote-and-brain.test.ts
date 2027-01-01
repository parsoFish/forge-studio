/**
 * `commitToCentralBrain` (project-brain's commit step) CALLS the real
 * `commitProjectBrain` from `@forge/knowledge` rather than re-implementing it.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  FINALIZERS,
  resolveFinalizer,
  commitToCentralBrain,
} from '../../interactive-finalizers.ts';

function scratch(prefix: string) {
  const base = mkdtempSync(join(tmpdir(), prefix));
  const forgeRoot = join(base, 'forge');
  mkdirSync(forgeRoot, { recursive: true });
  return { base, forgeRoot };
}

// ---------------------------------------------------------------------------
// commitToCentralBrain
// ---------------------------------------------------------------------------

test('resolveFinalizer("commitToCentralBrain") resolves to the exported commitToCentralBrain function', () => {
  assert.equal(resolveFinalizer('commitToCentralBrain'), commitToCentralBrain);
  assert.ok(FINALIZERS.some((row) => row.id === 'commitToCentralBrain'), 'FINALIZERS must carry a commitToCentralBrain row');
});

test('POSITIVE CONTROL: commitToCentralBrain CALLS the real commitProjectBrain — a staged theme lands under <forgeRoot>/brain/projects/<project>/themes/', async () => {
  const { forgeRoot } = scratch('finalizer-commit-brain-');
  const logsRoot = join(forgeRoot, 'logs-root');
  const sessionId = 'sess-001';
  const sessionHome = join(logsRoot, '_sessions', 'fixture-project', '_project-brain', sessionId);
  const themesDir = join(sessionHome, 'themes');
  mkdirSync(themesDir, { recursive: true });
  writeFileSync(join(themesDir, 'patterns.md'), '# Patterns\ncontent-marker-9f1c\n');

  const wrote = await commitToCentralBrain({
    sessionDir: sessionHome,
    forgeRoot,
    libraryRoot: forgeRoot,
    logsRoot,
    sessionId,
    project: 'fixture-project',
  });

  assert.ok(Array.isArray(wrote) && wrote.length > 0, 'must report at least one written path');
  const dest = join(forgeRoot, 'brain', 'projects', 'fixture-project', 'themes', 'patterns.md');
  assert.ok(existsSync(dest), 'the staged theme must land under brain/projects/<project>/themes/ — commitProjectBrain\'s own real layout');
  assert.equal(readFileSync(dest, 'utf8'), '# Patterns\ncontent-marker-9f1c\n');
});

test('commitToCentralBrain refuses loudly when project/logsRoot/sessionId are absent', async () => {
  const { forgeRoot } = scratch('finalizer-commit-brain-missing-');
  let error: Error | null = null;
  try {
    await commitToCentralBrain({ sessionDir: forgeRoot, forgeRoot, libraryRoot: forgeRoot });
  } catch (err) {
    error = err as Error;
  }
  assert.ok(error, 'must throw/reject, not silently commit nothing');
  assert.equal(error!.name, 'InteractiveFinalizerError');
  assert.ok(error!.message.includes('project'), 'message must name the missing field(s)');
});
