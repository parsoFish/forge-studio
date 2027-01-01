/**
 * The bridge has no webhook ingress. No write route is exempt from the
 * anti-CSRF header, and `/api/hooks/<id>` and `/api/triggers` are unknown
 * routes like any other.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

import { startBridge } from '../../ui-bridge.ts';

async function withBridge(fn: (url: string, forgeRoot: string) => Promise<void>): Promise<void> {
  const forgeRoot = mkdtempSync(join(tmpdir(), 'bridge-no-hooks-'));
  const { url, close } = await startBridge({ forgeRoot, port: 0 });
  try {
    await fn(url, forgeRoot);
  } finally {
    await close();
    rmSync(forgeRoot, { recursive: true, force: true });
  }
}

const PUSH = JSON.stringify({ repository: { full_name: 'acme/widgets' }, ref: 'refs/heads/main' });

test('POST /api/hooks/<id> without the CSRF header is refused 403, like every other write', async () => {
  await withBridge(async (url, forgeRoot) => {
    const res = await fetch(`${url}/api/hooks/any-hook`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-github-event': 'push', 'x-hub-signature-256': 'sha256=00' },
      body: PUSH,
    });
    assert.equal(res.status, 403, 'a server-to-server delivery carries no CSRF header, and nothing exempts it');
    assert.equal(existsSync(join(forgeRoot, '_queue', 'flow-runs')), false, 'nothing is staged');
  });
});

test('POST /api/hooks/<id> with the CSRF header is an unknown route and stages nothing', async () => {
  await withBridge(async (url, forgeRoot) => {
    const res = await fetch(`${url}/api/hooks/any-hook`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-forge-csrf': '1', 'x-github-event': 'push' },
      body: PUSH,
    });
    assert.equal(res.status, 404);
    assert.equal(existsSync(join(forgeRoot, '_queue', 'flow-runs')), false, 'nothing is staged');
  });
});

test('GET /api/triggers is an unknown route', async () => {
  await withBridge(async (url) => {
    const res = await fetch(`${url}/api/triggers`);
    assert.equal(res.status, 404);
  });
});
