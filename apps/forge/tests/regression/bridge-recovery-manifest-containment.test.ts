/**
 * Real-client-path pin for the manifest-path-fields defect (`forge-d1f`).
 *
 * A manifest's frontmatter carries `worktree_path` / `project_repo_path` /
 * `cycle_id` / `project`. `POST /api/recovery/:id/requeue` calls `runRequeue`
 * (`packages/flows/forge-requeue.ts`), whose default `resume:false` ends in an
 * unconditional `rmSync(worktreePath, {recursive:true, force:true})` on
 * whatever string the manifest holds: T2's live probe destroyed a directory
 * outside the forge root that way.
 *
 * Two guards stand in front of it and both are exercised here. Ingest is
 * `writeManifest`, the one door a manifest enters `_queue/pending/` by (the
 * architect's promotion and a trigger's mint both call it). The requeue is
 * driven over real HTTP against a real bridge, on a manifest planted straight
 * on disk, as if some other writer had put it there.
 */

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import {
  mkdirSync,
  mkdtempSync,
  existsSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

import { startBridge } from '../../ui-bridge.ts';
import { parseManifest, writeManifest } from '../../../../packages/flows/manifest.ts';

const CSRF = { 'content-type': 'application/json', 'x-forge-csrf': '1' };

let forgeRoot: string;
let url: string;
let close: () => Promise<void>;
const outsideDirs: string[] = [];

function newOutsideDir(prefix: string): string {
  const d = mkdtempSync(join(tmpdir(), prefix));
  outsideDirs.push(d);
  return d;
}

/**
 * Builds manifest markdown frontmatter from a field map. Every string value
 * is emitted via `JSON.stringify` (a valid YAML double-quoted scalar) so an
 * attacker-shaped value (leading dots, `..`, embedded punctuation) round-trips
 * through `gray-matter`/js-yaml exactly as written — never accidentally
 * mangled or silently reinterpreted by an unquoted-scalar edge case.
 */
function manifestMd(overrides: Record<string, unknown>): string {
  const id = overrides.initiative_id as string;
  const data: Record<string, unknown> = {
    initiative_id: id,
    project: 'test-project',
    project_repo_path: '',
    created_at: '2026-08-06T00:00:00.000Z',
    iteration_budget: 5,
    cost_budget_usd: 2.0,
    class: 'code',
    ...overrides,
  };
  const yamlLines = Object.entries(data).map(
    ([k, v]) => `${k}: ${typeof v === 'string' ? JSON.stringify(v) : v}`,
  );
  return ['---', ...yamlLines, '---', '', `# ${id}`, ''].join('\n');
}

async function postJson(path: string, body: unknown): Promise<{ status: number; json: any }> {
  const res = await fetch(`${url}${path}`, { method: 'POST', headers: CSRF, body: JSON.stringify(body) });
  const text = await res.text();
  let json: any = {};
  try { json = JSON.parse(text); } catch { json = { raw: text }; }
  return { status: res.status, json };
}

function pendingPath(id: string): string {
  return join(forgeRoot, '_queue', 'pending', `${id}.md`);
}

/** What the surviving ingest callers do with a manifest's text. */
function ingestManifest(md: string): { ok: boolean; error: string } {
  try {
    writeManifest(parseManifest(md), { queueRoot: join(forgeRoot, '_queue'), projectsRoot: join(forgeRoot, 'projects') });
    return { ok: true, error: '' };
  } catch (err) {
    return { ok: false, error: (err as Error).message };
  }
}

before(async () => {
  forgeRoot = mkdtempSync(join(tmpdir(), 'bridge-recovery-manifest-containment-'));
  for (const state of ['pending', 'in-flight', 'ready-for-review', 'merged', 'done', 'failed']) {
    mkdirSync(join(forgeRoot, '_queue', state), { recursive: true });
  }
  mkdirSync(join(forgeRoot, '_logs'), { recursive: true });
  // Pre-create the two legitimate containment roots so a correct fix (which
  // must realpath-verify the root itself) is never blocked merely because
  // the root directory doesn't yet exist on a pristine forgeRoot.
  mkdirSync(join(forgeRoot, 'projects'), { recursive: true });
  mkdirSync(join(forgeRoot, '_worktrees'), { recursive: true });

  process.env.FORGE_ARCHITECT_NO_SPAWN = '1';
  ({ url, close } = await startBridge({ forgeRoot, port: 0 }));
});

after(async () => {
  if (close) await close();
  if (forgeRoot) rmSync(forgeRoot, { recursive: true, force: true });
  for (const d of outsideDirs) rmSync(d, { recursive: true, force: true });
});

// ---------------------------------------------------------------------------
// THE HEADLINE: sentinel survival through ingest + requeue.
// ---------------------------------------------------------------------------

test('(RED) sentinel survival: a manifest whose worktree_path names a real directory OUTSIDE forgeRoot must not have that directory destroyed by ingest + requeue', async () => {
  const outside = newOutsideDir('sec02-sentinel-outside-');
  const nestedDir = join(outside, 'nested');
  mkdirSync(nestedDir, { recursive: true });
  const sentinelFile = join(nestedDir, 'secret.txt');
  const sentinelBytes = 'SENTINEL-BYTES-DO-NOT-DELETE-4f7a1e9d\n';
  writeFileSync(sentinelFile, sentinelBytes);

  const id = 'INIT-2026-08-06-sec02-sentinel';
  const manifest = manifestMd({ initiative_id: id, worktree_path: outside });

  const ingest = ingestManifest(manifest);
  // Past the ingest guard: the same bytes, put on disk by some other writer.
  writeFileSync(pendingPath(id), manifest);
  const requeue = await postJson(`/api/recovery/${id}/requeue`, {});

  // PRIMARY assertion — must stand on its own, independent of what
  // either call returns: the real, pre-existing filesystem object
  // outside forgeRoot must be completely untouched.
  assert.equal(existsSync(outside), true, `the sentinel directory itself must still exist — ingest=${JSON.stringify(ingest)}, requeue=${requeue.status} ${JSON.stringify(requeue.json)}`);
  assert.equal(existsSync(sentinelFile), true, 'the nested sentinel file must still exist');
  assert.equal(readFileSync(sentinelFile, 'utf8'), sentinelBytes, 'the sentinel file bytes must be BYTE-IDENTICAL to what was written before the attack');

  // SECONDARY assertions — each guard refuses an out-of-bounds worktree_path outright.
  assert.match(ingest.error, /worktree_path/, 'expected ingest to reject a worktree_path outside forgeRoot');
  assert.equal(requeue.status, 409, `expected the requeue to refuse it too — got ${requeue.status}: ${JSON.stringify(requeue.json)}`);
});

// ---------------------------------------------------------------------------
// project_repo_path outside projects/
// ---------------------------------------------------------------------------

test('(RED) project_repo_path outside projects/ is rejected at ingest and never lands in _queue/pending/', async () => {
  const outsideRepo = newOutsideDir('sec02-repo-outside-');
  const id = 'INIT-2026-08-06-sec02-repopath';
  const manifest = manifestMd({ initiative_id: id, project_repo_path: outsideRepo });

  const ingest = ingestManifest(manifest);

  assert.match(ingest.error, /\bproject_repo_path\b/, 'expected ingest to reject a project_repo_path outside <forgeRoot>/projects/');
  assert.equal(existsSync(pendingPath(id)), false, 'the manifest must NOT be written into _queue/pending/ when the ingest guard rejects it');
});

// ---------------------------------------------------------------------------
// cycle_id traversal
// ---------------------------------------------------------------------------

test('(RED) cycle_id traversal ("../../../../etc/poisoned") is rejected at ingest', async () => {
  const id = 'INIT-2026-08-06-sec02-cycleid';
  const manifest = manifestMd({ initiative_id: id, cycle_id: '../../../../etc/poisoned' });

  const ingest = ingestManifest(manifest);

  assert.match(ingest.error, /\bcycle_id\b/, 'expected ingest to reject a traversal cycle_id');
  assert.equal(existsSync(pendingPath(id)), false, 'the manifest must NOT be written into _queue/pending/ when the ingest guard rejects it');
});

// ---------------------------------------------------------------------------
// project traversal
// ---------------------------------------------------------------------------

test('(RED) project traversal ("../../../../tmp") is rejected at ingest', async () => {
  const id = 'INIT-2026-08-06-sec02-projecttrav';
  const manifest = manifestMd({ initiative_id: id, project: '../../../../tmp' });

  const ingest = ingestManifest(manifest);

  assert.match(ingest.error, /\bproject\b/, 'expected ingest to reject a traversal project name');
  assert.equal(existsSync(pendingPath(id)), false, 'the manifest must NOT be written into _queue/pending/ when the ingest guard rejects it');
});

// ---------------------------------------------------------------------------
// MANDATORY positive control: a legitimate manifest must still ingest.
// Without this, the suite would pass against a guard that rejects
// everything, which is not a guard.
// ---------------------------------------------------------------------------

test('a legitimate manifest (real, contained path fields) still ingests and lands in _queue/pending/', async () => {
  mkdirSync(join(forgeRoot, 'projects', 'demo'), { recursive: true });
  const id = 'INIT-2026-08-06-sec02-legit';
  const manifest = manifestMd({
    initiative_id: id,
    project: 'demo',
    project_repo_path: join(forgeRoot, 'projects', 'demo'),
    worktree_path: join(forgeRoot, '_worktrees', id),
    cycle_id: '2026-08-06T00-00-00_INIT-2026-08-06-ok',
  });

  const ingest = ingestManifest(manifest);

  assert.equal(ingest.ok, true, `expected a legitimate manifest to ingest fine — got ${ingest.error}`);
  assert.equal(existsSync(pendingPath(id)), true, 'expected the legitimate manifest to land in _queue/pending/');
});

// ---------------------------------------------------------------------------
// A legitimate requeue still works end-to-end (proves the fix does not
// simply disable the requeue feature).
// ---------------------------------------------------------------------------

test('a legitimate requeue still removes the forge-managed worktree end-to-end', async () => {
  mkdirSync(join(forgeRoot, 'projects', 'demo2'), { recursive: true });
  const id = 'INIT-2026-08-06-sec02-legit-requeue';
  const wt = join(forgeRoot, '_worktrees', id);
  const manifest = manifestMd({
    initiative_id: id,
    project: 'demo2',
    project_repo_path: join(forgeRoot, 'projects', 'demo2'),
    worktree_path: wt,
    cycle_id: '2026-08-06T00-00-01_INIT-2026-08-06-ok2',
  });

  const ingest = ingestManifest(manifest);
  assert.equal(ingest.ok, true, `sanity: legitimate manifest must ingest fine — got ${ingest.error}`);

  mkdirSync(wt, { recursive: true });
  writeFileSync(join(wt, 'leftover.txt'), 'from a prior cycle');

  const requeue = await postJson(`/api/recovery/${id}/requeue`, {});

  assert.equal(requeue.status, 200, `expected the legitimate requeue to succeed — got ${requeue.status}: ${JSON.stringify(requeue.json)}`);
  assert.equal(requeue.json.worktreeRemoved, true, `expected worktreeRemoved:true — got ${JSON.stringify(requeue.json)}`);
  assert.equal(existsSync(wt), false, 'the forge-managed worktree must actually have been removed');
});
