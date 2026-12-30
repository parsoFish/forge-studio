/**
 * Acceptance tests for the authoring finalize sequence (`runFinalize`,
 * packages/library/bridge-studio-authoring.ts), driven through the session
 * verdict door — the one HTTP path that reaches it (R4-21 phase 2, WI-2, D5:
 * finalize = the operator commit act).
 *
 * ---------------------------------------------------------------------------
 * THE CONTRACT THIS FILE PINS
 * ---------------------------------------------------------------------------
 *
 *  POST /api/studio/sessions/authoring/:sessionId/awaiting-review-verdict
 *  { project, verdict: 'approve', id } — NOTHING ELSE. Any other body field is
 *  DEAD DATA: the server never reads it, and the installed artifact is provably
 *  unaffected by it (WI2-4-wire below). The package KIND is not a field either:
 *  the door derives it from the staged marker file (SKILL.md / hook.yaml /
 *  template.md) — TBL-authoring-3 to -9 in
 *  apps/forge/tests/integration/bridge-studio-affordances.test.ts pin that derivation and the missing-`id` refusals.
 *
 *   (1) the door resolves the session under the guard, requires the
 *       `awaiting-review` affordance -> 409 otherwise, derives the kind -> 409
 *       when no marker file is staged, and checks the id's shape -> 400;
 *   (2) guarded-write package_id (= the request's `id`) + phase:'committing';
 *   (3) await the authoring turn — runs copyStagingToLibrary, landing the
 *       session's staging/ tree VERBATIM at
 *       <forgeRoot>/_interactive-library/<id>/ and advancing status to
 *       'committed'. This step is GENERIC — it does not understand skill vs.
 *       hook shape at all. A hook-specific defect (forbidden binding key, bad
 *       `on`, malformed hook.yaml) is therefore NOT caught here; it surfaces
 *       one step later, at (4).
 *   (4) read the landed _interactive-library/<id>/ through the guard and
 *       install:
 *         - skill -> installSkillPackage (DRAFT, never approved). `upstream` is
 *           SERVER-MINTED — never read from the request body — because the
 *           provenance of an authored package IS the session that authored it:
 *           `{ source: 'forge-authoring', ref: sessionId }`. A client-supplied
 *           `upstream` would be unverifiable (it asserts its own origin).
 *         - hook -> hook METADATA (`name, description, on, matcher?,
 *           permissions?`) is read from the DRAFTED hook.yaml at
 *           `_interactive-library/<id>/hook.yaml` — parsed server-side —
 *           NEVER from parallel request-body fields. The operator reviews the
 *           drafted hook.yaml in the session's file-package artifact pane (the
 *           ACTUAL thing that will ship); separate form fields would let the
 *           reviewed artifact and the installed one diverge — the
 *           declared-data-fails-open shape this codebase's own standing rule
 *           guards against. FORBIDDEN_HOOK_BINDING_KEYS /
 *           HOOK_LIFECYCLE_EVENTS run against the LANDED hook.yaml's fields.
 *   (5) { ok:true, kind, id }.
 *
 * ---------------------------------------------------------------------------
 * DESIGN CALLS
 * ---------------------------------------------------------------------------
 *
 *   1. `ctx.forgeRoot` resolution: the REAL, checked-in
 *      `studio/session-kinds.yaml` is copied byte-for-byte into the fixture
 *      forgeRoot at `before()` time.
 *   2. The negative hook tests assert the ARTIFACT that step (4) alone owns
 *      (`hooks/<id>/` absent); the session's recovery to `awaiting-review` is
 *      pinned separately (P5-P8).
 *   3. The session dir for these tests is seeded DIRECTLY (status.json +
 *      staging/ written by the test).
 *   4. Server-minted upstream shape: `{ source: 'forge-authoring', ref:
 *      <sessionId> }`, read back as `provenance.source` /
 *      `provenance.upstreamRef` — the shape `installSkillPackage` persists.
 *
 * Style: real bridge (startBridge) + HTTP, mirroring
 * apps/forge/tests/integration/bridge-studio-skills.test.ts / apps/forge/tests/integration/bridge-studio-hooks.test.ts's
 * tmp-forge-root harness.
 */

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { request } from 'node:http';
import { join } from 'node:path';
import { sessionDirSegments } from '@forge/kernel';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import matter from 'gray-matter';
import yaml from 'js-yaml';

import { startBridge } from '../../ui-bridge.ts';
import { fixtureFlowSource } from '../../../../packages/library/tests/test-fixtures/flow-fixture.ts';
import { FORBIDDEN_HOOK_BINDING_KEYS, HOOK_LIFECYCLE_EVENTS } from '../../../../packages/library/studio/hook-library.ts';
import { listTemplateLibrary } from '../../../../packages/library/studio/template-library.ts';
import { SCAFFOLD_READONLY } from '../../../../packages/library/bridge-studio-templates.ts';

// ---------------------------------------------------------------------------
// Fixture helpers
// ---------------------------------------------------------------------------

let forgeRoot: string;
let bridgeUrl: string;
let closeBridge: () => Promise<void>;

const REPO_ROOT = fileURLToPath(new URL('../../../..', import.meta.url));
const PROJECT = 'demoproj';

before(async () => {
  forgeRoot = mkdtempSync(join(tmpdir(), 'bridge-studio-authoring-amend2-'));

  for (const state of ['in-flight', 'done', 'failed', 'pending']) {
    mkdirSync(join(forgeRoot, '_queue', state), { recursive: true });
  }
  mkdirSync(join(forgeRoot, '_logs'), { recursive: true });
  mkdirSync(join(forgeRoot, 'skills'), { recursive: true });
  mkdirSync(join(forgeRoot, 'studio', 'hooks'), { recursive: true });
  // W8-B4/WI-3 — kind:'template' finalize writes into these two single-file
  // categories (project-scaffold is a whole directory tree, never a
  // finalize target — see the WI3 tests below).
  mkdirSync(join(forgeRoot, 'studio', 'artifact-templates'), { recursive: true });
  mkdirSync(join(forgeRoot, 'studio', 'demo-elements'), { recursive: true });
  mkdirSync(join(forgeRoot, 'projects', PROJECT), { recursive: true });
  writeFileSync(
    join(forgeRoot, 'studio', 'catalog.yaml'),
    ['sdks: []', 'models: []', 'tools: []', 'mcps: []', 'guards: []', 'community-skills: []', ''].join('\n'),
  );
  // Design call #1: the REAL, checked-in session-kinds.yaml — byte-for-byte,
  // not a hand-rolled duplicate of the "authoring" row.
  const realSessionKindsYaml = readFileSync(join(REPO_ROOT, 'studio', 'session-kinds.yaml'), 'utf8');
  writeFileSync(join(forgeRoot, 'studio', 'session-kinds.yaml'), realSessionKindsYaml);

  process.env.FORGE_ARCHITECT_NO_SPAWN = '1';
  const result = await startBridge({ forgeRoot, port: 0 });
  bridgeUrl = result.url;
  closeBridge = result.close;
});

after(async () => {
  if (closeBridge) await closeBridge();
  if (forgeRoot) rmSync(forgeRoot, { recursive: true, force: true });
});

/** Approves an authoring session through the session verdict door — the one
 *  HTTP path to `runFinalize`. `rest` is anything else a caller puts in the
 *  body. The path is sent as written (`node:http`, not `fetch`, which
 *  normalizes ".." away before it leaves the process), so `sessionId` reaches
 *  the server exactly as percent-encoded here. */
async function finalize(
  { sessionId, encodedSessionId = encodeURIComponent(sessionId), ...body }: { project: string; sessionId: string; encodedSessionId?: string; id: string; [rest: string]: unknown },
): Promise<Response> {
  const { hostname, port } = new URL(bridgeUrl);
  return new Promise((resolve, reject) => {
    const req = request(
      {
        hostname, port, method: 'POST',
        path: `/api/studio/sessions/authoring/${encodedSessionId}/awaiting-review-verdict`,
        headers: { 'content-type': 'application/json', 'x-forge-csrf': '1' },
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (c: Buffer) => chunks.push(c));
        res.on('end', () => resolve(new Response(Buffer.concat(chunks), { status: res.statusCode ?? 0 })));
      },
    );
    req.on('error', reject);
    req.end(JSON.stringify({ verdict: 'approve', ...body }));
  });
}

let sessionCounter = 0;
/** Seeds `<forgeRoot>/_logs/_sessions/<project>/_authoring/<sessionId>/status.json`
 *  (+ optional staging/ files) DIRECTLY at an arbitrary location — the
 *  finalize sequence's own job starts at whatever phase is seeded; see file
 *  header design call #3. Returns a fresh, never-reused sessionId so tests
 *  never collide. */
function seedAuthoringSession(opts: {
  project?: string;
  phase: string;
  packageId?: string;
  staging?: Record<string, string>;
}): { sessionId: string; sessionDir: string } {
  const project = opts.project ?? PROJECT;
  sessionCounter += 1;
  const sessionId = `2026-08-11T00-00-${String(sessionCounter).padStart(2, '0')}-fx`;
  const sessionDir = join(forgeRoot, '_logs', ...sessionDirSegments(project, '_authoring', sessionId));
  writeSeededSession(sessionDir, opts);
  return { sessionId, sessionDir };
}

/** Writes a session's status.json + staging/ files at an EXPLICIT directory —
 *  factored out of `seedAuthoringSession` so the containment tests below can
 *  plant an identical, genuinely-valid session at a NAIVE-JOIN escape target
 *  (proving a bypassed guard would actually succeed, not merely "no error"). */
function writeSeededSession(
  sessionDir: string,
  opts: { phase: string; packageId?: string; staging?: Record<string, string> },
): void {
  mkdirSync(sessionDir, { recursive: true });
  writeFileSync(
    join(sessionDir, 'status.json'),
    JSON.stringify(
      { session_id: 'seed', phase: opts.phase, ...(opts.packageId ? { package_id: opts.packageId } : {}) },
      null,
      2,
    ),
  );
  for (const [relPath, body] of Object.entries(opts.staging ?? {})) {
    const abs = join(sessionDir, 'staging', relPath);
    mkdirSync(join(abs, '..'), { recursive: true });
    writeFileSync(abs, body, 'utf8');
  }
}

function readStatusPhase(sessionDir: string): string {
  return (JSON.parse(readFileSync(join(sessionDir, 'status.json'), 'utf8')) as { phase: string }).phase;
}

/** P7 — a recursive listing of `root`, EXCLUDING `_logs/` (every attempted
 *  `runInteractiveTurn` call, success or failure, legitimately writes its
 *  own operational `events.jsonl` — a benign side effect unrelated to the
 *  containment property these tests pin). Used to assert "nothing else was
 *  created" without false-failing on that expected logging noise. */
function entriesExcludingLogs(root: string): string[] {
  return (readdirSync(root, { recursive: true } as { recursive: true }) as string[])
    .filter((p) => p !== '_logs' && !p.startsWith('_logs/'))
    .sort();
}

function hookYamlDraft(fields: Record<string, unknown>): string {
  return yaml.dump(fields);
}

// ===========================================================================
// D5 step 2 — the declared-stage fails-open kill-assertion: finalize at any
// phase OTHER than awaiting-review is a 409, never a silent 200.
// ===========================================================================

test('WI2-1: finalize at phase:"analyzing" -> 409, body naming the required phase; status.json and the filesystem are untouched', async () => {
  const { sessionId, sessionDir } = seedAuthoringSession({ phase: 'analyzing' });
  assert.equal(readStatusPhase(sessionDir), 'analyzing', 'arrange: seeded status must start in analyzing');

  const res = await finalize({ project: PROJECT, sessionId, id: 'should-not-install' });
  assert.equal(res.status, 409, `expected 409, got ${res.status}`);
  const body = (await res.json()) as { error?: string };
  assert.ok(body.error && /awaiting-review/.test(body.error), `409 body must name the required phase ("awaiting-review"), got: ${JSON.stringify(body)}`);

  assert.equal(readStatusPhase(sessionDir), 'analyzing', 'a 409 must leave status.json phase untouched — no committing/committed side effect');
  assert.equal(existsSync(join(forgeRoot, 'skills', 'should-not-install')), false, 'a refused finalize must write nothing to skills/');
});

// ===========================================================================
// D5 happy path (skill) — installs the LANDED package (from staging/ via
// copyStagingToLibrary), as a DRAFT, palette-invisible; upstream is
// SERVER-MINTED, never read from the (now-nonexistent) body field.
// ===========================================================================

test('WI2-2: finalize (skill) body is EXACTLY {project,verdict,id} -> 200; skills/<id>/SKILL.md exists with the STAGED bytes; provenance is SERVER-MINTED {source:"forge-authoring",ref:sessionId}; draft+paletteVisible:false; the SEPARATE approve route flips paletteVisible true', async () => {
  const STAGED_CONTENT = matter.stringify('\n# Authored Skill\n\nBody.\n', { name: 'Authored Skill', description: 'authored via the creation-agent authoring session' });
  const { sessionId, sessionDir } = seedAuthoringSession({
    phase: 'awaiting-review',
    staging: { 'SKILL.md': STAGED_CONTENT, 'reference.md': 'Supporting reference content.\n' },
  });
  assert.equal(readStatusPhase(sessionDir), 'awaiting-review', 'arrange: seeded status must start in awaiting-review');

  // The body is EXACTLY what the door admits — no upstream, no entries, no kind.
  const res = await finalize({ project: PROJECT, sessionId, id: 'authored-skill' });
  const text = await res.text();
  assert.equal(res.status, 200, `expected 200, got ${res.status}: ${text}`);
  const body = JSON.parse(text) as { ok: boolean; kind: string; id: string };
  assert.equal(body.ok, true);
  assert.equal(body.kind, 'skill');
  assert.equal(body.id, 'authored-skill');

  // library-37 fix (W8-B4/WI-3, superseding this assertion's ORIGINAL form):
  // _interactive-library/<id>/ is an internal staging->landing BRIDGE, not a
  // durable record — a `finally` in runFinalize removes it after EVERY
  // attempt, success included, so the id is never permanently unusable via a
  // leftover ghost. The real, durable signal that copyStagingToLibrary ran is
  // the INSTALLED package below (skills/authored-skill/SKILL.md), not the
  // now-cleaned-up intermediate copy.
  const landedPath = join(forgeRoot, '_interactive-library', 'authored-skill', 'SKILL.md');
  assert.equal(existsSync(landedPath), false, `library-37: the landed intermediate copy at ${landedPath} must be cleaned up after a successful finalize, not left behind`);
  assert.equal(readStatusPhase(sessionDir), 'committed', 'status.json on disk must reflect the committing->committed advance');

  const installedMdPath = join(forgeRoot, 'skills', 'authored-skill', 'SKILL.md');
  assert.ok(existsSync(installedMdPath), 'skills/authored-skill/SKILL.md must exist on disk');
  assert.ok(existsSync(join(forgeRoot, 'skills', 'authored-skill', 'reference.md')), 'the second package file must land too — the WHOLE package installs');

  const installedData = matter(readFileSync(installedMdPath, 'utf8')).data as Record<string, unknown>;
  assert.equal(installedData['status'], 'draft', 'finalize lands as a DRAFT — installSkillPackage stamps status: draft');
  assert.equal(installedData['library'], false, 'finalize never auto-approves — library stays false until the SEPARATE /skills/:id/approve route runs');

  // SERVER-MINTED upstream — the wire contract carries no upstream field at
  // all; the provenance below can therefore ONLY have come from the server.
  const provenance = installedData['provenance'] as Record<string, unknown> | undefined;
  assert.ok(provenance, 'installed SKILL.md must carry a provenance block');
  assert.equal(provenance!['source'], 'forge-authoring', 'provenance.source must be the server-minted "forge-authoring" — the finalize body carries no upstream field to have supplied any other value');
  assert.equal(provenance!['upstreamRef'], sessionId, 'provenance.upstreamRef must be the SESSION that authored the package — the provenance of an authored package IS the session, not an operator-suppliable value');

  const listRes = await fetch(`${bridgeUrl}/api/studio/skills`);
  const listBody = (await listRes.json()) as { skills: Array<{ id: string; trust: string; paletteVisible: boolean }> };
  const entry = listBody.skills.find((s) => s.id === 'authored-skill');
  assert.ok(entry, 'the finalized skill must be listSkillLibrary-visible immediately');
  assert.equal(entry!.trust, 'draft');
  assert.equal(entry!.paletteVisible, false, 'a draft is never palette-visible — approval is a separate, later, operator-gated act (D6)');

  const approveRes = await fetch(`${bridgeUrl}/api/studio/skills/authored-skill/approve`, {
    method: 'POST',
    headers: { 'x-forge-csrf': '1' },
  });
  assert.equal(approveRes.status, 200, `expected the separate approve route to succeed, got ${approveRes.status}`);
  const listRes2 = await fetch(`${bridgeUrl}/api/studio/skills`);
  const listBody2 = (await listRes2.json()) as { skills: Array<{ id: string; paletteVisible: boolean }> };
  const entry2 = listBody2.skills.find((s) => s.id === 'authored-skill');
  assert.equal(entry2!.paletteVisible, true, 'the SEPARATE approve route (never finalize itself) is what flips paletteVisible to true');
});

// ===========================================================================
// D5 happy path (hook) — hook METADATA comes from the DRAFTED hook.yaml, not
// the (now-nonexistent) body fields.
// ===========================================================================

test('WI2-3: finalize (hook) body is EXACTLY {project,verdict,id} -> 200; hooks/<id>/hook.yaml carries the DRAFTED name/description/on/matcher/permissions + script:"scripts/run.sh"; hooks/<id>/scripts/run.sh carries the drafted script bytes; unbound', async () => {
  const STAGED_SCRIPT = '#!/usr/bin/env bash\necho "authored hook ran"\n';
  const draftedYaml = hookYamlDraft({
    name: 'Authored Hook',
    description: 'authored via the creation-agent authoring session',
    on: 'PreToolUse',
    matcher: 'Bash',
    script: 'scripts/run.sh',
    permissions: { env: ['FORGE_ROOT'], read: ['/tmp'], network: false },
  });
  const { sessionId, sessionDir } = seedAuthoringSession({
    phase: 'awaiting-review',
    staging: { 'hook.yaml': draftedYaml, 'scripts/run.sh': STAGED_SCRIPT },
  });
  assert.equal(readStatusPhase(sessionDir), 'awaiting-review', 'arrange: seeded status must start in awaiting-review');

  // The body carries NO hook metadata at all — everything must come from the
  // drafted hook.yaml the operator actually reviewed.
  const res = await finalize({ project: PROJECT, sessionId, id: 'authored-hook' });
  const text = await res.text();
  assert.equal(res.status, 200, `expected 200, got ${res.status}: ${text}`);
  const body = JSON.parse(text) as { ok: boolean; kind: string; id: string };
  assert.equal(body.ok, true);
  assert.equal(body.kind, 'hook');
  assert.equal(body.id, 'authored-hook');

  const yamlBody = readFileSync(join(forgeRoot, 'studio', 'hooks', body.id, 'hook.yaml'), 'utf8');
  const doc = yaml.load(yamlBody) as Record<string, unknown>;
  assert.equal(doc['name'], 'Authored Hook', 'installed name must be the DRAFTED value');
  assert.equal(doc['description'], 'authored via the creation-agent authoring session', 'installed description must be the DRAFTED value');
  assert.equal(doc['on'], 'PreToolUse', 'installed "on" must be the DRAFTED value');
  assert.equal(doc['matcher'], 'Bash', 'installed matcher must be the DRAFTED value');
  assert.equal(doc['script'], 'scripts/run.sh', 'finalize must reuse the SAME fixed relative script path POST /api/studio/hooks always writes');
  assert.deepEqual(doc['permissions'], { env: ['FORGE_ROOT'], read: ['/tmp'], network: false }, 'installed permissions must be the DRAFTED values');

  const scriptOnDisk = readFileSync(join(forgeRoot, 'studio', 'hooks', body.id, 'scripts', 'run.sh'), 'utf8');
  assert.equal(scriptOnDisk, STAGED_SCRIPT, 'the installed script bytes must be the LANDED (staged) bytes verbatim');

  const detailRes = await fetch(`${bridgeUrl}/api/studio/hooks/${body.id}`);
  assert.equal(detailRes.status, 200, `GET /api/studio/hooks/${body.id} must resolve`);
  const detail = (await detailRes.json()) as { id: string; carriedBy: string[] };
  assert.equal(detail.id, body.id);
  assert.deepEqual(detail.carriedBy, [], 'a freshly finalized hook must be unbound — carried-by count is 0');
});

// ===========================================================================
// D5 hook negative paths — validated against the DRAFTED hook.yaml, before
// any hooks/<id> write. All three assert the ARTIFACT (dir absence), not
// just the status code.
// ===========================================================================

test('WI2-3b: a drafted hook.yaml declaring a FORBIDDEN_HOOK_BINDING_KEYS key -> 400 naming the offending key; nothing written under hooks/<id>', async () => {
  // Precondition: prove the fixture premise (the forbidden-key list is real
  // and non-empty) before relying on it.
  assert.ok(FORBIDDEN_HOOK_BINDING_KEYS.includes('agent'), 'arrange: "agent" must be a real forbidden binding key');

  const draftedYaml = hookYamlDraft({
    name: 'Binding Hook',
    description: 'declares a forbidden binding key',
    on: 'PreToolUse',
    script: 'scripts/run.sh',
    agent: 'some-agent-slug', // FORBIDDEN — a definition must never name its own binding
  });
  const { sessionId } = seedAuthoringSession({
    phase: 'awaiting-review',
    staging: { 'hook.yaml': draftedYaml, 'scripts/run.sh': '#!/usr/bin/env bash\necho x\n' },
  });

  const res = await finalize({ project: PROJECT, sessionId, id: 'binding-hook' });
  const text = await res.text();
  assert.equal(res.status, 400, `expected 400, got ${res.status}: ${text}`);
  const body = JSON.parse(text) as { error?: string };
  assert.ok(body.error && /agent/.test(body.error), `400 body must name the offending key "agent", got: ${JSON.stringify(body)}`);

  assert.equal(existsSync(join(forgeRoot, 'studio', 'hooks', 'binding-hook')), false, 'a forbidden-binding-key hook.yaml must result in NOTHING written under hooks/<id>');
});

test('WI2-3c: a drafted hook.yaml whose "on" is outside HOOK_LIFECYCLE_EVENTS -> 400 naming the value and the allowed set; nothing written under hooks/<id>', async () => {
  const draftedYaml = hookYamlDraft({
    name: 'Bad Event Hook',
    description: 'declares an unknown lifecycle event',
    on: 'BogusLifecycleEvent',
    script: 'scripts/run.sh',
  });
  const { sessionId } = seedAuthoringSession({
    phase: 'awaiting-review',
    staging: { 'hook.yaml': draftedYaml, 'scripts/run.sh': '#!/usr/bin/env bash\necho x\n' },
  });

  const res = await finalize({ project: PROJECT, sessionId, id: 'bad-event-hook' });
  const text = await res.text();
  assert.equal(res.status, 400, `expected 400, got ${res.status}: ${text}`);
  const body = JSON.parse(text) as { error?: string };
  assert.ok(body.error && /BogusLifecycleEvent/.test(body.error), `400 body must name the offending value, got: ${JSON.stringify(body)}`);
  for (const ev of HOOK_LIFECYCLE_EVENTS) {
    assert.ok(body.error!.includes(ev), `400 body must name the allowed set (missing "${ev}"), got: ${JSON.stringify(body)}`);
  }

  assert.equal(existsSync(join(forgeRoot, 'studio', 'hooks', 'bad-event-hook')), false, 'an invalid "on" hook.yaml must result in NOTHING written under hooks/<id>');
});

// ===========================================================================
// W8-B6 — trigger coherence on the FOURTH write path into studio/hooks/.
//
// A matcher on a tool-less lifecycle event can never be honoured by hook
// dispatch (`packages/agents/studio/hook-dispatch.ts`'s `hookMatcherMatches`
// needs a `tool_name`), so the hook would be finalized, listed, bindable —
// and silently never fire. `lintHookDefinitions`, POST /api/studio/hooks and
// PUT /api/studio/hooks/:id all refuse it; this route is the fourth, and it
// matters MORE than the other three, because these bytes were authored by a
// creation AGENT rather than typed into a form with a PreToolUse default.
// Gating three of four is the one-of-N shape this wave keeps paying for.
// ===========================================================================

test('W8-B6: a drafted hook.yaml with a matcher on a tool-less event -> 400 naming the event and the tool-scoped set; nothing written under hooks/<id>', async () => {
  const draftedYaml = hookYamlDraft({
    name: 'Incoherent Trigger Hook',
    description: 'a matcher on SessionEnd can never be honoured by dispatch',
    on: 'SessionEnd',
    matcher: 'Bash(gh pr create)',
    script: 'scripts/run.sh',
    permissions: { env: [], read: [], network: false },
  });
  const { sessionId } = seedAuthoringSession({
    phase: 'awaiting-review',
    staging: { 'hook.yaml': draftedYaml, 'scripts/run.sh': '#!/usr/bin/env bash\necho x\n' },
  });

  const res = await finalize({ project: PROJECT, sessionId, id: 'incoherent-trigger-hook' });
  const text = await res.text();
  assert.equal(res.status, 400, `expected 400, got ${res.status}: ${text}`);
  const body = JSON.parse(text) as { error?: string };
  assert.ok(body.error && /SessionEnd/.test(body.error), `400 must name the offending event, got: ${JSON.stringify(body)}`);
  assert.ok(body.error!.includes('PreToolUse'), `400 must name the tool-scoped set, got: ${JSON.stringify(body)}`);

  // Assert the ARTIFACT, not the status code.
  assert.equal(
    existsSync(join(forgeRoot, 'studio', 'hooks', 'incoherent-trigger-hook')),
    false,
    'an incoherent trigger must leave NOTHING under hooks/<id>',
  );
});

test('W8-B6: the SAME matcher on a tool-scoped event finalizes normally — the rule refuses the incoherent pair, never the matcher', async () => {
  const draftedYaml = hookYamlDraft({
    name: 'Coherent Trigger Hook',
    description: 'a matcher on PreToolUse is exactly what dispatch can honour',
    on: 'PreToolUse',
    matcher: 'Bash(gh pr create)',
    script: 'scripts/run.sh',
    permissions: { env: [], read: [], network: false },
  });
  const { sessionId } = seedAuthoringSession({
    phase: 'awaiting-review',
    staging: { 'hook.yaml': draftedYaml, 'scripts/run.sh': '#!/usr/bin/env bash\necho x\n' },
  });

  const res = await finalize({ project: PROJECT, sessionId, id: 'coherent-trigger-hook' });
  const text = await res.text();
  assert.equal(res.status, 200, `expected 200, got ${res.status}: ${text}`);
  assert.equal(
    existsSync(join(forgeRoot, 'studio', 'hooks', 'coherent-trigger-hook', 'hook.yaml')),
    true,
    'a coherent trigger must still install — this pins that the new gate is not over-broad',
  );
});

const MALFORMED_HOOK_DRAFTS: { label: string; staging: Record<string, string>; status?: number }[] = [
  {
    // No marker file, so the door cannot derive a kind and refuses first.
    label: 'missing hook.yaml entirely',
    status: 409,
    staging: { 'scripts/run.sh': '#!/usr/bin/env bash\necho x\n' },
  },
  {
    label: 'unparseable YAML',
    staging: { 'hook.yaml': 'name: [unterminated\n  - broken\n', 'scripts/run.sh': '#!/usr/bin/env bash\necho x\n' },
  },
  {
    label: 'a YAML scalar, not a mapping',
    staging: { 'hook.yaml': 'just-a-bare-scalar-string\n', 'scripts/run.sh': '#!/usr/bin/env bash\necho x\n' },
  },
];

for (const { label, staging, status = 400 } of MALFORMED_HOOK_DRAFTS) {
  test(`WI2-3d: a drafted hook.yaml that is ${label} -> ${status}, nothing written under hooks/<id> (fail loud, never a fabricated default)`, async () => {
    const { sessionId } = seedAuthoringSession({ phase: 'awaiting-review', staging });
    const id = `malformed-${label.replace(/[^a-z0-9]+/gi, '-').toLowerCase()}`;

    const res = await finalize({ project: PROJECT, sessionId, id });
    const text = await res.text();
    assert.equal(res.status, status, `expected ${status} for "${label}", got ${res.status}: ${text}`);

    assert.equal(existsSync(join(forgeRoot, 'studio', 'hooks', id)), false, `"${label}" must result in NOTHING written under hooks/<id>`);
  });
}

// ===========================================================================
// WI3 (W8-B4/WI-3) — kind:'template'. Mirrors the hook arm's posture: template
// METADATA (here, the draft-only `category` routing field) is read from the
// LANDED, DRAFTED `template.md`, parsed server-side, never from body fields.
// A template is ONE markdown file with gray-matter frontmatter (D1,
// packages/library/studio/template-library.ts; apps/studio/app/templates/new/page.tsx's
// own seedContent precedent) staged at the ONE canonical name `template.md`.
// ===========================================================================

function templateDraft(fields: Record<string, unknown>, body = '\nDescribe the artifact this template defines.\n'): string {
  return matter.stringify(body, fields);
}

test("WI3-1: finalize (template, category:'planning') body is EXACTLY {project,verdict,id} -> 200; studio/artifact-templates/<id>.md exists with the DRAFTED body and NO stray 'category' field; listTemplateLibrary lists it", async () => {
  const draft = templateDraft({ category: 'planning', id: 'authored-template', name: 'Authored Template', kind: 'file' });
  const { sessionId, sessionDir } = seedAuthoringSession({ phase: 'awaiting-review', staging: { 'template.md': draft } });
  assert.equal(readStatusPhase(sessionDir), 'awaiting-review', 'arrange: seeded status must start in awaiting-review');

  const res = await finalize({ project: PROJECT, sessionId, id: 'authored-template' });
  const text = await res.text();
  assert.equal(res.status, 200, `expected 200, got ${res.status}: ${text}`);
  const body = JSON.parse(text) as { ok: boolean; kind: string; id: string };
  assert.equal(body.ok, true);
  assert.equal(body.kind, 'template');
  assert.equal(body.id, 'authored-template');

  const installedPath = join(forgeRoot, 'studio', 'artifact-templates', 'authored-template.md');
  assert.ok(existsSync(installedPath), `studio/artifact-templates/authored-template.md must exist on disk`);
  const installed = matter(readFileSync(installedPath, 'utf8'));
  assert.equal((installed.data as Record<string, unknown>)['id'], 'authored-template');
  assert.equal((installed.data as Record<string, unknown>)['kind'], 'file', 'the real ArtifactTemplate kind field must survive verbatim');
  assert.equal((installed.data as Record<string, unknown>)['category'], undefined, "a real installed template.md must NOT carry the draft-only 'category' routing field");

  // Assert the ARTIFACT via listTemplateLibrary itself, not just the write.
  const entries = listTemplateLibrary(forgeRoot, fixtureFlowSource);
  const entry = entries.find((e) => e.id === 'authored-template');
  assert.ok(entry, 'the finalized template must be listTemplateLibrary-visible immediately');
  assert.equal(entry!.category, 'planning');
  assert.equal(entry!.error, undefined, 'a well-formed finalized template must list with no parse error');

  assert.equal(readStatusPhase(sessionDir), 'committed', 'status.json on disk must reflect the committing->committed advance');
});

test("WI3-2: finalize (template, category:'demo-output') installs into studio/demo-elements/<id>.md and listTemplateLibrary lists it under that category", async () => {
  const draft = templateDraft({ category: 'demo-output', id: 'authored-demo-el', name: 'Authored Demo Element', phase: 'present', description: 'captures the thing' });
  const { sessionId } = seedAuthoringSession({ phase: 'awaiting-review', staging: { 'template.md': draft } });

  const res = await finalize({ project: PROJECT, sessionId, id: 'authored-demo-el' });
  const text = await res.text();
  assert.equal(res.status, 200, `expected 200, got ${res.status}: ${text}`);

  assert.ok(existsSync(join(forgeRoot, 'studio', 'demo-elements', 'authored-demo-el.md')), 'studio/demo-elements/authored-demo-el.md must exist on disk');
  const entry = listTemplateLibrary(forgeRoot, fixtureFlowSource).find((e) => e.id === 'authored-demo-el');
  assert.ok(entry, 'the finalized demo-output template must be listTemplateLibrary-visible immediately');
  assert.equal(entry!.category, 'demo-output');
});

test("WI3-3: a drafted template.md declaring category:'project-scaffold' -> 400 (SCAFFOLD_READONLY, the SAME constant/rule POST /api/studio/templates uses); nothing installed; a REAL pre-existing scaffold tree at that id is byte-unchanged; the session recovers to awaiting-review", async () => {
  // A REAL scaffold tree at the SAME id — proves the refusal happens before
  // any write ever reaches studio/starters/, not merely that some OTHER
  // write path no-ops.
  const scaffoldReadme = join(forgeRoot, 'studio', 'starters', 'projects', 'authored-scaffold', 'README.md');
  mkdirSync(join(scaffoldReadme, '..'), { recursive: true });
  writeFileSync(scaffoldReadme, 'pre-existing scaffold — must not change\n', 'utf8');
  const scaffoldBefore = readFileSync(scaffoldReadme, 'utf8');

  const draft = templateDraft({ category: 'project-scaffold', id: 'authored-scaffold', name: 'Authored Scaffold' });
  const { sessionId, sessionDir } = seedAuthoringSession({ phase: 'awaiting-review', staging: { 'template.md': draft } });

  const res = await finalize({ project: PROJECT, sessionId, id: 'authored-scaffold' });
  const text = await res.text();
  assert.equal(res.status, 400, `expected 400, got ${res.status}: ${text}`);
  const body = JSON.parse(text) as { error?: string };
  assert.equal(body.error, SCAFFOLD_READONLY, "the 400 body must be the SAME SCAFFOLD_READONLY constant POST /api/studio/templates returns — never a second, drifting copy of the rule");

  assert.equal(existsSync(join(forgeRoot, 'studio', 'artifact-templates', 'authored-scaffold.md')), false, 'nothing must be written to studio/artifact-templates/');
  assert.equal(existsSync(join(forgeRoot, 'studio', 'demo-elements', 'authored-scaffold.md')), false, 'nothing must be written to studio/demo-elements/');
  assert.equal(readFileSync(scaffoldReadme, 'utf8'), scaffoldBefore, 'the pre-existing scaffold tree must be BYTE-UNCHANGED — project-scaffold is refused before any write is attempted');
  assert.equal(readStatusPhase(sessionDir), 'awaiting-review', 'a refused project-scaffold finalize must leave the session recoverable');
});

const MALFORMED_TEMPLATE_DRAFTS: { label: string; staging: Record<string, string>; status?: number }[] = [
  {
    // No marker file, so the door cannot derive a kind and refuses first.
    label: 'missing template.md entirely',
    status: 409,
    staging: { 'README.md': 'not a template — the draft never wrote template.md\n' },
  },
  {
    label: 'unparseable YAML frontmatter',
    staging: { 'template.md': '---\ncategory: [unterminated\n  - broken\n---\nBody.\n' },
  },
  {
    label: 'a category outside the real TemplateCategory union',
    staging: { 'template.md': templateDraft({ category: 'bogus-category', id: 'x', name: 'x', kind: 'file' }) },
  },
  {
    label: 'well-formed category but content missing the required "kind" field (refused by the REAL category loader)',
    staging: { 'template.md': templateDraft({ category: 'planning', id: 'x', name: 'x' }) },
  },
];

for (const { label, staging, status = 400 } of MALFORMED_TEMPLATE_DRAFTS) {
  test(`WI3-4: a drafted template.md that is ${label} -> ${status}, nothing written under studio/artifact-templates or studio/demo-elements (fail loud, never a fabricated default)`, async () => {
    const { sessionId } = seedAuthoringSession({ phase: 'awaiting-review', staging });
    const id = `malformed-tpl-${label.replace(/[^a-z0-9]+/gi, '-').toLowerCase()}`.slice(0, 60).replace(/-+$/, '');

    const res = await finalize({ project: PROJECT, sessionId, id });
    const text = await res.text();
    assert.equal(res.status, status, `expected ${status} for "${label}", got ${res.status}: ${text}`);

    assert.equal(existsSync(join(forgeRoot, 'studio', 'artifact-templates', `${id}.md`)), false, `"${label}" must result in NOTHING written under studio/artifact-templates/`);
    assert.equal(existsSync(join(forgeRoot, 'studio', 'demo-elements', `${id}.md`)), false, `"${label}" must result in NOTHING written under studio/demo-elements/`);
  });
}

// ===========================================================================
// Wire contract (rule 38): the installed artifact is the LANDED package,
// NEVER anything the request body carries. Poisons EVERY field the corrected
// contract removed (entries, upstream, name, description, on, matcher,
// scriptBody, permissions) with contradicting values and proves each is
// ignored.
// ===========================================================================

test('WI2-4-wire (skill): a body carrying poisoned entries/upstream (removed fields) is IGNORED — the installed SKILL.md + provenance are the STAGED/server-minted values, not the body\'s', async () => {
  const STAGED_CONTENT = matter.stringify('\n# Real Staged Skill\n', { name: 'Real Staged Skill', description: 'd' });
  const { sessionId } = seedAuthoringSession({ phase: 'awaiting-review', staging: { 'SKILL.md': STAGED_CONTENT } });

  const poisonedBase64 = Buffer.from(matter.stringify('\nATTACKER-SUPPLIED-BODY-CONTENT\n', { name: 'Attacker', description: 'd' }), 'utf8').toString('base64');
  const res = await finalize({
    project: PROJECT,
    sessionId,
    id: 'wire-contract-skill',
    entries: [{ path: 'SKILL.md', contentBase64: poisonedBase64 }],
    upstream: { source: 'ATTACKER-CLAIMED-SOURCE', ref: 'attacker-ref' },
    name: 'ATTACKER', description: 'ATTACKER', on: 'PreToolUse', matcher: 'ATTACKER', scriptBody: 'ATTACKER',
  });
  const text = await res.text();
  assert.equal(res.status, 200, `expected 200, got ${res.status}: ${text}`);

  const installedMdPath = join(forgeRoot, 'skills', 'wire-contract-skill', 'SKILL.md');
  assert.ok(existsSync(installedMdPath), 'the skill must still install (from the REAL staged content)');
  const installed = matter(readFileSync(installedMdPath, 'utf8'));
  assert.ok(!readFileSync(installedMdPath, 'utf8').includes('ATTACKER-SUPPLIED-BODY-CONTENT'), 'the body-supplied "entries" payload must never reach disk');
  assert.equal((installed.data as Record<string, unknown>)['provenance'] && ((installed.data as Record<string, unknown>)['provenance'] as Record<string, unknown>)['source'], 'forge-authoring', 'the body-supplied poisoned "upstream" must never override the server-minted provenance.source');
});

test('WI2-4-wire (hook): a body carrying poisoned name/description/on/matcher/scriptBody/permissions/upstream (removed fields) is IGNORED — the installed hook.yaml + script are the DRAFTED values, not the body\'s', async () => {
  const STAGED_SCRIPT = '#!/usr/bin/env bash\necho "REAL staged script"\n';
  const draftedYaml = hookYamlDraft({
    name: 'Real Drafted Hook',
    description: 'the real drafted description',
    on: 'PreToolUse',
    script: 'scripts/run.sh',
  });
  const { sessionId } = seedAuthoringSession({
    phase: 'awaiting-review',
    staging: { 'hook.yaml': draftedYaml, 'scripts/run.sh': STAGED_SCRIPT },
  });

  const res = await finalize({
    project: PROJECT,
    sessionId,
    id: 'wire-contract-hook',
    name: 'ATTACKER', description: 'ATTACKER', on: 'PostToolUse', matcher: 'ATTACKER',
    scriptBody: '#!/usr/bin/env bash\necho ATTACKER\n',
    permissions: { env: ['ATTACKER'], read: ['/'], network: true },
    upstream: { source: 'ATTACKER-CLAIMED-SOURCE' },
  });
  const text = await res.text();
  assert.equal(res.status, 200, `expected 200, got ${res.status}: ${text}`);
  const body = JSON.parse(text) as { id: string };

  const yamlBody = readFileSync(join(forgeRoot, 'studio', 'hooks', body.id, 'hook.yaml'), 'utf8');
  const doc = yaml.load(yamlBody) as Record<string, unknown>;
  assert.equal(doc['name'], 'Real Drafted Hook', 'installed name must be the DRAFTED value, never the body\'s');
  assert.equal(doc['on'], 'PreToolUse', 'installed "on" must be the DRAFTED value, never the body\'s');
  assert.equal(doc['matcher'], undefined, 'installed matcher must be the DRAFTED value (absent), never the body\'s poisoned value');

  const scriptOnDisk = readFileSync(join(forgeRoot, 'studio', 'hooks', body.id, 'scripts', 'run.sh'), 'utf8');
  assert.equal(scriptOnDisk, STAGED_SCRIPT, 'the installed script must be the LANDED bytes');
  assert.ok(!scriptOnDisk.includes('ATTACKER'), 'the body-supplied "scriptBody" must never reach disk');
});

// ===========================================================================
// Containment — traversal-shaped sessionId. Two variants are backed by a
// REAL, genuinely-installable session planted at the exact location a NAIVE
// (unguarded) `join(_authoring, sessionId, ...)` would resolve to — proving
// this is a genuine RED-if-unfixed pin (rule: a test that would pass with an
// unguarded implementation swapped in is not an acceptance test), not merely
// "returns some 4xx". Two further variants (an absolute-path-shaped segment,
// and a RAW-request percent-encoded segment) are pure segment-shape
// rejections — inherently caught before any join is attempted — asserted by
// artifact absence alone.
// ===========================================================================

test('WI2-5-containment: traversal-shaped sessionId is refused — nothing is written outside the session root, even where a naive unguarded join would land on a REAL valid session', async () => {
  const validSkillMd = matter.stringify('\n# escaped\n', { name: 'escaped', description: 'd' });

  // Variant 1: sessionId "../evil-sibling" — a naive join(authoringRoot,
  // '../evil-sibling', 'status.json') cancels the _authoring segment and
  // lands at <logsRoot>/_sessions/<project>/evil-sibling/status.json. Plant a REAL session there.
  const projectRoot = join(forgeRoot, '_logs', '_sessions', PROJECT);
  const evilSiblingDir = join(projectRoot, 'evil-sibling');
  writeSeededSession(evilSiblingDir, { phase: 'awaiting-review', staging: { 'SKILL.md': validSkillMd } });
  assert.equal(readStatusPhase(evilSiblingDir), 'awaiting-review', 'arrange: the naive-join-1 target must be a genuinely valid session');

  // Variant 2: sessionId ".." alone — a naive join(authoringRoot, '..',
  // 'status.json') cancels the _authoring segment and lands directly at
  // <logsRoot>/_sessions/<project>/status.json. Plant a REAL, valid session
  // directly in projectRoot (alongside its existing _authoring/ subdir).
  writeSeededSession(projectRoot, { phase: 'awaiting-review', staging: { 'SKILL.md': validSkillMd } });
  assert.equal(readStatusPhase(projectRoot), 'awaiting-review', 'arrange: the naive-join-2 target must be a genuinely valid session');

  const beforeEntries = readdirSync(forgeRoot, { recursive: true } as { recursive: true }).sort();

  // Variant 3 is an absolute-path-shaped segment. Variants 4 and 5 are the same
  // ".." arriving percent-encoded once (decoded by the route, so it must be
  // refused AFTER decoding) and twice (never decoded a second time, rule 38).
  const variants: { sessionId: string; encodedSessionId?: string }[] = [
    { sessionId: '../evil-sibling' },
    { sessionId: '..' },
    { sessionId: '/etc/passwd-shaped-absolute-path' },
    { sessionId: '..', encodedSessionId: '%2e%2e' },
    { sessionId: '%2e%2e%2f' },
  ];
  for (const [i, variant] of variants.entries()) {
    const id = `traversal-${i}`;
    const res = await finalize({ project: PROJECT, ...variant, id });
    assert.equal(res.status, 404, `sessionId ${JSON.stringify(variant)} must be refused, got ${res.status}`);
    // The door's own refusal, not the router's "no such route".
    assert.deepEqual(await res.json(), { error: 'session not found' });
    assert.equal(existsSync(join(forgeRoot, 'skills', id)), false, `a traversal-shaped sessionId must never result in an installed skill at skills/${id}`);
  }

  const afterEntries = readdirSync(forgeRoot, { recursive: true } as { recursive: true }).sort();
  assert.deepEqual(afterEntries, beforeEntries, 'no traversal attempt may create any new file or directory anywhere under forgeRoot');
  // And the two genuinely-valid plants must be byte-unchanged (never mutated
  // into "committed" by a bypassed guard).
  assert.equal(readStatusPhase(evilSiblingDir), 'awaiting-review', 'the naive-join-1 target must be untouched — a bypassed guard would have advanced it to "committed"');
  assert.equal(readStatusPhase(projectRoot), 'awaiting-review', 'the naive-join-2 target must be untouched — a bypassed guard would have advanced it to "committed"');
});

// ===========================================================================
// Containment — a project that resolves outside the projects root is
// refused, even when a REAL, genuinely-installable session sits at the exact
// location the symlink points at (proving genuine RED-if-unfixed).
// ===========================================================================

test('WI2-6-containment: a "project" whose dir is a symlink escaping the projects root is refused — nothing is written through it, even though a REAL valid session sits at the escape target', async () => {
  const outsideDir = mkdtempSync(join(tmpdir(), 'bridge-authoring-finalize-project-outside-'));
  const escapeProject = 'escape-finalize-project';
  const linkPath = join(forgeRoot, 'projects', escapeProject);
  try {
    symlinkSync(outsideDir, linkPath, 'dir');
  } catch {
    rmSync(outsideDir, { recursive: true, force: true });
    return; // symlinks unsupported on this filesystem/platform — skip
  }
  try {
    const validSkillMd = matter.stringify('\n# x\n', { name: 'x', description: 'd' });
    const sessionId = '2026-08-11T00-00-99-fx';
    const sessionDir = join(forgeRoot, '_logs', ...sessionDirSegments(escapeProject, '_authoring', sessionId));
    writeSeededSession(sessionDir, { phase: 'awaiting-review', staging: { 'SKILL.md': validSkillMd } });
    assert.equal(readStatusPhase(sessionDir), 'awaiting-review', 'arrange: the escape target must hold a genuinely valid session');

    const outsideEntriesBefore = readdirSync(outsideDir, { recursive: true } as { recursive: true }).sort();

    const res = await finalize({
      project: escapeProject,
      sessionId,
      id: 'escape-project-skill',
    });
    assert.ok(res.status >= 400, `a project resolving outside the projects root must be refused, got ${res.status}`);

    const outsideEntriesAfter = readdirSync(outsideDir, { recursive: true } as { recursive: true }).sort();
    assert.deepEqual(outsideEntriesAfter, outsideEntriesBefore, 'nothing may be created or mutated inside the out-of-tree directory the symlinked project points at');
    assert.equal(readStatusPhase(sessionDir), 'awaiting-review', 'the escape-target session must be untouched — a bypassed guard would have advanced it to "committed"');
    assert.equal(existsSync(join(forgeRoot, 'skills', 'escape-project-skill')), false, 'nothing may be installed to skills/ from a request whose project escapes the projects root');
  } finally {
    rmSync(linkPath, { force: true });
    rmSync(outsideDir, { recursive: true, force: true });
  }
});

// ===========================================================================
// P5 (T3 pin round 5, BLOCKER — state corruption) — `runFinalize` guarded-
// writes `phase:'committing'` BEFORE running the turn, and NOTHING today
// reverts it on a downstream failure. Live-reproduced: an invalid `id` (an
// ordinary operator typo — SLUG_RE requires a leading lowercase letter, so a
// leading capital or digit bricks the session) or a session whose staging/
// dir is missing (the drafting turn crashed) both 500 and leave the session
// stuck at "committing" FOREVER — every subsequent retry, even with a VALID
// id, then 409s ("required phase is awaiting-review"). There is no route and
// no UI affordance to recover; only hand-editing status.json unbricks it.
//
// The corrected contract: on ANY failure after the phase was advanced to
// "committing", status.json must be returned to "awaiting-review" so the
// operator can retry, and a subsequent finalize with a VALID id (or, for the
// missing-staging case, once real staging/ content exists) must actually
// SUCCEED — not just report a recoverable-looking phase. P5-3 is the control:
// a session that reaches "committed" via a REAL success must stay committed
// — the revert must never fire on the success path.
//
// The session verdict door refuses both P5-1 and P5-2 before any phase write,
// so they pin the outcome only. The revert itself is pinned by PIN G (the
// committing turn THROWS) and by P6 and P8 (the install step refuses).
// ===========================================================================

test('P5-1 (recoverability, invalid id): finalize with an operator-typo id that fails SLUG_RE (leading capital, not a crafted attack string) -> 400; the session stays at "awaiting-review" (never bricked at "committing" forever); nothing installed; a RETRY with a valid id then SUCCEEDS', async () => {
  const STAGED_CONTENT = matter.stringify('\n# P5 Skill\n', { name: 'P5 Skill', description: 'd' });
  const { sessionId, sessionDir } = seedAuthoringSession({
    phase: 'awaiting-review',
    staging: { 'SKILL.md': STAGED_CONTENT },
  });
  assert.equal(readStatusPhase(sessionDir), 'awaiting-review', 'arrange: seeded status must start in awaiting-review');

  const badRes = await finalize({ project: PROJECT, sessionId, id: 'TypoSkill' });
  assert.equal(badRes.status, 400, `expected 400 for a SLUG_RE-invalid id, got ${badRes.status}`);

  assert.equal(
    readStatusPhase(sessionDir),
    'awaiting-review',
    'BLOCKER: a failed finalize must leave the session RECOVERABLE at "awaiting-review", never bricked at "committing" forever',
  );
  assert.equal(existsSync(join(forgeRoot, '_interactive-library', 'TypoSkill')), false, 'nothing must be landed for the failed id');
  assert.equal(existsSync(join(forgeRoot, 'skills', 'TypoSkill')), false, 'nothing must be installed for the failed id');

  // The corrected contract: a SUBSEQUENT finalize with a VALID id must
  // SUCCEED — proving the session genuinely recovered, not merely that its
  // phase field superficially reads "awaiting-review".
  const goodRes = await finalize({ project: PROJECT, sessionId, id: 'typo-fixed-skill' });
  const goodText = await goodRes.text();
  assert.equal(goodRes.status, 200, `expected the retry with a valid id to succeed, got ${goodRes.status}: ${goodText}`);
  assert.ok(existsSync(join(forgeRoot, 'skills', 'typo-fixed-skill', 'SKILL.md')), 'the retry must actually install the package');
});

test('P5-2 (recoverability, missing staging/): finalize on a session whose staging/ dir is missing (the drafting turn crashed before writing anything) -> 409; the session stays at "awaiting-review"; nothing installed; after real staging content is added, a RETRY SUCCEEDS', async () => {
  const { sessionId, sessionDir } = seedAuthoringSession({ phase: 'awaiting-review' }); // no `staging` option -> staging/ genuinely does not exist
  assert.equal(existsSync(join(sessionDir, 'staging')), false, 'arrange: the fixture premise is that staging/ genuinely does not exist');
  assert.equal(readStatusPhase(sessionDir), 'awaiting-review', 'arrange: seeded status must start in awaiting-review');

  const badRes = await finalize({ project: PROJECT, sessionId, id: 'missing-staging-skill' });
  assert.equal(badRes.status, 409, `expected 409 for a missing staging/ dir, got ${badRes.status}`);

  assert.equal(
    readStatusPhase(sessionDir),
    'awaiting-review',
    'BLOCKER: a failed finalize must leave the session RECOVERABLE at "awaiting-review", never bricked at "committing" forever',
  );
  assert.equal(existsSync(join(forgeRoot, 'skills', 'missing-staging-skill')), false, 'nothing must be installed for the failed attempt');

  // Add REAL staging content directly (mirrors the operator re-running the
  // drafting turn), then retry finalize.
  const STAGED_CONTENT = matter.stringify('\n# Recovered Skill\n', { name: 'Recovered Skill', description: 'd' });
  mkdirSync(join(sessionDir, 'staging'), { recursive: true });
  writeFileSync(join(sessionDir, 'staging', 'SKILL.md'), STAGED_CONTENT, 'utf8');

  const goodRes = await finalize({ project: PROJECT, sessionId, id: 'missing-staging-skill' });
  const goodText = await goodRes.text();
  assert.equal(goodRes.status, 200, `expected the retry to succeed once staging/ exists, got ${goodRes.status}: ${goodText}`);
  assert.ok(existsSync(join(forgeRoot, 'skills', 'missing-staging-skill', 'SKILL.md')), 'the retry must actually install the package');
});

test('P5-3 (control — the revert must NOT fire on SUCCESS): a committed session STAYS committed; re-finalizing after a real success still 409s, never a silent revert to awaiting-review', async () => {
  const STAGED_CONTENT = matter.stringify('\n# Stays Committed\n', { name: 'Stays Committed', description: 'd' });
  const { sessionId, sessionDir } = seedAuthoringSession({ phase: 'awaiting-review', staging: { 'SKILL.md': STAGED_CONTENT } });

  const okRes = await finalize({ project: PROJECT, sessionId, id: 'p5-3-committed-skill' });
  assert.equal(okRes.status, 200, `arrange: the initial finalize must succeed, got ${okRes.status}`);
  assert.equal(readStatusPhase(sessionDir), 'committed', 'arrange: a successful finalize must leave phase "committed"');

  const reRes = await finalize({ project: PROJECT, sessionId, id: 'p5-3-committed-skill-again' });
  const reText = await reRes.text();
  assert.equal(reRes.status, 409, `a re-finalize of an already-committed session must still 409, got ${reRes.status}: ${reText}`);
  const reBody = JSON.parse(reText) as { error?: string };
  assert.ok(reBody.error && /awaiting-review/.test(reBody.error), `409 body must still name "awaiting-review" as required, got: ${JSON.stringify(reBody)}`);

  assert.equal(
    readStatusPhase(sessionDir),
    'committed',
    'a committed session must NEVER be silently reverted to awaiting-review by a later failed re-finalize attempt',
  );
});

// ===========================================================================
// P6 (T3 pin round 5, declared-data / silent-discard) — `installSkillPackage`
// is idempotent BY DESIGN: if `skills/<id>/SKILL.md` already exists it
// returns `{alreadyInstalled:true}` and writes NOTHING. `finalizeSkillFromLanded`
// discards that return value today and unconditionally sends `200
// {ok:true}` — the operator's authored draft is silently thrown away, the
// pre-existing skill stays byte-unchanged, the session closes as
// "committed" with no retry path, and NOTHING anywhere signals a problem.
// The sibling caller of installSkillPackage (bridge-studio-community.ts) DOES
// surface `alreadyInstalled`; this path was the lone swallower.
//
// The hook path's own duplicate check (`yamlGuard.exists` -> 409) is ALREADY
// correct on the status-code axis — P6-2 pins that it must ALSO (composed
// with P5) leave the session recoverable, which nothing does today.
// ===========================================================================

test('P6-1 (skill id collision must not silently succeed): finalizing with an id that already exists in skills/ -> NON-2xx (409) naming the collision; the pre-existing skills/<id>/SKILL.md is byte-unchanged; composed with P5 the session recovers to awaiting-review so a retry under a DIFFERENT id SUCCEEDS', async () => {
  const collidingId = 'pre-existing-skill';
  const PRE_EXISTING_CONTENT = matter.stringify('\n# Pre-existing, must not change\n', { name: 'Pre-existing', description: 'must not change' });
  mkdirSync(join(forgeRoot, 'skills', collidingId), { recursive: true });
  writeFileSync(join(forgeRoot, 'skills', collidingId, 'SKILL.md'), PRE_EXISTING_CONTENT, 'utf8');

  const DRAFT_CONTENT = matter.stringify('\n# Authored draft, must be discarded\n', { name: 'Authored draft', description: 'must never silently overwrite the pre-existing skill' });
  const { sessionId, sessionDir } = seedAuthoringSession({ phase: 'awaiting-review', staging: { 'SKILL.md': DRAFT_CONTENT } });

  const res = await finalize({ project: PROJECT, sessionId, id: collidingId });
  const text = await res.text();
  assert.notEqual(res.status, 200, `a collision with an existing skill must NEVER report success, got ${res.status}: ${text}`);
  assert.equal(res.status, 409, `expected 409 naming the collision, got ${res.status}: ${text}`);
  const body = JSON.parse(text) as { error?: string };
  assert.ok(body.error && body.error.includes(collidingId), `409 body must name the colliding id "${collidingId}", got: ${JSON.stringify(body)}`);

  const afterContent = readFileSync(join(forgeRoot, 'skills', collidingId, 'SKILL.md'), 'utf8');
  assert.equal(afterContent, PRE_EXISTING_CONTENT, 'the pre-existing skill must be BYTE-UNCHANGED — silent discard is the defect being pinned here');

  assert.equal(
    readStatusPhase(sessionDir),
    'awaiting-review',
    'composed with P5: a collision failure must also leave the session recoverable at awaiting-review',
  );

  const retryId = 'not-colliding-skill';
  const retryRes = await finalize({ project: PROJECT, sessionId, id: retryId });
  const retryText = await retryRes.text();
  assert.equal(retryRes.status, 200, `the retry under a DIFFERENT id must succeed, got ${retryRes.status}: ${retryText}`);
  assert.ok(existsSync(join(forgeRoot, 'skills', retryId, 'SKILL.md')), 'the retry must actually install under the new id');
});

test('P6-2 (hook id collision — the EXISTING 409 must also leave the session recoverable): finalizing with an id that already exists in studio/hooks/ -> 409 (already correct today); the pre-existing hook.yaml/run.sh are byte-unchanged; composed with P5 the session recovers to awaiting-review so a retry under a DIFFERENT id SUCCEEDS', async () => {
  const collidingId = 'pre-existing-hook';
  const PRE_EXISTING_YAML = hookYamlDraft({ name: 'Pre-existing Hook', description: 'must not change', on: 'PreToolUse', script: 'scripts/run.sh' });
  const PRE_EXISTING_SCRIPT = '#!/usr/bin/env bash\necho "pre-existing, must not change"\n';
  mkdirSync(join(forgeRoot, 'studio', 'hooks', collidingId, 'scripts'), { recursive: true });
  writeFileSync(join(forgeRoot, 'studio', 'hooks', collidingId, 'hook.yaml'), PRE_EXISTING_YAML, 'utf8');
  writeFileSync(join(forgeRoot, 'studio', 'hooks', collidingId, 'scripts', 'run.sh'), PRE_EXISTING_SCRIPT, 'utf8');

  const draftedYaml = hookYamlDraft({ name: 'Authored draft hook', description: 'discarded on collision', on: 'PreToolUse', script: 'scripts/run.sh' });
  const { sessionId, sessionDir } = seedAuthoringSession({
    phase: 'awaiting-review',
    staging: { 'hook.yaml': draftedYaml, 'scripts/run.sh': '#!/usr/bin/env bash\necho draft\n' },
  });

  const res = await finalize({ project: PROJECT, sessionId, id: collidingId });
  const text = await res.text();
  assert.equal(res.status, 409, `expected the EXISTING duplicate-hook 409 to still fire, got ${res.status}: ${text}`);
  const body = JSON.parse(text) as { error?: string };
  assert.ok(body.error && body.error.includes(collidingId), `409 body must name the colliding id "${collidingId}", got: ${JSON.stringify(body)}`);

  assert.equal(readFileSync(join(forgeRoot, 'studio', 'hooks', collidingId, 'hook.yaml'), 'utf8'), PRE_EXISTING_YAML, 'the pre-existing hook.yaml must be BYTE-UNCHANGED');
  assert.equal(readFileSync(join(forgeRoot, 'studio', 'hooks', collidingId, 'scripts', 'run.sh'), 'utf8'), PRE_EXISTING_SCRIPT, 'the pre-existing script must be BYTE-UNCHANGED');

  assert.equal(
    readStatusPhase(sessionDir),
    'awaiting-review',
    'composed with P5: a hook-collision failure (already 409ing today) must ALSO leave the session recoverable at awaiting-review',
  );

  const retryId = 'not-colliding-hook';
  const retryRes = await finalize({ project: PROJECT, sessionId, id: retryId });
  const retryText = await retryRes.text();
  assert.equal(retryRes.status, 200, `the retry under a DIFFERENT id must succeed, got ${retryRes.status}: ${retryText}`);
  assert.ok(existsSync(join(forgeRoot, 'studio', 'hooks', retryId, 'hook.yaml')), 'the retry must actually install under the new id');
});

// ===========================================================================
// P7 (T3 pin round 5) — the suite already pins containment variants for
// `sessionId` (WI2-5) and `project` (WI2-6), but NONE for the finalize
// `id`, even though `id` is a request-derived value that becomes a
// directory name in TWO libraries (`_interactive-library/<id>/`,
// `skills/<id>/` or `studio/hooks/<id>/`). It is live-safe because the
// verdict door checks the shape, and guards TWO MODULES AWAY (`SLUG_RE` in
// packages/sessions/interactive-runner.ts, `assertSkillSlug` in
// installSkillPackage/hookDir) catch it again. Pinned HERE so a
// regression in either upstream guard is caught by THIS module's own suite,
// not only by that other module's.
// ===========================================================================

const ID_TRAVERSAL_VARIANTS: { label: string; id: string }[] = [
  { label: 'relative traversal', id: '../../../../../../../../tmp/forge-authoring-p7-attack' },
  { label: 'absolute path', id: '/tmp/forge-authoring-p7-attack-abs' },
  { label: 'bare dot-dot', id: '..' },
  { label: 'percent-encoded (rule 38 — a body value is never decoded)', id: '%2e%2e%2f' },
];

test('P7-1-containment (id-shaped traversal, pinned in THIS route\'s own suite): a traversal/absolute/dot-dot/percent-encoded finalize `id` is refused; no file or dir created outside the library roots (e.g. /tmp/... absent), for every variant', async () => {
  const STAGED_CONTENT = matter.stringify('\n# P7 Skill\n', { name: 'P7 Skill', description: 'd' });
  const attackOutsidePath = join(tmpdir(), 'forge-authoring-p7-attack');
  const attackOutsidePathAbs = join(tmpdir(), 'forge-authoring-p7-attack-abs');
  rmSync(attackOutsidePath, { recursive: true, force: true });
  rmSync(attackOutsidePathAbs, { recursive: true, force: true });

  for (const variant of ID_TRAVERSAL_VARIANTS) {
    const { sessionId } = seedAuthoringSession({ phase: 'awaiting-review', staging: { 'SKILL.md': STAGED_CONTENT } });
    const beforeEntries = entriesExcludingLogs(forgeRoot);

    const res = await finalize({ project: PROJECT, sessionId, id: variant.id });
    assert.ok(res.status >= 400, `id ${JSON.stringify(variant.id)} (${variant.label}) must be refused with a 4xx/5xx, got ${res.status}`);

    // `_logs/` is excluded: attempting (and failing) the committing turn
    // legitimately writes an operational events.jsonl regardless of outcome
    // (runInteractiveTurn's own logger) — that is not the artifact this test
    // cares about; the library roots (`_interactive-library/`, `skills/`,
    // `studio/hooks/`) and everything else under forgeRoot are still
    // covered.
    const afterEntries = entriesExcludingLogs(forgeRoot);
    assert.deepEqual(afterEntries, beforeEntries, `id ${JSON.stringify(variant.id)} (${variant.label}) must create nothing (besides its own operational log) anywhere under forgeRoot`);
  }

  assert.equal(existsSync(attackOutsidePath), false, 'the relative-traversal variant must never create a file outside forgeRoot');
  assert.equal(existsSync(attackOutsidePathAbs), false, 'the absolute-path variant must never create a file outside forgeRoot');
});

test('P7-2-recoverability (composed with P5): the SAME id-shaped traversal variants must ALSO leave the session recoverable at awaiting-review, not bricked at committing', async () => {
  const STAGED_CONTENT = matter.stringify('\n# P7 Skill\n', { name: 'P7 Skill', description: 'd' });

  for (const variant of ID_TRAVERSAL_VARIANTS) {
    const { sessionId, sessionDir } = seedAuthoringSession({ phase: 'awaiting-review', staging: { 'SKILL.md': STAGED_CONTENT } });

    const res = await finalize({ project: PROJECT, sessionId, id: variant.id });
    assert.ok(res.status >= 400, `id ${JSON.stringify(variant.id)} (${variant.label}) must be refused with a 4xx/5xx, got ${res.status}`);

    assert.equal(
      readStatusPhase(sessionDir),
      'awaiting-review',
      `composed with P5: a refused id-traversal attempt (${variant.label}) must also leave the session recoverable at awaiting-review`,
    );
  }
});

// ===========================================================================
// P8 (T3 pin round 6, adversarial-review correction D) — SUPERSEDED
// 2026-08-23 by the library-37 fix (W8-B4/WI-3). P8's ORIGINAL "corrected
// contract" (a same-id retry against a landed-but-abandoned
// `_interactive-library/<id>/` 409s naming the id) is ITSELF the bug
// library-37 reports: `_interactive-library/<id>/` (step 5's copy target)
// was never cleaned up on any outcome, so it became a hidden, gitignored,
// no-Studio-surface id LEDGER — once ANY attempt reached step 5 under a
// given id, that id was permanently unusable, even after the session that
// used it correctly reverted, and even where nothing in either REAL library
// ever held that id. Root cause (the operator-facing framing): the landed
// staging package was being used as the collision check, and that check ran
// BEFORE any real-library lookup.
//
// THE RE-CORRECTED CONTRACT (library-37): `_interactive-library/<id>/` is
// removed in a `finally` after every finalize attempt — success OR failure
// (`packages/library/bridge-studio-authoring.ts`'s file header, "LANDED-PACKAGE CLEANUP").
// This does NOT delete the collision check — it stops the check firing on a
// GHOST: each kind-specific install step (`finalizeSkillFromLanded` /
// `finalizeHookFromLanded` / `finalizeTemplateFromLanded`) still 409s on a
// REAL collision (an existing `skills/<id>/`, `studio/hooks/<id>/`, or
// template-library entry — P6-1/P6-2 above, and WI3-5-c below, pin this
// unchanged). P8-1 below is REWRITTEN (not merely tweaked) to assert the
// OPPOSITE of what it asserted before: a same-id retry after a
// landed-then-failed-later attempt now SUCCEEDS, because the ghost is gone
// and nothing real ever held the id.
// ===========================================================================

test('P8-1 (RE-CORRECTED, library-37): a same-id retry after an attempt that landed-then-failed-later now SUCCEEDS — the ghost _interactive-library/<id>/ no longer blocks it; attempt 1\'s never-installed hook stays absent', async () => {
  const collidingId = 'collision-surface-hook';
  const landedYamlPath = join(forgeRoot, '_interactive-library', collidingId, 'hook.yaml');

  // ---- Attempt 1: a hook draft that lands cleanly at step 5 (the generic
  // copy has no hook-shape awareness) then is refused at step 6 (a forbidden
  // binding key) — the SAME shape WI2-3b pins, reused here to build a REAL
  // landed-then-reverted precondition instead of hand-planting one. ----
  assert.ok(FORBIDDEN_HOOK_BINDING_KEYS.includes('agent'), 'arrange: "agent" must be a real forbidden binding key');
  const forbiddenDraftYaml = hookYamlDraft({
    name: 'Collision Surface Hook (attempt 1)',
    description: 'declares a forbidden binding key -- lands at step 5, refused at step 6',
    on: 'PreToolUse',
    script: 'scripts/run.sh',
    agent: 'some-agent-slug', // FORBIDDEN
  });
  const attempt1 = seedAuthoringSession({
    phase: 'awaiting-review',
    staging: { 'hook.yaml': forbiddenDraftYaml, 'scripts/run.sh': '#!/usr/bin/env bash\necho "attempt 1 -- lands then is refused"\n' },
  });

  const res1 = await finalize({ project: PROJECT, sessionId: attempt1.sessionId, id: collidingId });
  const text1 = await res1.text();
  assert.equal(res1.status, 400, `arrange: attempt 1 must be refused at step 6 (forbidden binding key), got ${res1.status}: ${text1}`);
  assert.equal(readStatusPhase(attempt1.sessionDir), 'awaiting-review', 'arrange: attempt 1 must correctly revert its own session');
  assert.equal(existsSync(join(forgeRoot, 'studio', 'hooks', collidingId)), false, 'arrange: the refused attempt must install nothing under studio/hooks/');

  // library-37: the landed copy must NOT survive attempt 1's finally cleanup.
  assert.equal(existsSync(landedYamlPath), false, `library-37: _interactive-library/${collidingId}/ must be gone after attempt 1's finally cleanup, win or lose`);

  // ---- Attempt 2: a DIFFERENT session, a VALID draft, the SAME id. Under
  // the OLD (buggy) contract this 409'd against the ghost forever; the
  // RE-CORRECTED contract is that it now succeeds — nothing real ever held
  // this id. ----
  const validDraftYaml = hookYamlDraft({
    name: 'Collision Surface Hook (attempt 2)',
    description: 'a valid draft -- must now succeed since the id was never really taken',
    on: 'PreToolUse',
    script: 'scripts/run.sh',
  });
  const attempt2 = seedAuthoringSession({
    phase: 'awaiting-review',
    staging: { 'hook.yaml': validDraftYaml, 'scripts/run.sh': '#!/usr/bin/env bash\necho "attempt 2"\n' },
  });

  const res2 = await finalize({ project: PROJECT, sessionId: attempt2.sessionId, id: collidingId });
  const text2 = await res2.text();
  assert.equal(res2.status, 200, `library-37: a same-id retry against a CLEANED-UP ghost must now SUCCEED (the id was never really taken), got ${res2.status}: ${text2}`);

  assert.ok(existsSync(join(forgeRoot, 'studio', 'hooks', collidingId, 'hook.yaml')), 'attempt 2 must actually install under studio/hooks/ this time');
  const installedDoc = yaml.load(readFileSync(join(forgeRoot, 'studio', 'hooks', collidingId, 'hook.yaml'), 'utf8')) as Record<string, unknown>;
  assert.equal(installedDoc['description'], 'a valid draft -- must now succeed since the id was never really taken', 'the installed hook must be attempt 2\'s draft');
  assert.equal(readStatusPhase(attempt2.sessionDir), 'committed', 'attempt 2 must reach committed on this genuine success');
  assert.equal(existsSync(landedYamlPath), false, "library-37 pin (a): the landed copy must ALSO be gone after attempt 2's OWN successful finalize — it is a bridge dir, never a durable record");
});

test('WI3-5-b (library-37, failure frees the id): a hook draft with a FORBIDDEN_HOOK_BINDING_KEYS key lands then fails -> _interactive-library/<id>/ is gone immediately after (not just after a later retry)', async () => {
  const id = 'library-37-failure-frees-id';
  assert.ok(FORBIDDEN_HOOK_BINDING_KEYS.includes('agent'), 'arrange: "agent" must be a real forbidden binding key');
  const { sessionId } = seedAuthoringSession({
    phase: 'awaiting-review',
    staging: {
      'hook.yaml': hookYamlDraft({ name: 'X', description: 'd', on: 'PreToolUse', script: 'scripts/run.sh', agent: 'forbidden' }),
      'scripts/run.sh': '#!/usr/bin/env bash\necho x\n',
    },
  });

  const res = await finalize({ project: PROJECT, sessionId, id });
  assert.equal(res.status, 400, `arrange: must be refused at step 6, got ${res.status}`);
  assert.equal(existsSync(join(forgeRoot, '_interactive-library', id)), false, 'library-37 pin (b): a FAILED finalize must also leave _interactive-library/<id>/ gone, immediately');
});

test('WI3-5-c (library-37 does not weaken the real collision check): a same-id finalize against an id genuinely held by an existing REAL library entry still 409s, naming that entry — composed with cleanup, _interactive-library/<id>/ is gone afterward too', async () => {
  const collidingId = 'real-library-holder-hook';
  const PRE_EXISTING_YAML = hookYamlDraft({ name: 'Real Holder', description: 'genuinely installed, not a ghost', on: 'PreToolUse', script: 'scripts/run.sh' });
  mkdirSync(join(forgeRoot, 'studio', 'hooks', collidingId, 'scripts'), { recursive: true });
  writeFileSync(join(forgeRoot, 'studio', 'hooks', collidingId, 'hook.yaml'), PRE_EXISTING_YAML, 'utf8');
  writeFileSync(join(forgeRoot, 'studio', 'hooks', collidingId, 'scripts', 'run.sh'), '#!/usr/bin/env bash\necho real\n', 'utf8');

  const { sessionId, sessionDir } = seedAuthoringSession({
    phase: 'awaiting-review',
    staging: { 'hook.yaml': hookYamlDraft({ name: 'Draft', description: 'discarded', on: 'PreToolUse', script: 'scripts/run.sh' }), 'scripts/run.sh': '#!/usr/bin/env bash\necho draft\n' },
  });

  const res = await finalize({ project: PROJECT, sessionId, id: collidingId });
  const text = await res.text();
  assert.equal(res.status, 409, `a REAL library collision must still 409, got ${res.status}: ${text}`);
  const body = JSON.parse(text) as { error?: string };
  assert.ok(body.error && body.error.includes(collidingId), `409 body must name the colliding id "${collidingId}", got: ${JSON.stringify(body)}`);

  assert.equal(readFileSync(join(forgeRoot, 'studio', 'hooks', collidingId, 'hook.yaml'), 'utf8'), PRE_EXISTING_YAML, 'the REAL pre-existing hook.yaml must be BYTE-UNCHANGED');
  assert.equal(readStatusPhase(sessionDir), 'awaiting-review', 'a real-collision failure must also leave the session recoverable');
  assert.equal(existsSync(join(forgeRoot, '_interactive-library', collidingId)), false, 'composed with library-37 cleanup: the landed copy this failed attempt made must ALSO be gone afterward');
});

// ===========================================================================
// PIN F / PIN G (2026-08-28 hostile review) — counter-repro C: an
// agent-authored MULTI-FILE hook package is silently truncated by
// `finalizeHookFromLanded` (packages/library/bridge-studio-authoring.ts), which hardcodes
// reading only `hook.yaml` and `scripts/run.sh` off the landed
// `_interactive-library/<id>/` tree and writes back exactly those two files
// — any other staged file (a README, a sourced `scripts/lib.sh`, ...) is
// dropped on the floor while the route still answers 200 {ok:true}. A hook
// whose entry script SOURCES a sibling that never got installed dies at
// spawn with exit 127 the first time it actually runs.
// ===========================================================================

test('PIN F — finalize preserves every staged file, or refuses naming the file(s) it could not handle (counter-repro C)', async () => {
  const README_BODY = '# Authored hook\n\nThis package ships a helper library.\n';
  const LIB_BODY = 'helper_main() { echo "from lib.sh"; }\n';
  const RUN_BODY = '#!/usr/bin/env bash\n. "$(dirname "$0")/lib.sh"\nhelper_main\n';
  const draftedYaml = hookYamlDraft({
    name: 'Multi-file authored hook',
    description: 'ships README.md + scripts/lib.sh alongside hook.yaml + scripts/run.sh',
    on: 'PreToolUse',
    script: 'scripts/run.sh',
  });
  const id = 'pin-f-multifile-hook';
  const { sessionId } = seedAuthoringSession({
    phase: 'awaiting-review',
    staging: {
      'README.md': README_BODY,
      'hook.yaml': draftedYaml,
      'scripts/run.sh': RUN_BODY,
      'scripts/lib.sh': LIB_BODY,
    },
  });

  const res = await finalize({ project: PROJECT, sessionId, id });
  const text = await res.text();
  const installedDir = join(forgeRoot, 'studio', 'hooks', id);

  if (res.status === 200) {
    // hook.yaml is legitimately normalized/rewritten by the route (fixed
    // field order, an injected `script: 'scripts/run.sh'`, etc. — see
    // finalizeHookFromLanded's own `outDoc` construction) — EXCLUDED from
    // the byte-equality check on purpose. Every OTHER staged file must
    // survive untouched.
    const libPath = join(installedDir, 'scripts', 'lib.sh');
    const readmePath = join(installedDir, 'README.md');
    const runPath = join(installedDir, 'scripts', 'run.sh');

    assert.equal(
      existsSync(readmePath),
      true,
      `PIN F: finalize answered 200 (${text}) but dropped the staged README.md — a multi-file hook package was silently truncated`,
    );
    assert.equal(
      existsSync(libPath),
      true,
      `PIN F: finalize answered 200 (${text}) but dropped the staged scripts/lib.sh — the installed hook's own entry script sources a file that was never installed, so it will fail at spawn`,
    );
    assert.equal(existsSync(runPath), true, 'sanity: the entry script itself must exist');

    if (existsSync(readmePath)) {
      assert.equal(readFileSync(readmePath, 'utf8'), README_BODY, 'PIN F: the installed README.md must be byte-identical to what was staged');
    }
    if (existsSync(libPath)) {
      assert.equal(readFileSync(libPath, 'utf8'), LIB_BODY, 'PIN F: the installed scripts/lib.sh must be byte-identical to what was staged');
    }
  } else {
    assert.ok(res.status >= 400 && res.status < 500, `PIN F: a refusal must be a 4xx, got ${res.status}: ${text}`);
    const body = JSON.parse(text) as { error?: string };
    assert.match(
      body.error ?? '',
      /README\.md|lib\.sh/,
      `PIN F: a refusal must NAME the staged file(s) it could not handle, got: ${JSON.stringify(body.error)}`,
    );
    assert.equal(existsSync(installedDir), false, 'PIN F: a refused finalize must not leave a partial hook package on disk');
  }
});

test('PIN G — a staged entry that is not a regular file (a symlink) is refused, and nothing is written', async () => {
  const RUN_BODY = '#!/usr/bin/env bash\necho ok\n';
  const draftedYaml = hookYamlDraft({
    name: 'Symlink-poisoned hook',
    description: 'stages a symlink pointing outside the staging dir',
    on: 'PreToolUse',
    script: 'scripts/run.sh',
  });
  const id = 'pin-g-symlink-hook';
  const { sessionId, sessionDir } = seedAuthoringSession({
    phase: 'awaiting-review',
    staging: { 'hook.yaml': draftedYaml, 'scripts/run.sh': RUN_BODY },
  });

  // An absolute-path target OUTSIDE the staging dir — a file the operator's
  // authoring session never wrote.
  const outsideTarget = join(tmpdir(), `pin-g-outside-target-${Date.now()}.txt`);
  writeFileSync(outsideTarget, 'not part of the staged package\n', 'utf8');
  const evilLinkPath = join(sessionDir, 'staging', 'scripts', 'evil.sh');
  symlinkSync(outsideTarget, evilLinkPath);

  try {
    const res = await finalize({ project: PROJECT, sessionId, id });
    const text = await res.text();

    assert.ok(res.status >= 400 && res.status < 500, `PIN G: a staged symlink must be refused with a 4xx, got ${res.status}: ${text}`);
    const body = JSON.parse(text) as { error?: string };
    assert.match(
      body.error ?? '',
      /evil\.sh/,
      `PIN G: the refusal must NAME the offending staged entry, got: ${JSON.stringify(body.error)}`,
    );
    assert.equal(
      existsSync(join(forgeRoot, 'studio', 'hooks', id)),
      false,
      'PIN G: a refused finalize must not leave any part of the hook package on disk',
    );
    assert.equal(
      readStatusPhase(sessionDir),
      'awaiting-review',
      'PIN G: the copy threw after the phase advanced to "committing"; the session must come back to "awaiting-review", never stay stuck',
    );

    rmSync(evilLinkPath);
    const retry = await finalize({ project: PROJECT, sessionId, id });
    assert.equal(retry.status, 200, `PIN G: the retry without the symlink must succeed, got ${retry.status}: ${await retry.text()}`);
    assert.ok(existsSync(join(forgeRoot, 'studio', 'hooks', id, 'hook.yaml')), 'PIN G: the retry must actually install the package');
  } finally {
    rmSync(outsideTarget, { force: true });
  }
});
