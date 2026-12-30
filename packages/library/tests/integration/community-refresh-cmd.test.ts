/**
 * W8-B5 WI-3 — acceptance tests for the ONE load → refresh → write runner
 * (`packages/library/community-refresh-run.ts`) behind
 * `POST /api/studio/community/refresh`.
 *
 * WHAT THIS FILE IS DEFENDING, stated so a future reader knows which failure
 * each test buys:
 *
 *   1. NO TEST MAKES A REAL NETWORK CALL. Every scenario injects a stub
 *      `fetchImpl` (the runner's seam).
 *
 *   2. THE FILE IS THE ASSERTION, NOT THE RESULT. Every failure path
 *      asserts the registry's BYTES are unchanged. An implementation that
 *      reports a refusal after having rewritten `meta.lastRefresh` would pass
 *      a result-only test and would be exactly the "stale served as fresh"
 *      defect this lane exists to close.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

import { communityRefreshRemedy, runCommunityRefresh, type CommunityRefreshRunReason } from '../../community-refresh-run.ts';
import { loadCommunityRegistry } from '../../studio/community-registry.ts';
import type { FetchLike } from '../../studio/community-refresh-api.ts';

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

/** A distinctive, obviously-fake credential. Chosen so a substring search for
 *  it cannot collide with anything else a report might legitimately print. */
const FAKE_TOKEN = 'ghp_TESTTOKENmustNeverBePrinted0000000000';

const HEADER = [
  '# Community registry fixture — this curation header is load-bearing:',
  '# `js-yaml` cannot round-trip comments, so a refresh that rebuilds the',
  '# document without threading `leadingComments` destroys these three lines.',
].join('\n');

/** Two github sources (one of which the partial-failure tests fail) plus one
 *  row whose source is a blog post — the honestly-unrefreshable row that
 *  proves nothing is fabricated. */
function registryYaml(): string {
  return `${HEADER}
meta:
  schemaVersion: 2
  lastRefresh: null

sources:
  "github:obra/superpowers":
    stars: 228000
    starsDisplay: "228k"
    upstreamUpdatedAt: null
    fetchedAt: null
    fetchedBy: seed
  "github:anthropics/skills":
    stars: null
    starsDisplay: null
    upstreamUpdatedAt: null
    fetchedAt: null
    fetchedBy: seed

items:
  - id: handoff
    kind: skill
    name: Handoff
    category: memory
    sourceUrl: "https://github.com/obra/superpowers"
    provenance: "obra/superpowers"
    signals:
      attributedTo: "obra/superpowers"
  - id: brainstorming
    kind: skill
    name: Brainstorming
    category: planning
    sourceUrl: "https://github.com/obra/superpowers"
    provenance: "obra/superpowers"
    signals:
      attributedTo: null
  - id: anthropic-skills
    kind: skill
    name: Anthropic Skills
    category: review
    sourceUrl: "https://github.com/anthropics/skills"
    provenance: "anthropics/skills"
    signals:
      attributedTo: null
  - id: pre-impl-interview
    kind: skill
    name: Pre-impl Interview
    category: planning
    sourceUrl: "https://www.firecrawl.dev/blog/best-claude-code-skills"
    provenance: "firecrawl.dev blog"
    signals:
      attributedTo: null
`;
}

function seedRoot(): { forgeRoot: string; registryPath: string; cleanup: () => void } {
  const forgeRoot = mkdtempSync(join(tmpdir(), 'community-refresh-cmd-'));
  const dir = join(forgeRoot, 'studio', 'community');
  mkdirSync(dir, { recursive: true });
  const registryPath = join(dir, 'registry.yaml');
  writeFileSync(registryPath, registryYaml(), 'utf8');
  return { forgeRoot, registryPath, cleanup: () => rmSync(forgeRoot, { recursive: true, force: true }) };
}

// ---------------------------------------------------------------------------
// Stub fetches — the ONLY network any test in this file sees
// ---------------------------------------------------------------------------

function jsonRes(status: number, body: unknown, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } });
}

const GH_BODY = {
  full_name: 'obra/superpowers',
  stargazers_count: 276412,
  pushed_at: '2026-08-19T17:33:23Z',
  archived: false,
  topics: ['claude', 'skills'],
  html_url: 'https://github.com/obra/superpowers',
};

/** Dispatches on a URL substring. Any unexpected URL is a LOUD failure, never
 *  a silent default 200 — a stub that answers everything hides a refresh
 *  fetching something it should not. */
function fetchFor(map: Record<string, () => Promise<Response>>): FetchLike {
  return async (url: string) => {
    for (const [fragment, handler] of Object.entries(map)) {
      if (url.includes(fragment)) return handler();
    }
    throw new Error(`stub fetch: unexpected URL ${url}`);
  };
}

const failIfCalled: FetchLike = async (url: string) => {
  throw new Error(`NETWORK CALLED for ${url} — the credential check must run BEFORE any request`);
};

function throwsWith(name: string, message: string): () => Promise<Response> {
  return async () => {
    const err = new Error(message);
    err.name = name;
    throw err;
  };
}

async function withToken<T>(value: string | undefined, fn: () => Promise<T>): Promise<T> {
  const had = Object.prototype.hasOwnProperty.call(process.env, 'GH_TOKEN');
  const prev = process.env.GH_TOKEN;
  if (value === undefined) delete process.env.GH_TOKEN;
  else process.env.GH_TOKEN = value;
  try {
    return await fn();
  } finally {
    if (had) process.env.GH_TOKEN = prev;
    else delete process.env.GH_TOKEN;
  }
}

// ===========================================================================
// R — the shared runner
// ===========================================================================

test('R1: no GH_TOKEN — refuses BEFORE any request, and the registry is byte-identical', async () => {
  const { forgeRoot, registryPath, cleanup } = seedRoot();
  const before = readFileSync(registryPath, 'utf8');
  try {
    const r = await withToken(undefined, () => runCommunityRefresh({ forgeRoot, fetchImpl: failIfCalled }));
    assert.equal(r.ok, false);
    assert.equal(r.ok === false && r.reason, 'missing-token');
    assert.match(r.ok === false ? r.message : '', /GH_TOKEN/);
    assert.equal(readFileSync(registryPath, 'utf8'), before, 'a refused refresh must not touch a single byte');
  } finally {
    cleanup();
  }
});

test('R2: GitHub rejects the credential (401) — invalid-token, nothing written', async () => {
  const { forgeRoot, registryPath, cleanup } = seedRoot();
  const before = readFileSync(registryPath, 'utf8');
  try {
    const r = await runCommunityRefresh({
      forgeRoot,
      token: FAKE_TOKEN,
      fetchImpl: fetchFor({ 'api.github.com': async () => jsonRes(401, { message: 'Bad credentials' }) }),
    });
    assert.equal(r.ok, false);
    assert.equal(r.ok === false && r.reason, 'invalid-token');
    assert.equal(readFileSync(registryPath, 'utf8'), before);
  } finally {
    cleanup();
  }
});

test('R3: rate-limited (403 + x-ratelimit-remaining: 0) — its OWN reason, nothing written', async () => {
  const { forgeRoot, registryPath, cleanup } = seedRoot();
  const before = readFileSync(registryPath, 'utf8');
  try {
    const r = await runCommunityRefresh({
      forgeRoot,
      token: FAKE_TOKEN,
      fetchImpl: fetchFor({
        'api.github.com': async () =>
          jsonRes(403, { message: 'rate limit exceeded' }, { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': '1787000000' }),
      }),
    });
    assert.equal(r.ok, false);
    assert.equal(r.ok === false && r.reason, 'rate-limited');
    assert.match(r.ok === false ? r.message : '', /5000/, 'the remedy must name the authenticated limit');
    assert.equal(readFileSync(registryPath, 'utf8'), before);
  } finally {
    cleanup();
  }
});

test('R4: EVERY source failed — no write at all, and each failure keeps its own distinct message', async () => {
  const { forgeRoot, registryPath, cleanup } = seedRoot();
  const before = readFileSync(registryPath, 'utf8');
  try {
    const r = await runCommunityRefresh({
      forgeRoot,
      token: FAKE_TOKEN,
      fetchImpl: fetchFor({
        'obra/superpowers': throwsWith('TimeoutError', 'aborted'),
        'anthropics/skills': throwsWith('TypeError', 'fetch failed: ECONNREFUSED'),
      }),
    });
    assert.equal(r.ok, false);
    assert.equal(r.ok === false && r.reason, 'all-sources-failed');
    const msg = r.ok === false ? r.message : '';
    assert.match(msg, /timeout/, 'the timed-out source must be reported as a timeout');
    assert.match(msg, /network-error/, 'the unreachable source must be reported as a network error');
    assert.equal(readFileSync(registryPath, 'utf8'), before, 'a pass where nothing verified must not rewrite the file');
  } finally {
    cleanup();
  }
});

test('R5: a real 200 stamps lastRefresh + the source rows, preserves the header, and invents nothing', async () => {
  const { forgeRoot, registryPath, cleanup } = seedRoot();
  const now = new Date('2026-08-23T12:00:00.000Z');
  try {
    const r = await runCommunityRefresh({
      forgeRoot,
      token: FAKE_TOKEN,
      now,
      fetchImpl: fetchFor({
        'obra/superpowers': async () => jsonRes(200, GH_BODY),
        'anthropics/skills': async () => jsonRes(200, { ...GH_BODY, full_name: 'anthropics/skills', stargazers_count: 151234 }),
      }),
    });
    assert.equal(r.ok, true);
    assert.equal(r.ok === true && r.wrote, true);

    const written = readFileSync(registryPath, 'utf8');
    assert.ok(written.startsWith(HEADER), 'the curation header must survive the write verbatim');
    assert.match(written, /lastRefresh: "?2026-08-23T12:00:00\.000Z"?/);
    assert.match(written, /stars: 276412/);
    assert.match(written, /fetchedBy: api:github/);
    // The blog-post row is reported honestly and gets NO source row invented.
    const outcomes = r.ok === true ? r.outcomes : [];
    const blog = outcomes.find((o) => o.id === 'pre-impl-interview');
    assert.equal(blog?.status, 'no-upstream');
    assert.equal(blog?.source, null);
    // Structural, not textual: the written document must carry EXACTLY the two
    // real source keys. A fabricated row for the blog-post item — under any
    // quoting the serializer happens to choose — fails here.
    const reloaded = loadCommunityRegistry(registryPath);
    assert.deepEqual(Object.keys(reloaded.sources).sort(), ['github:anthropics/skills', 'github:obra/superpowers']);
    assert.equal(reloaded.sources['github:obra/superpowers'].fetchedAt, '2026-08-23T12:00:00.000Z');
    assert.equal(reloaded.lastRefresh, '2026-08-23T12:00:00.000Z');

    // Two items share one repo — they resolve to the SAME source row, so the
    // counts cannot diverge (exit row E5, re-asserted from this surface).
    assert.equal(outcomes.filter((o) => o.source === 'github:obra/superpowers').length, 2);
  } finally {
    cleanup();
  }
});

test('R6: --dry-run computes a full report and writes NOTHING', async () => {
  const { forgeRoot, registryPath, cleanup } = seedRoot();
  const before = readFileSync(registryPath, 'utf8');
  try {
    const r = await runCommunityRefresh({
      forgeRoot,
      token: FAKE_TOKEN,
      dryRun: true,
      fetchImpl: fetchFor({ 'api.github.com': async () => jsonRes(200, GH_BODY) }),
    });
    assert.equal(r.ok, true);
    assert.equal(r.ok === true && r.wrote, false);
    assert.equal(r.ok === true && r.dryRun, true);
    assert.ok(r.ok === true && r.counts.refreshed > 0, 'a dry run must still REPORT what it would have written');
    assert.equal(readFileSync(registryPath, 'utf8'), before);
  } finally {
    cleanup();
  }
});

test('R7: one source up, one down — the verified row is written, the failed row is byte-identical', async () => {
  const { forgeRoot, registryPath, cleanup } = seedRoot();
  try {
    const r = await runCommunityRefresh({
      forgeRoot,
      token: FAKE_TOKEN,
      now: new Date('2026-08-23T12:00:00.000Z'),
      fetchImpl: fetchFor({
        'obra/superpowers': async () => jsonRes(200, GH_BODY),
        'anthropics/skills': async () => jsonRes(500, { message: 'upstream boom' }),
      }),
    });
    assert.equal(r.ok, true);
    assert.equal(r.ok === true && r.wrote, true);
    assert.equal(r.ok === true && r.errors.length, 1);

    // Read back through the ONE loader rather than string-slicing the YAML:
    // the assertion is about the DOCUMENT, not about how js-yaml quoted a key.
    const reloaded = loadCommunityRegistry(registryPath);
    assert.equal(reloaded.sources['github:obra/superpowers'].stars, 276412, 'the verified source is updated');
    assert.equal(reloaded.sources['github:obra/superpowers'].fetchedBy, 'api:github');
    // The failed source keeps its seed row EXACTLY: still never-verified.
    const failed = reloaded.sources['github:anthropics/skills'];
    assert.equal(failed.fetchedBy, 'seed', 'a failed source must never be stamped as verified');
    assert.equal(failed.fetchedAt, null);
    assert.equal(failed.stars, null);
  } finally {
    cleanup();
  }
});

test('R8: a missing registry file is a typed refusal, never a crash and never a created file', async () => {
  const forgeRoot = mkdtempSync(join(tmpdir(), 'community-refresh-empty-'));
  try {
    const r = await runCommunityRefresh({ forgeRoot, token: FAKE_TOKEN, fetchImpl: failIfCalled });
    assert.equal(r.ok, false);
    assert.equal(r.ok === false && r.reason, 'registry-missing');
    assert.equal(existsSync(join(forgeRoot, 'studio', 'community', 'registry.yaml')), false);
  } finally {
    rmSync(forgeRoot, { recursive: true, force: true });
  }
});

test('R9: every refusal reason carries an ACTIONABLE remedy, and no remedy can leak a credential', () => {
  // Written after a kill-proof run found R3 passing for the wrong reason: it
  // matched /5000/ against the FETCH CORE's own error text, so gutting this
  // module's remedy wording changed nothing and the mutation survived. These
  // assertions name the remedy function directly.
  const reasons: CommunityRefreshRunReason[] = [
    'missing-token', 'invalid-token', 'rate-limited', 'refresh-refused',
    'registry-missing', 'registry-invalid', 'all-sources-failed', 'write-failed',
  ];
  for (const reason of reasons) {
    assert.ok(communityRefreshRemedy(reason).length > 40, `"${reason}" has no usable remedy text`);
  }
  const missing = communityRefreshRemedy('missing-token');
  assert.match(missing, /GH_TOKEN/);
  assert.match(missing, /60/, 'the operator must be told WHY the credential is required, not just that it is');
  assert.match(missing, /5000/);
  assert.match(missing, /\.env\.example/);

  const rateLimited = communityRefreshRemedy('rate-limited');
  assert.match(rateLimited, /60/);
  assert.match(rateLimited, /5000/);

  assert.match(communityRefreshRemedy('invalid-token'), /\.env\.example/);

  // Structural, not incidental: a remedy is a constant string per reason, so it
  // has no way to interpolate the live credential even by accident.
  const withToken = withEnvSync('SHOULD_NOT_APPEAR_IN_A_REMEDY', () => reasons.map((r) => communityRefreshRemedy(r)).join('\n'));
  assert.ok(!withToken.includes('SHOULD_NOT_APPEAR_IN_A_REMEDY'));
});

/** Synchronous GH_TOKEN swap, for the one assertion that does not await. */
function withEnvSync<T>(token: string, fn: () => T): T {
  const had = Object.prototype.hasOwnProperty.call(process.env, 'GH_TOKEN');
  const prev = process.env.GH_TOKEN;
  process.env.GH_TOKEN = token;
  try {
    return fn();
  } finally {
    if (had) process.env.GH_TOKEN = prev;
    else delete process.env.GH_TOKEN;
  }
}
