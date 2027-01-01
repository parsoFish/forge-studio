/**
 * The root `npm test` script turns FORGE_TEST_CONCURRENCY into node's own
 * --test-concurrency flag, so a suite can be capped on a shared host (node's
 * default is cores - 1). Unset (CI, a developer's shell) it adds nothing.
 * Both cases were written with the lane gate that set the variable; the gate
 * is gone, the script and the glob reader are not, so their pins stay.
 */
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { availableParallelism } from 'node:os';
import { join } from 'node:path';
// @ts-ignore -- plain .mjs module
import { parseNodeGlobs } from './check-test-discovery.mjs';

const ROOT = join(import.meta.dirname, '..');
const TEST_SCRIPT: string = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')).scripts.test;

describe('row 7.14 — a gate caps npm test concurrency', () => {
  test('the npm test script passes FORGE_TEST_CONCURRENCY as a LEADING --test-concurrency, and nothing when unset', () => {
    // kills: a flag appended after the file list (node ignores it there: measured, 3 x 1.5 s files took 1.6 s at c=1)
    const expand = (env: Record<string, string>) =>
      spawnSync('sh', ['-c', `set -- ${TEST_SCRIPT}; printf '%s\\n' "$@"`], { encoding: 'utf8', env: { PATH: process.env.PATH ?? '', ...env } })
        .stdout.split('\n').filter(Boolean);
    const set = expand({ FORGE_TEST_CONCURRENCY: '6' });
    const flagAt = set.indexOf('--test-concurrency=6');
    const firstFile = set.findIndex((t) => t.endsWith('.test.ts'));
    assert.ok(flagAt > 0 && flagAt < firstFile, `the flag precedes every file: ${set.slice(0, 8).join(' ')}`);
    assert.equal(expand({}).some((t) => t.startsWith('--test-concurrency')), false, 'unset adds no flag, so CI keeps node\'s default');
    assert.ok(availableParallelism() >= 1);
  });

  test('check-test-discovery reads the script\'s globs and not the expansion', () => {
    // kills: the `${...}` token being read as a test glob that matches nothing
    assert.equal(parseNodeGlobs(TEST_SCRIPT).some((g: string) => g.includes('$')), false);
  });
});
