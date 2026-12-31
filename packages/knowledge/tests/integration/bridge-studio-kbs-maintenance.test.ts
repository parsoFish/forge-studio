/**
 * Integration tests for `POST /api/studio/kbs/:id/maintenance` (fix-agent ·
 * index) and the agent-fix run-state GET.
 *
 * Split out of `bridge-studio-kbs.test.ts` in M4. Shared support lives in
 * `./test-fixtures/bridge-studio-kbs.ts`.
 */

import { refusingSessionStatusIo } from '../test-fixtures/session-status-io.ts';
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';

import type { IncomingMessage, ServerResponse } from 'node:http';

import { dispatchRoute } from '@forge/kernel';
import { knowledgeRoutes, type KnowledgeRouteContext } from '../../routes.ts';

import { writeKbDrainStatus } from '../../kb-drain-store.ts';

import { resolutionCounts } from '../../brain-lint.ts';
import { collectKbFindings, runBrainLintFullMemoized } from '../../kb-lint-summary.ts';
import {
  setupSharedForge,
  makeIsolatedForge,
  seedProjectBrain,
} from './test-fixtures/bridge-studio-kbs.ts';

let forgeRoot: string;

before(async () => {
  const shared = await setupSharedForge();
  forgeRoot = shared.root;
});

after(async () => {
  rmSync(forgeRoot, { recursive: true, force: true });
});

/**
 * `post`/`get`/`terminalState` drive the CARVED HANDLERS directly — no bridge
 * (COMMON §5: a package test never boots one). The `{status, json}` shape is
 * preserved so every assertion below is byte-for-byte what it was over HTTP.
 * Not tested here any more, deliberately: origin/CSRF/404-fallthrough — the
 * HOST's policy, tested in `cli/*.test.ts`.
 */
const routes = knowledgeRoutes({
  sessionStatusIo: refusingSessionStatusIo,
  listFlowIds: () => ['forge-develop'],
  listFlowBandIds: () => ['review-band', 'integrate-band'],
  // M4 ruling 86: the real fix turn is injected by the assembly, so route
  // tests declare one. It THROWS: no assertion in this file expects a fix turn
  // to be dispatched, and a stub that returned a plausible result would let a
  // future change dispatch one here unnoticed.
  runFixTurn: async () => {
    throw new Error('unexpected brain-fix dispatch in this test');
  },
  // M7-C U8 (bead forge-u8y2): REQUIRED, same shape as `runFixTurn` above.
  // This file exercises maintenance routes, never runs/drain.
  sessionIsReadable: () => {
    throw new Error('unexpected session-readability probe call in this test');
  },
  isTurnAlive: () => false,
});

const mockReq = () => ({ headers: {} }) as unknown as IncomingMessage;

function mockRes(): { res: ServerResponse; captured: { status: number | null; body: string } } {
  const captured: { status: number | null; body: string } = { status: null, body: '' };
  const res = {
    writeHead(status: number) { captured.status = status; return res; },
    end(payload?: string) { if (payload !== undefined) captured.body = payload; return res; },
  } as unknown as ServerResponse;
  return { res, captured };
}

async function drive(root: string, path: string, method: string, body: unknown = {}): Promise<{ status: number; json: Record<string, unknown> }> {
  const { res, captured } = mockRes();
  const ctx: KnowledgeRouteContext = {
    forgeRoot: root,
    logsRoot: join(root, '_logs'),
    readBody: async () => body,
  };
  const matched = await dispatchRoute(routes, mockReq(), res, ctx, path, method);
  if (!matched) return { status: 404, json: {} };
  return { status: captured.status ?? 0, json: JSON.parse(captured.body || '{}') as Record<string, unknown> };
}

async function post(path: string, body?: Record<string, unknown>): Promise<{ status: number; json: Record<string, unknown> }> {
  return drive(forgeRoot, path, 'POST', body ?? {});
}

async function get(path: string): Promise<{ status: number; json: Record<string, unknown> }> {
  return drive(forgeRoot, path, 'GET');
}

/** The KB-scoped lint read — the oracle the index assertions count with. */
function lintAt(root: string, kbId: string): { status: number; json: Record<string, unknown> } {
  const scoped = collectKbFindings(root, kbId, runBrainLintFullMemoized(root).findings);
  return { status: 200, json: { ok: true, findings: scoped, total: scoped.length, counts: resolutionCounts(scoped) } };
}

test('POST /api/studio/kbs/:id/maintenance op=index → 200 ok:true', async () => {
  const { status, json } = await post('/api/studio/kbs/cycles/maintenance', { op: 'index' });
  assert.equal(status, 200, JSON.stringify(json));
  assert.equal(json['ok'], true);
});

test('POST /api/studio/kbs/:id/maintenance op=bogus → 400', async () => {
  const { status } = await post('/api/studio/kbs/cycles/maintenance', { op: 'bogus' });
  assert.equal(status, 400);
});

test('op=fix-agent rejects a missing file (400)', async () => {
  const { status } = await post('/api/studio/kbs/cycles/maintenance', { op: 'fix-agent', check: 'checkSourceLinks', kind: 'links.broken' });
  assert.equal(status, 400);
});

test('op=fix-agent rejects a file outside brain/ (path-guard, 400)', async () => {
  const { status } = await post('/api/studio/kbs/cycles/maintenance', { op: 'fix-agent', file: '/etc/passwd', check: 'x', kind: 'y' });
  assert.equal(status, 400);
});

test('R5-01-F1: FORGE_DRY_BRIDGE=1 refuses op=fix-agent with the typed 409, no run dispatched', async () => {
  const prior = process.env.FORGE_DRY_BRIDGE;
  process.env.FORGE_DRY_BRIDGE = '1';
  try {
    const { status, json } = await post('/api/studio/kbs/cycles/maintenance', {
      op: 'fix-agent', file: join(forgeRoot, 'brain', 'cycles', 'themes', 'test-theme.md'),
      check: 'checkSourceLinks', kind: 'links.broken',
    });
    assert.equal(status, 409, JSON.stringify(json));
    assert.deepEqual(json, {
      error: 'dry-bridge',
      route: '/api/studio/kbs/:id/maintenance (op=fix-agent)',
      method: 'POST',
      action: 'spawn-agent',
    });
  } finally {
    if (prior === undefined) delete process.env.FORGE_DRY_BRIDGE;
    else process.env.FORGE_DRY_BRIDGE = prior;
  }
});

test('HIGH-1 (row 206 follow-up): op=fix-agent refuses with 409 while a drain job is active for this kb, exactly as op=index/consolidate do, no run dispatched', async () => {
  // `kbDrainRunIdsFor` requires the runId itself to start with `<kbId>-drain-`
  // (bridge-studio-kb-drain-store.ts's own convention).
  const runId = `cycles-drain-${Date.now()}`;
  writeKbDrainStatus(forgeRoot, runId, {
    kbId: 'cycles', state: 'running', round: 1, counts: { auto: 0, agent: 0, user: 0 },
    perFinding: [], costUsd: 0, updatedAt: new Date().toISOString(), startedAt: new Date().toISOString(),
    maxRounds: 5, maxCostUsd: 2,
  });
  try {
    const { status, json } = await post('/api/studio/kbs/cycles/maintenance', {
      op: 'fix-agent', file: join(forgeRoot, 'brain', 'cycles', 'themes', 'test-theme.md'),
      check: 'checkSourceLinks', kind: 'links.broken',
    });
    assert.equal(status, 409, JSON.stringify(json));
    assert.match(String(json['error']), /drain-to-green run is active/);
    assert.equal(json['runId'], runId);
  } finally {
    rmSync(join(forgeRoot, '_logs', `_kb-drain-${runId}`), { recursive: true, force: true });
  }
});

test('GET fix-agent/:runId for an unknown run → running', async () => {
  const { status, json } = await get('/api/studio/kbs/cycles/fix-agent/nonexistent-run-123');
  assert.equal(status, 200, JSON.stringify(json));
  assert.equal(json['state'], 'running');
});

// ---------------------------------------------------------------------------
// Write isolation of op=index's deterministic repair. A scope that kept any
// finding whose path merely CONTAINS the kb id (a substring match) would let
// the repair for project brain "alpha" append a link line into
// brain/projects/alpha-two/patterns.md. The scope must be an exact
// resolved-dir match, for the read (count) and for the write.
// ---------------------------------------------------------------------------
test('op=index on "alpha" links alpha\'s own unlisted themes and leaves sibling "alpha-two" byte-unchanged', async () => {
  const iso = await makeIsolatedForge();
  try {
    seedProjectBrain(iso.root, 'alpha', ['a-one', 'a-two']);
    seedProjectBrain(iso.root, 'alpha-two', ['b-one']);
    const alphaTwoIndex = join(iso.root, 'brain', 'projects', 'alpha-two', 'patterns.md');
    const projectIndexFindings = (kbId: string): number =>
      (lintAt(iso.root, kbId).json['findings'] as Array<{ check?: string }>).filter((f) => f.check === 'checkProjectBrainIndexes').length;

    // Fixture preconditions, before any verdict.
    const before = readFileSync(alphaTwoIndex, 'utf8');
    assert.ok(!before.includes('b-one'), 'precondition: alpha-two index must not already link b-one');
    assert.equal(projectIndexFindings('alpha'), 2, 'precondition: alpha must have its 2 unlisted-theme findings');
    assert.equal(projectIndexFindings('alpha-two'), 1, 'precondition: alpha-two must have exactly 1 project-index finding');

    const { status, json } = await drive(iso.root, '/api/studio/kbs/alpha/maintenance', 'POST', { op: 'index' });
    assert.equal(status, 200, JSON.stringify(json));

    assert.equal(readFileSync(alphaTwoIndex, 'utf8'), before, 'op=index on "alpha" mutated sibling "alpha-two" patterns.md');
    assert.equal(projectIndexFindings('alpha-two'), 1, 'op=index on "alpha" cleared alpha-two\'s finding');
    assert.equal(projectIndexFindings('alpha'), 0, 'alpha\'s own unlisted themes must be linked');
  } finally {
    rmSync(iso.root, { recursive: true, force: true });
  }
});
