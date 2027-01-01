/**
 * Tests for the R5-01-F1 dry-bridge seam: the env gate and the typed refusal.
 *
 * Motivated by the 2026-07-16 incident: the Studio bridge self-merged a forge
 * PR with the operator's real gh token during a ui:journey harness run.
 * FORGE_DRY_BRIDGE=1 makes every real-acting bridge route refuse (or stub out
 * only the real-acting sub-steps) instead of silently doing nothing OR silently
 * doing the real thing. Each route's own refusal is pinned where the route is
 * tested; DECISIONS.md D-28 names those tests.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

import {
  DRY_BRIDGE_ENV,
  isDryBridge,
  refuseDryBridge,
  DRY_BRIDGE_LOG_BUCKET,
} from '@forge/kernel';

// ---------------------------------------------------------------------------
// isDryBridge()
// ---------------------------------------------------------------------------

test('DRY_BRIDGE_ENV names the env var (single source of truth)', () => {
  assert.equal(DRY_BRIDGE_ENV, 'FORGE_DRY_BRIDGE');
});

test('isDryBridge() is false when the env var is unset', () => {
  assert.equal(isDryBridge({}), false);
});

test('isDryBridge() is false for any value other than the literal "1"', () => {
  assert.equal(isDryBridge({ FORGE_DRY_BRIDGE: 'true' }), false);
  assert.equal(isDryBridge({ FORGE_DRY_BRIDGE: '0' }), false);
  assert.equal(isDryBridge({ FORGE_DRY_BRIDGE: '' }), false);
});

test('isDryBridge() is true when FORGE_DRY_BRIDGE=1', () => {
  assert.equal(isDryBridge({ FORGE_DRY_BRIDGE: '1' }), true);
});

test('isDryBridge() defaults to reading process.env when called with no argument', () => {
  const prior = process.env[DRY_BRIDGE_ENV];
  try {
    delete process.env[DRY_BRIDGE_ENV];
    assert.equal(isDryBridge(), false);
    process.env[DRY_BRIDGE_ENV] = '1';
    assert.equal(isDryBridge(), true);
  } finally {
    if (prior === undefined) delete process.env[DRY_BRIDGE_ENV];
    else process.env[DRY_BRIDGE_ENV] = prior;
  }
});

// ---------------------------------------------------------------------------
// refuseDryBridge() — the typed 409 + JSONL event
// ---------------------------------------------------------------------------

async function withTmp(fn: (dir: string) => Promise<void>): Promise<void> {
  const dir = mkdtempSync(join(tmpdir(), 'dry-bridge-'));
  try { await fn(dir); } finally { rmSync(dir, { recursive: true, force: true }); }
}

test('refuseDryBridge() writes the typed 409 body and emits a JSONL refusal event', async () => {
  await withTmp(async (logsRoot) => {
    const server = createServer((_req, res) => {
      refuseDryBridge(res, 'null', {
        route: '/api/recovery/:id/abandon',
        method: 'POST',
        action: 'git-remote',
        logsRoot,
      });
    });
    await new Promise<void>((resolve) => server.listen(0, resolve));
    try {
      const { port } = server.address() as AddressInfo;
      const res = await fetch(`http://127.0.0.1:${port}/anything`, { method: 'POST' });
      assert.equal(res.status, 409);
      const body = (await res.json()) as Record<string, unknown>;
      assert.deepEqual(body, {
        error: 'dry-bridge',
        route: '/api/recovery/:id/abandon',
        method: 'POST',
        action: 'git-remote',
      });

      const eventsPath = join(logsRoot, DRY_BRIDGE_LOG_BUCKET, 'events.jsonl');
      const lines = readFileSync(eventsPath, 'utf8').trim().split('\n');
      assert.equal(lines.length, 1);
      const entry = JSON.parse(lines[0]) as Record<string, unknown>;
      assert.equal(entry.message, 'dry-bridge.refuse');
      assert.deepEqual(entry.metadata, { route: '/api/recovery/:id/abandon', method: 'POST', action: 'git-remote' });
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });
});

test('refuseDryBridge() never throws even if the event emit fails (never break the HTTP response)', async () => {
  await withTmp(async (logsRoot) => {
    const server = createServer((_req, res) => {
      // An unwritable logsRoot must not prevent the 409 from being sent.
      refuseDryBridge(res, 'null', {
        route: '/api/recovery/:id/requeue',
        method: 'POST',
        action: 'git-remote',
        logsRoot: join(logsRoot, 'does', 'not', 'exist', '\0bad'),
      });
    });
    await new Promise<void>((resolve) => server.listen(0, resolve));
    try {
      const { port } = server.address() as AddressInfo;
      const res = await fetch(`http://127.0.0.1:${port}/anything`, { method: 'POST' });
      assert.equal(res.status, 409);
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });
});
