/**
 * Tests for packages/kernel/init.ts — first-run scaffolding (J1).
 * Pure-logic + idempotent-I/O against a temp dir.
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { layoutDirs, defaultConfigJson, ensureLayoutDirs, ensureDefaultConfig, QUEUE_SUBDIRS } from '../../init.ts';

describe('forge init — layoutDirs (pure)', () => {
  it('includes the queue root, all five queue states, _worktrees and _logs', () => {
    const dirs = layoutDirs('/somewhere/forge');
    assert.ok(dirs.some((d) => d.endsWith('/_queue')));
    for (const s of QUEUE_SUBDIRS) {
      assert.ok(dirs.some((d) => d.endsWith(`/_queue/${s}`)), `missing _queue/${s}`);
    }
    assert.ok(dirs.some((d) => d.endsWith('/_worktrees')));
    assert.ok(dirs.some((d) => d.endsWith('/_logs')));
  });
});

describe('forge init — defaultConfigJson (pure)', () => {
  it('is valid JSON with the documented minimal shape', () => {
    const parsed = JSON.parse(defaultConfigJson());
    assert.equal(parsed.projectsDir, './projects');
    assert.equal(parsed.scheduler.maxConcurrentInitiatives, 2);
    assert.equal(parsed.notify.webhook_url, null);
  });
});

describe('first-run scaffolding (ensureLayoutDirs + ensureDefaultConfig)', () => {
  it('is idempotent — a second run creates nothing, keeps a queued manifest and an edited config', () => {
    const root = mkdtempSync(join(tmpdir(), 'forge-init-'));
    try {
      const first = ensureLayoutDirs(root);
      assert.deepEqual(first.created, layoutDirs(root));
      assert.equal(ensureDefaultConfig(root).written, true);

      const manifest = join(root, '_queue', 'pending', 'sentinel.md');
      writeFileSync(manifest, 'keep me', 'utf8');
      const cfgPath = join(root, 'forge.config.json');
      writeFileSync(cfgPath, JSON.stringify({ projectsDir: './custom' }), 'utf8');

      assert.deepEqual(ensureLayoutDirs(root).created, []);
      assert.equal(ensureDefaultConfig(root).written, false);
      assert.equal(readFileSync(manifest, 'utf8'), 'keep me');
      assert.equal(JSON.parse(readFileSync(cfgPath, 'utf8')).projectsDir, './custom');
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
