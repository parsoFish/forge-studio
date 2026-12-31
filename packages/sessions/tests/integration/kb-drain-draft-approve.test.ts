/**
 * The drain, end to end, through the one approval an operator still gives.
 *
 * A drain round whose agent fix rewrites theme PROSE never lands the edit: it
 * restores the file and parks the proposal as a `kb-cleanup` session at
 * `awaiting-approval` (`mintKbCleanupDraftSession`). This suite drives that
 * whole road with only the fix turn stubbed:
 *
 *   real `runKbDrain`  →  the draft session on disk  →  this package's real
 *   route table (`POST /api/studio/sessions/kb-cleanup/:sid/awaiting-approval-verdict`)
 *   →  the theme file on disk and the session's terminal phase.
 *
 * `runKbDrain` is not on knowledge's public door, so it is reached by a
 * relative path — the precedent `packages/sessions/tests/regression/kb-drain-gate-regression.test.ts`
 * sets, and for the same reason (sessions is the higher rank; the subject
 * under test spans both packages).
 *
 * The last case also READS the parked session the way Studio does
 * (`GET /api/studio/sessions/kb-cleanup/:sid`). That read derives each plan
 * action's state from a live lint pass over the KB
 * (`computeAgentCleanupFindings`), not from anything the drain stored, so the
 * case puts a real over-cap theme on disk and stubs nothing on the read side.
 *
 * The brain-fix turn the route deps carry THROWS (`affordanceDeps`'s default):
 * approving a drain draft writes files and dispatches no agent, and a case
 * that silently started one would fail here by name.
 *
 * RUN: node --experimental-strip-types --test packages/sessions/tests/integration/kb-drain-draft-approve.test.ts
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';

import { noKbEdits } from '@forge/knowledge';
import type { Finding } from '@forge/knowledge';
import { runKbDrain } from '../../../knowledge/bridge-studio-kb-drain.ts';
import { guardedReadSessionStatus, guardedWriteSessionStatus } from '../../session-status-io.ts';
import type { SessionsRouteDeps } from '../../routes.ts';
import { affordanceDeps, getAt, postAt } from './test-fixtures/affordance-handler.ts';

const REPO_ROOT = fileURLToPath(new URL('../../../..', import.meta.url));

const THEME_BEFORE = [
  '---',
  'title: Brain read policy',
  'description: who reads what',
  'category: decision',
  'created_at: 2026-05-26',
  'updated_at: 2026-07-17',
  '---',
  '',
  '## Policy',
  '',
  'Planners read Brain 2 plus the cycle Brain 3. The reviewer additionally',
  'gains a per-KB advisory read of any review-band flow KB (amended',
  '2026-08-09, SPEC §4 / R1-06).',
  '',
  'See [brain policy](../../docs/reference/brain-policy.md).',
  '',
].join('\n');

/** The agent's proposal: the same theme with its prose condensed, link kept. */
const THEME_CONDENSED = [
  ...THEME_BEFORE.split('\n').slice(0, 10),
  '',
  'See [brain policy](../../docs/reference/brain-policy.md).',
  '',
].join('\n');

/** The same theme with 66 more lines of prose: over the soft cap of 60 body
 *  lines, so the REAL lint reports `length.soft-cap` on it while it is on disk. */
const THEME_OVER_CAP = [
  ...THEME_BEFORE.split('\n').slice(0, 10),
  ...Array.from({ length: 66 }, (_, i) => `Reader rule ${i + 1} is spelled out on a line of its own.`),
  '',
  'See [brain policy](../../docs/reference/brain-policy.md).',
  '',
].join('\n');

let forgeRoot: string;
let deps: SessionsRouteDeps;

before(() => {
  forgeRoot = mkdtempSync(join(tmpdir(), 'kb-drain-draft-approve-'));
  mkdirSync(join(forgeRoot, '_logs'), { recursive: true });
  mkdirSync(join(forgeRoot, 'skills'), { recursive: true });
  mkdirSync(join(forgeRoot, 'projects'), { recursive: true });
  mkdirSync(join(forgeRoot, 'studio', 'hooks'), { recursive: true });
  writeFileSync(
    join(forgeRoot, 'studio', 'catalog.yaml'),
    ['sdks: []', 'models: []', 'tools: []', 'mcps: []', 'guards: []', 'community-skills: []', ''].join('\n'),
  );
  // The REAL, checked-in session-kinds.yaml: the verdicts the route accepts
  // for a kb-cleanup session are the ones that row declares.
  writeFileSync(join(forgeRoot, 'studio', 'session-kinds.yaml'), readFileSync(join(REPO_ROOT, 'studio', 'session-kinds.yaml'), 'utf8'));
  deps = affordanceDeps(forgeRoot);
});

after(() => {
  if (forgeRoot) rmSync(forgeRoot, { recursive: true, force: true });
});

/** One project-bound KB holding one theme, lint-clean apart from the finding
 *  each case injects (mirrors knowledge's own gate fixture). */
function makeKb(kbId: string, theme: string = THEME_BEFORE): { themeFile: string } {
  const brainDir = join(forgeRoot, 'brain', 'projects', kbId);
  mkdirSync(join(brainDir, 'themes'), { recursive: true });
  writeFileSync(join(brainDir, 'kb.yaml'), `id: ${kbId}\nname: ${kbId}\nbinding: { kind: project, ref: ${kbId} }\ndesc: drain draft fixture.\n`);
  const themeFile = join(brainDir, 'themes', 'brain-read-policy.md');
  writeFileSync(themeFile, theme);
  mkdirSync(join(forgeRoot, 'brain', 'projects', 'docs', 'reference'), { recursive: true });
  writeFileSync(join(forgeRoot, 'brain', 'projects', 'docs', 'reference', 'brain-policy.md'), '# Brain policy (fixture)\n');
  writeFileSync(join(brainDir, 'decisions.md'), '# Decisions\n\n- [brain-read-policy](./themes/brain-read-policy.md)\n');
  mkdirSync(join(forgeRoot, 'projects', kbId), { recursive: true });
  return { themeFile };
}

/** Runs the REAL drain over `kbId` with a fix turn that condenses the theme,
 *  and returns the one draft session it parked. */
async function drainToDraft(kbId: string, themeFile: string): Promise<{ sessionId: string; sessionDir: string; drainState: string }> {
  const finding: Finding & { check: string; kind: string } = {
    category: 'flag', file: themeFile,
    message: 'theme exceeds the soft line cap', check: 'checkLengthSoftCap',
    kind: 'length.soft-cap', resolution: 'agent',
  };
  const status = await runKbDrain(forgeRoot, kbId, `${kbId}-drain-e2e`, {
    sessionStatusIo: { read: guardedReadSessionStatus, write: guardedWriteSessionStatus },
    lint: () => ({ findings: [finding] }),
    applyAutoFixes: () => ({ applied: [], skipped: [], rounds: 0, remaining: [finding] }),
    runFixTurn: async (input) => {
      writeFileSync(themeFile, THEME_CONDENSED);
      return { runId: input.runId, cleared: true, costUsd: 0.03, editAudit: noKbEdits() };
    },
    heartbeatMs: 0,
  });
  const anchor = join(forgeRoot, '_logs', '_sessions', kbId, '_kb-cleanup');
  const sids = readdirSync(anchor);
  assert.equal(sids.length, 1, `the drain must park exactly one draft session — got ${JSON.stringify(sids)}`);
  return { sessionId: sids[0], sessionDir: join(anchor, sids[0]), drainState: status.state };
}

const readStatus = (sessionDir: string): Record<string, unknown> =>
  JSON.parse(readFileSync(join(sessionDir, 'status.json'), 'utf8')) as Record<string, unknown>;

const verdictUrl = (sessionId: string): string =>
  `/api/studio/sessions/kb-cleanup/${encodeURIComponent(sessionId)}/awaiting-approval-verdict`;

type CleanupPlanRead = { artifact: { kind: string; actions: Array<{ kind: string; target: string; state: string }>; openFindingCount: number } };

/** The session as Studio reads it: `GET /api/studio/sessions/kb-cleanup/:sid`. */
async function readSession(kbId: string, sessionId: string): Promise<CleanupPlanRead['artifact']> {
  const res = await getAt(forgeRoot, `/api/studio/sessions/kb-cleanup/${encodeURIComponent(sessionId)}?project=${encodeURIComponent(kbId)}`, deps);
  assert.equal(res.status, 200, `expected 200, got ${res.status}: ${res.text}`);
  return res.json<CleanupPlanRead>().artifact;
}

test('drain → draft → approve: the drain parks a prose edit, and approving the session writes exactly that draft and ends at applied', async () => {
  const kbId = 'e2e-approve-kb';
  const { themeFile } = makeKb(kbId);
  const { sessionId, sessionDir, drainState } = await drainToDraft(kbId, themeFile);

  // The drain itself landed nothing and is waiting on the operator.
  assert.equal(drainState, 'needs-you');
  assert.equal(readFileSync(themeFile, 'utf8'), THEME_BEFORE, 'the prose edit must not be on disk before approval');
  const parked = readStatus(sessionDir);
  assert.equal(parked['phase'], 'awaiting-approval');
  assert.equal(parked['origin'], 'kb-drain');
  assert.match(readFileSync(join(sessionDir, 'plan', 'cleanup-plan.md'), 'utf8'), /```diff/, 'the operator is shown a diff');

  const res = await postAt(forgeRoot, verdictUrl(sessionId), { project: kbId, verdict: 'approve' }, deps);
  assert.equal(res.status, 200, `expected 200, got ${res.status}: ${res.text}`);
  const body = res.json<{ ok: boolean; runId: string }>();
  assert.equal(body.ok, true);
  assert.ok(body.runId.startsWith(`${kbId}-draftapply-`), `the run is a draft apply, got: ${body.runId}`);

  assert.equal(readFileSync(themeFile, 'utf8'), THEME_CONDENSED, 'approval writes the parked draft byte for byte');
  const applied = readStatus(sessionDir);
  assert.equal(applied['phase'], 'applied');
  assert.deepEqual(applied['finalized'], { kind: 'kb', id: kbId }, 'the session keeps a pointer at the KB it changed');
  // No agent run was started by the approval: a draft apply leaves no brain-fix log dir.
  assert.deepEqual(readdirSync(join(forgeRoot, '_logs')).filter((d) => d.startsWith(`_brainfix-${kbId}-`)), []);
});

test('drain → draft → two concurrent approves: exactly one 200 and one 409, the draft is applied once, the session never sticks at applying', async () => {
  const kbId = 'e2e-race-kb';
  const { themeFile } = makeKb(kbId);
  const { sessionId, sessionDir } = await drainToDraft(kbId, themeFile);

  const [a, b] = await Promise.all([
    postAt(forgeRoot, verdictUrl(sessionId), { project: kbId, verdict: 'approve' }, deps),
    postAt(forgeRoot, verdictUrl(sessionId), { project: kbId, verdict: 'approve' }, deps),
  ]);
  assert.deepEqual([a.status, b.status].sort((x, y) => x - y), [200, 409], `bodies: ${a.text} / ${b.text}`);
  assert.equal(readStatus(sessionDir)['phase'], 'applied');
  assert.equal(readFileSync(themeFile, 'utf8'), THEME_CONDENSED);

  // A third approve, after the fact, is refused by phase and changes nothing.
  const late = await postAt(forgeRoot, verdictUrl(sessionId), { project: kbId, verdict: 'approve' }, deps);
  assert.notEqual(late.status, 200, 'an applied session accepts no further verdict');
  assert.equal(readStatus(sessionDir)['phase'], 'applied');
});

test('drain → draft → reject: the session ends at rejected and the theme is byte-unchanged', async () => {
  const kbId = 'e2e-reject-kb';
  const { themeFile } = makeKb(kbId);
  const { sessionId, sessionDir } = await drainToDraft(kbId, themeFile);

  const res = await postAt(forgeRoot, verdictUrl(sessionId), { project: kbId, verdict: 'reject' }, deps);
  assert.equal(res.status, 200, `expected 200, got ${res.status}: ${res.text}`);
  assert.equal(readStatus(sessionDir)['phase'], 'rejected');
  assert.equal(readFileSync(themeFile, 'utf8'), THEME_BEFORE, 'a rejected draft writes nothing');
  assert.ok(existsSync(join(sessionDir, 'drafts', '0.md')), 'the rejected draft stays on disk as the record');
});

test('drain → draft → approve after the theme changed underneath: the apply refuses, the session stays approvable, nothing is overwritten', async () => {
  const kbId = 'e2e-stale-kb';
  const { themeFile } = makeKb(kbId);
  const { sessionId, sessionDir } = await drainToDraft(kbId, themeFile);

  // While the session waits, the theme gains a real edge the draft does not have.
  mkdirSync(join(forgeRoot, 'brain', 'projects', kbId, 'themes'), { recursive: true });
  writeFileSync(join(forgeRoot, 'brain', 'projects', kbId, 'themes', 'other.md'), THEME_BEFORE.replace('Brain read policy', 'Other'));
  const grown = THEME_BEFORE.replace("updated_at: 2026-07-17", "updated_at: 2026-07-17\nrelated_themes: [other]");
  writeFileSync(themeFile, grown);

  const res = await postAt(forgeRoot, verdictUrl(sessionId), { project: kbId, verdict: 'approve' }, deps);
  assert.equal(res.status, 500, `a stale draft must be refused, got ${res.status}: ${res.text}`);
  assert.match(res.text, /no longer sound/);
  assert.equal(readFileSync(themeFile, 'utf8'), grown, 'the file as it stands now is not overwritten');
  assert.equal(readStatus(sessionDir)['phase'], 'awaiting-approval', 'the claim is released, not left at applying');
});

test('drain → draft → read: the session read reports the action open while the lint finding stands on disk, and cleared once the approved draft removed it', async () => {
  const kbId = 'e2e-read-kb';
  // No lint stub on the read side: the route runs the real lint over this KB,
  // so the theme has to trip the soft cap for real.
  const { themeFile } = makeKb(kbId, THEME_OVER_CAP);
  const { sessionId } = await drainToDraft(kbId, themeFile);
  assert.equal(readFileSync(themeFile, 'utf8'), THEME_OVER_CAP, 'the drain restored the over-cap theme');
  const target = join('brain', 'projects', kbId, 'themes', 'brain-read-policy.md');

  const waiting = await readSession(kbId, sessionId);
  assert.equal(waiting.kind, 'cleanup-plan');
  assert.deepEqual(
    waiting.actions.map((a) => ({ kind: a.kind, target: a.target, state: a.state })),
    [{ kind: 'length.soft-cap', target, state: 'open' }],
    'a finding the lint still reports must never read as cleared',
  );
  assert.equal(waiting.openFindingCount, 1);

  const res = await postAt(forgeRoot, verdictUrl(sessionId), { project: kbId, verdict: 'approve' }, deps);
  assert.equal(res.status, 200, `expected 200, got ${res.status}: ${res.text}`);
  assert.equal(readFileSync(themeFile, 'utf8'), THEME_CONDENSED);

  const applied = await readSession(kbId, sessionId);
  assert.deepEqual(applied.actions.map((a) => a.state), ['cleared'], 'the same read follows the disk: the condensed theme is under the cap');
  assert.equal(applied.openFindingCount, 0);
});
