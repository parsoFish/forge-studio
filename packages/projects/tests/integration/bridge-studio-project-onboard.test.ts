/**
 * project-onboard.test.ts — drives `makeOnboardHandlers`'s three handlers
 * (create, onboard, PUT :id) directly with a fake req/res/ctx (ruling 5: no
 * bridge is booted).
 *
 * `OnboardDeps` (`seedBrain`, `checkBrainSeedContainment`,
 * `isContainedProjectRepoPath`) are FAKED, not the real `@forge/knowledge`/
 * `@forge/flows` implementations — this package cannot import either
 * directly (see `bridge-studio-project-onboard.ts`'s header for the boundary reasoning),
 * and re-testing knowledge's/flows' own containment logic here would just be
 * a slower copy of tests those packages already own. The fakes are
 * structurally faithful (same call shape, same thrown error TYPE on
 * rejection) so the WIRING — does the handler call the right dep with the
 * right arguments, and does it react correctly to a rejection — is what is
 * actually under test.
 *
 * CARRIED ACROSS from `apps/forge/tests/regression/bridge-studio-project-create-containment.test.ts`
 * (this task's brief: report which containment ATs moved here): Defect 2
 * (sibling-project clobber — an application-level, route-owned check, not a
 * path-identity one) and the SEC-03 round-3/4 error-routing shape
 * (`PathGuardContainmentError` from the brain-seed containment check → 400,
 * not 500) are reproduced below as `handleProjectsOnboard` ATs, since both
 * live in the ROUTE handler this file now owns. Defect 1 (the real
 * `isContainedProjectRepoPath` escape shapes), Finding A (`seedProjectBrain`'s
 * own containment), and the two GET-listing positive controls stay with
 * their owning packages (flows/knowledge) — not reproduced here, since this
 * package cannot exercise the real functions without the forbidden import.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync, cpSync, symlinkSync, lstatSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve, sep } from 'node:path';
import type { IncomingMessage, ServerResponse } from 'node:http';

import { makeOnboardHandlers, demoProcessChanged, ONBOARD_SCAFFOLD_SKILLS, type OnboardDeps } from '../../bridge-studio-project-onboard.ts';
import { checkSkills } from '../../preflight-skills.ts';
import { projectStartersDir } from '../../project-create.ts';
import { PathGuardContainmentError, FORGE_ROOT, type RouteContext } from '@forge/kernel';

type Captured = { status: number | null; body: string };

function mockRes(): { res: ServerResponse; captured: Captured } {
  const captured: Captured = { status: null, body: '' };
  const res = {
    writeHead(status: number) { captured.status = status; return res; },
    end(payload?: string) { if (payload !== undefined) captured.body = payload; return res; },
  } as unknown as ServerResponse;
  return { res, captured };
}

const mockReq = () => ({ headers: {} }) as unknown as IncomingMessage;

function ctx(forgeRoot: string, body?: unknown): RouteContext {
  return {
    forgeRoot,
    logsRoot: join(forgeRoot, '_logs'),
    readBody: async () => {
      if (body === undefined) throw new Error('readBody() called by a handler this test gave no body');
      return body;
    },
  };
}

type FakeDeps = OnboardDeps & {
  seedBrainCalls: Array<{ forgeRoot: string; projectId: string; name: string }>;
  checkBrainSeedContainmentCalls: Array<{ forgeRoot: string; projectId: string }>;
};

/** Structurally faithful fakes for the three cross-package dependencies —
 *  see this file's header for why they are fakes, not the real functions. */
function fakeDeps(overrides: Partial<OnboardDeps> = {}): FakeDeps {
  const seedBrainCalls: FakeDeps['seedBrainCalls'] = [];
  const checkBrainSeedContainmentCalls: FakeDeps['checkBrainSeedContainmentCalls'] = [];
  const deps: OnboardDeps = {
    // `opts.dirName` (optional — same shape as the real `seedProjectBrain`):
    // the CREATE route's `scaffoldGreenfieldProject` seeds into a
    // `.staging-<id>-<rand>` dir and renames it into place on success
    // (`project-create.ts`'s transactional staging), so a fake that always
    // wrote to `<projectId>` would leave the staging brain dir missing and
    // fail that rename — onboard (no staging) never passes this, so it still
    // defaults to `projectId`.
    seedBrain: (forgeRoot, projectId, name, opts?: { dirName?: string }) => {
      seedBrainCalls.push({ forgeRoot, projectId, name });
      const dirName = opts?.dirName ?? projectId;
      const brainDir = join(forgeRoot, 'brain', 'projects', dirName);
      mkdirSync(brainDir, { recursive: true });
      writeFileSync(join(brainDir, 'kb.yaml'), `id: ${projectId}\n`);
      writeFileSync(join(brainDir, 'profile.md'), `# ${name}\n`);
      return {
        projectId,
        brainDir,
        files: [
          { path: `brain/projects/${dirName}/kb.yaml`, action: 'created' },
          { path: `brain/projects/${dirName}/profile.md`, action: 'created' },
        ],
      };
    },
    checkBrainSeedContainment: (forgeRoot, projectId) => {
      checkBrainSeedContainmentCalls.push({ forgeRoot, projectId });
    },
    // A lexical stand-in for @forge/flows's real (realpath-identity) guard —
    // sufficient to test the ROUTE's reaction to true/false, not to
    // re-prove flows' own escape-shape coverage (out of scope here).
    isContainedProjectRepoPath: (p, opts) => {
      const root = resolve(opts.projectsRoot ?? join(opts.forgeRoot, 'projects'));
      const resolved = resolve(p);
      return resolved === root || resolved.startsWith(root + sep);
    },
    ...overrides,
  };
  return Object.assign(deps, { seedBrainCalls, checkBrainSeedContainmentCalls });
}

function baseForgeRoot(): string {
  const forgeRoot = mkdtempSync(join(tmpdir(), 'onboard-'));
  mkdirSync(join(forgeRoot, 'projects'), { recursive: true });
  mkdirSync(join(forgeRoot, 'brain', 'projects'), { recursive: true });
  return forgeRoot;
}

// ---------------------------------------------------------------------------
// handleProjectsCreate — POST /api/studio/projects/create (greenfield)
// ---------------------------------------------------------------------------

function isolatedForgeRootWithStarters(): string {
  const forgeRoot = baseForgeRoot();
  const startersDest = join(forgeRoot, 'studio', 'starters', 'projects');
  mkdirSync(startersDest, { recursive: true });
  cpSync(projectStartersDir(FORGE_ROOT), startersDest, { recursive: true });
  return forgeRoot;
}

test('create: a non-matching url is declined', async () => {
  const forgeRoot = baseForgeRoot();
  try {
    const { handleProjectsCreate } = makeOnboardHandlers(fakeDeps());
    const { res, captured } = mockRes();
    const answered = await handleProjectsCreate(mockReq(), res, ctx(forgeRoot, {}), '/api/studio/projects', 'POST');
    assert.equal(answered, false);
    assert.equal(captured.status, null);
  } finally {
    rmSync(forgeRoot, { recursive: true, force: true });
  }
});

test('create: missing appType/northStar is refused 400', async () => {
  const forgeRoot = baseForgeRoot();
  try {
    const { handleProjectsCreate } = makeOnboardHandlers(fakeDeps());
    const { res, captured } = mockRes();
    const answered = await handleProjectsCreate(mockReq(), res, ctx(forgeRoot, { name: 'My Tool' }), '/api/studio/projects/create', 'POST');
    assert.equal(answered, true);
    assert.equal(captured.status, 400);
  } finally {
    rmSync(forgeRoot, { recursive: true, force: true });
  }
});

test('create: a valid greenfield request scaffolds the project and answers 200', async () => {
  const forgeRoot = isolatedForgeRootWithStarters();
  try {
    const { handleProjectsCreate } = makeOnboardHandlers(fakeDeps());
    const { res, captured } = mockRes();
    const answered = await handleProjectsCreate(
      mockReq(), res, ctx(forgeRoot, { name: 'My Tool', appType: 'cli', northStar: 'ship the thing' }),
      '/api/studio/projects/create', 'POST',
    );
    assert.equal(answered, true);
    assert.equal(captured.status, 200, `expected 200, got ${captured.status} body=${captured.body}`);
    const body = JSON.parse(captured.body);
    assert.equal(body.ok, true);
    assert.equal(body.id, 'my-tool');
    assert.ok(existsSync(join(forgeRoot, 'projects', 'my-tool', 'package.json')));
  } finally {
    rmSync(forgeRoot, { recursive: true, force: true });
  }
});

// ---------------------------------------------------------------------------
// handleProjectsOnboard — POST /api/studio/projects (onboard an existing dir)
// ---------------------------------------------------------------------------

test('onboard: a non-matching url is declined', async () => {
  const forgeRoot = baseForgeRoot();
  try {
    const { handleProjectsOnboard } = makeOnboardHandlers(fakeDeps());
    const { res, captured } = mockRes();
    const answered = await handleProjectsOnboard(mockReq(), res, ctx(forgeRoot, {}), '/api/studio/projects/create', 'POST');
    assert.equal(answered, false);
    assert.equal(captured.status, null);
  } finally {
    rmSync(forgeRoot, { recursive: true, force: true });
  }
});

test('onboard: missing name is refused 400', async () => {
  const forgeRoot = baseForgeRoot();
  try {
    const { handleProjectsOnboard } = makeOnboardHandlers(fakeDeps());
    const { res, captured } = mockRes();
    const answered = await handleProjectsOnboard(mockReq(), res, ctx(forgeRoot, {}), '/api/studio/projects', 'POST');
    assert.equal(answered, true);
    assert.equal(captured.status, 400);
  } finally {
    rmSync(forgeRoot, { recursive: true, force: true });
  }
});

test('onboard: the reserved id "new" is refused 400', async () => {
  const forgeRoot = baseForgeRoot();
  try {
    const { handleProjectsOnboard } = makeOnboardHandlers(fakeDeps());
    const { res, captured } = mockRes();
    const answered = await handleProjectsOnboard(mockReq(), res, ctx(forgeRoot, { name: 'new', qualityGateCmd: 'echo ok' }), '/api/studio/projects', 'POST');
    assert.equal(answered, true);
    assert.equal(captured.status, 400);
    assert.match(JSON.parse(captured.body).error, /reserved/);
  } finally {
    rmSync(forgeRoot, { recursive: true, force: true });
  }
});

test('onboard: missing qualityGateCmd is refused 400', async () => {
  const forgeRoot = baseForgeRoot();
  try {
    const { handleProjectsOnboard } = makeOnboardHandlers(fakeDeps());
    const { res, captured } = mockRes();
    const answered = await handleProjectsOnboard(mockReq(), res, ctx(forgeRoot, { name: 'demoproj' }), '/api/studio/projects', 'POST');
    assert.equal(answered, true);
    assert.equal(captured.status, 400);
  } finally {
    rmSync(forgeRoot, { recursive: true, force: true });
  }
});

test('onboard: repoPath outside the projects root is refused 400 (isContainedProjectRepoPath wiring)', async () => {
  const forgeRoot = baseForgeRoot();
  try {
    const { handleProjectsOnboard } = makeOnboardHandlers(fakeDeps());
    const { res, captured } = mockRes();
    const answered = await handleProjectsOnboard(
      mockReq(), res, ctx(forgeRoot, { name: 'escapee', qualityGateCmd: 'echo ok', repoPath: '../outside-projects' }),
      '/api/studio/projects', 'POST',
    );
    assert.equal(answered, true);
    assert.equal(captured.status, 400);
    assert.match(JSON.parse(captured.body).error, /forge projects directory/);
  } finally {
    rmSync(forgeRoot, { recursive: true, force: true });
  }
});

test('forge-8vfn.5.33 follow-up [REGRESSION LOCK]: a symlinked repoPath is refused by the ROUTE-OWNED resolveGuardedPath call ALONE — even when the injected isContainedProjectRepoPath pre-check is stubbed to (wrongly) accept it', async () => {
  // Before forge-8vfn.5.33's follow-up, `projectRoot` was computed by a bare
  // `resolve(ctx.forgeRoot, repoPathRel)` and handed to `deps.isContainedProjectRepoPath`
  // as the ONLY containment layer — this file's header explains why the REAL
  // escape-shape coverage for that dependency cannot live here (packages/projects
  // cannot import @forge/flows; it stays with that package's own tests, and the
  // wire-level round-trip in
  // apps/forge/tests/regression/bridge-studio-project-create-containment.test.ts).
  // The fix adds a SECOND, IN-PACKAGE layer — `resolveGuardedPath(ctx.forgeRoot,
  // repoSegments)` — that packages/projects CAN exercise directly, for the first
  // time, independent of the injected dependency. This test proves that layer is
  // load-bearing ON ITS OWN: the injected `isContainedProjectRepoPath` is stubbed
  // to return `true` unconditionally (simulating a pre-check that would have
  // wrongly let the symlink through), and the route must still refuse.
  const forgeRoot = baseForgeRoot();
  const outsideDir = mkdtempSync(join(tmpdir(), 'onboard-escape-OUTSIDE-'));
  try {
    const evilLink = join(forgeRoot, 'projects', 'evil-escape-link');
    symlinkSync(outsideDir, evilLink);
    assert.ok(lstatSync(evilLink).isSymbolicLink(), 'arrange: the planted path must genuinely be a symlink, or this test is vacuous');

    const deps = fakeDeps({ isContainedProjectRepoPath: () => true }); // wrongly permissive, on purpose
    const { handleProjectsOnboard } = makeOnboardHandlers(deps);
    const { res, captured } = mockRes();
    const answered = await handleProjectsOnboard(
      mockReq(), res, ctx(forgeRoot, { name: 'escapee2', qualityGateCmd: 'echo ok', repoPath: 'projects/evil-escape-link' }),
      '/api/studio/projects', 'POST',
    );
    assert.equal(answered, true);
    assert.equal(
      captured.status, 400,
      `expected the route's OWN resolveGuardedPath call to refuse a symlinked repoPath even with an unconditionally-permissive isContainedProjectRepoPath stub — got ${captured.status} body=${captured.body}`,
    );
    assert.equal(existsSync(join(outsideDir, '.forge')), false, 'nothing must have been written through the symlink target');
  } finally {
    rmSync(forgeRoot, { recursive: true, force: true });
    rmSync(outsideDir, { recursive: true, force: true });
  }
});

test('[Defect 2, carried] onboard: repoPath aimed at an ALREADY-ONBOARDED sibling project is refused 400 — never clobbers its .forge/project.json', async () => {
  const forgeRoot = baseForgeRoot();
  try {
    const victimDir = join(forgeRoot, 'projects', 'victim');
    mkdirSync(join(victimDir, '.forge'), { recursive: true });
    writeFileSync(join(victimDir, '.forge', 'project.json'), JSON.stringify({ name: 'victim', testProcess: { local: { cmd: ['echo', 'victim-real-cmd'] } } }, null, 2));

    const { handleProjectsOnboard } = makeOnboardHandlers(fakeDeps());
    const { res, captured } = mockRes();
    // A FRESH, non-colliding name (so the id-collision 409 never fires) whose
    // repoPath points at the victim's directory.
    const answered = await handleProjectsOnboard(
      mockReq(), res, ctx(forgeRoot, { name: 'totally-different-name', qualityGateCmd: 'echo ok', repoPath: 'projects/victim' }),
      '/api/studio/projects', 'POST',
    );
    assert.equal(answered, true);
    assert.equal(captured.status, 400, `expected 400, got ${captured.status} body=${captured.body}`);
    const victimCfg = JSON.parse(readFileSync(join(victimDir, '.forge', 'project.json'), 'utf8'));
    assert.deepEqual(victimCfg.testProcess.local.cmd, ['echo', 'victim-real-cmd'], 'the victim config must be byte-identical — never overwritten');
  } finally {
    rmSync(forgeRoot, { recursive: true, force: true });
  }
});

test('[SEC-03 round 3/4, carried] onboard: a checkBrainSeedContainment rejection (PathGuardContainmentError) is reported as 400, not 500, and leaves no project.json behind', async () => {
  const forgeRoot = baseForgeRoot();
  try {
    const deps = fakeDeps({
      checkBrainSeedContainment: () => { throw new PathGuardContainmentError('simulated brain-seed containment rejection'); },
    });
    const { handleProjectsOnboard } = makeOnboardHandlers(deps);
    const { res, captured } = mockRes();
    const answered = await handleProjectsOnboard(
      mockReq(), res, ctx(forgeRoot, { name: 'rejectme', qualityGateCmd: 'echo ok' }),
      '/api/studio/projects', 'POST',
    );
    assert.equal(answered, true);
    assert.equal(captured.status, 400, `expected 400, got ${captured.status} body=${captured.body}`);
    assert.equal(existsSync(join(forgeRoot, 'projects', 'rejectme', '.forge', 'project.json')), false, 'a rejected brain-seed containment check must leave no project.json behind');
  } finally {
    rmSync(forgeRoot, { recursive: true, force: true });
  }
});

test('onboard: a scaffold containment rejection is reported as 400 (project-contract-scaffold.ts wiring)', async () => {
  const forgeRoot = baseForgeRoot();
  try {
    // Force checkContractArtifactContainment to reject by planting the
    // project dir itself with a roadmap.md symlinked outside it. The
    // directory must ALREADY exist for the symlink to be planted — so, same
    // trick as the "[Defect 2, carried]" test above, `name` is deliberately
    // DIFFERENT from the pre-existing directory's basename: `id` derives
    // from `name`, and the duplicate-id 409 scan (discoverProjects) only
    // matches on `id`, not on `repoPath` — a fresh `id` with a `repoPath`
    // aimed at the pre-planted directory reaches Phase 1's containment check
    // instead of tripping the (unrelated) 409/sibling-clobber checks first.
    const projectRoot = join(forgeRoot, 'projects', 'guarded');
    const outside = mkdtempSync(join(tmpdir(), 'onboard-scaffold-outside-'));
    mkdirSync(projectRoot, { recursive: true });
    const { symlinkSync } = await import('node:fs');
    try {
      symlinkSync(join(outside, 'ESCAPED.md'), join(projectRoot, 'roadmap.md'));
    } catch {
      rmSync(forgeRoot, { recursive: true, force: true });
      rmSync(outside, { recursive: true, force: true });
      return; // symlinks unavailable in this environment — nothing to assert
    }
    const { handleProjectsOnboard } = makeOnboardHandlers(fakeDeps());
    const { res, captured } = mockRes();
    const answered = await handleProjectsOnboard(
      mockReq(), res, ctx(forgeRoot, { name: 'freshname', repoPath: 'projects/guarded', qualityGateCmd: 'echo ok' }),
      '/api/studio/projects', 'POST',
    );
    assert.equal(answered, true);
    assert.equal(captured.status, 400, `expected 400, got ${captured.status} body=${captured.body}`);
    assert.equal(existsSync(join(outside, 'ESCAPED.md')), false);
    rmSync(outside, { recursive: true, force: true });
  } finally {
    rmSync(forgeRoot, { recursive: true, force: true });
  }
});

test('onboard: a full success wires seedBrain correctly and answers 200 with a bound kb', async () => {
  const forgeRoot = baseForgeRoot();
  try {
    const deps = fakeDeps();
    const { handleProjectsOnboard } = makeOnboardHandlers(deps);
    const { res, captured } = mockRes();
    const answered = await handleProjectsOnboard(
      mockReq(), res, ctx(forgeRoot, { name: 'demoproj', qualityGateCmd: 'echo ok' }),
      '/api/studio/projects', 'POST',
    );
    assert.equal(answered, true);
    assert.equal(captured.status, 200, `expected 200, got ${captured.status} body=${captured.body}`);
    const body = JSON.parse(captured.body);
    assert.equal(body.ok, true);
    assert.equal(body.id, 'demoproj');
    assert.ok(existsSync(join(forgeRoot, 'projects', 'demoproj', '.forge', 'project.json')));
    assert.ok(existsSync(join(forgeRoot, 'projects', 'demoproj', 'roadmap.md')));
    assert.equal(deps.seedBrainCalls.length, 1);
    assert.equal(deps.seedBrainCalls[0]!.projectId, 'demoproj');
    assert.equal(deps.checkBrainSeedContainmentCalls.length, 1);
    const cfg = JSON.parse(readFileSync(join(forgeRoot, 'projects', 'demoproj', '.forge', 'project.json'), 'utf8'));
    assert.equal(cfg.kb, 'demoproj', 'the project must bind to the seeded kb');
  } finally {
    rmSync(forgeRoot, { recursive: true, force: true });
  }
});

test('[forge-8vfn.5.3] onboard: a directory already DISCOVERED on disk with no .forge/ is onboardable, not a 409 (S1 beat 3)', async () => {
  const forgeRoot = baseForgeRoot();
  // Discovered-but-unonboarded: a bare directory on disk, no .forge/project.json —
  // exactly what discoverProjects() reports as hasConfig: false, and exactly
  // what the onboarding form exists to close.
  mkdirSync(join(forgeRoot, 'projects', 'gitweave'), { recursive: true });
  try {
    const { handleProjectsOnboard } = makeOnboardHandlers(fakeDeps());
    const { res, captured } = mockRes();
    const answered = await handleProjectsOnboard(
      mockReq(), res, ctx(forgeRoot, { name: 'gitweave', qualityGateCmd: 'echo ok' }),
      '/api/studio/projects', 'POST',
    );
    assert.equal(answered, true);
    assert.equal(captured.status, 200, `expected 200, got ${captured.status} body=${captured.body}`);
    assert.ok(existsSync(join(forgeRoot, 'projects', 'gitweave', '.forge', 'project.json')));
  } finally {
    rmSync(forgeRoot, { recursive: true, force: true });
  }
});

test('[forge-8vfn.5.3] onboard: an id collision with an ALREADY-ONBOARDED project (has .forge/project.json) still 409s', async () => {
  const forgeRoot = baseForgeRoot();
  const dir = join(forgeRoot, 'projects', 'demoproj');
  mkdirSync(join(dir, '.forge'), { recursive: true });
  writeFileSync(join(dir, '.forge', 'project.json'), JSON.stringify({ name: 'demoproj', testProcess: { local: { cmd: ['echo', 'ok'] } } }, null, 2));
  try {
    const { handleProjectsOnboard } = makeOnboardHandlers(fakeDeps());
    const { res, captured } = mockRes();
    const answered = await handleProjectsOnboard(
      mockReq(), res, ctx(forgeRoot, { name: 'demoproj', qualityGateCmd: 'echo ok' }),
      '/api/studio/projects', 'POST',
    );
    assert.equal(answered, true);
    assert.equal(captured.status, 409, `expected 409, got ${captured.status} body=${captured.body}`);
    assert.match(JSON.parse(captured.body).error, /already exists/);
  } finally {
    rmSync(forgeRoot, { recursive: true, force: true });
  }
});

// G4 (bead forge-8vfn.8.5.4) — the crash-before-project.json retry-tolerance
// AT moved to the sibling `../regression/onboard-project-json-atomicity.test.ts`
// (this file hit the 800-line baseline cap — scripts/baselines/file-size.json
// / check-file-size.mjs).

// ---------------------------------------------------------------------------
// handleProjectPut — PUT /api/studio/projects/:id
// ---------------------------------------------------------------------------

function projectWithConfig(forgeRoot: string, id: string, cfg: Record<string, unknown>): string {
  const dir = join(forgeRoot, 'projects', id);
  mkdirSync(join(dir, '.forge'), { recursive: true });
  writeFileSync(join(dir, '.forge', 'project.json'), JSON.stringify(cfg, null, 2));
  return dir;
}

test('PUT: a non-matching url is declined', async () => {
  const forgeRoot = baseForgeRoot();
  try {
    const { handleProjectPut } = makeOnboardHandlers(fakeDeps());
    const { res, captured } = mockRes();
    const answered = await handleProjectPut(mockReq(), res, ctx(forgeRoot, {}), '/api/studio/projects', 'PUT');
    assert.equal(answered, false);
    assert.equal(captured.status, null);
  } finally {
    rmSync(forgeRoot, { recursive: true, force: true });
  }
});

test('PUT: a DELETE on a matching url is declined, never enters the write logic (W7-B4)', async () => {
  const forgeRoot = baseForgeRoot();
  projectWithConfig(forgeRoot, 'demoproj', { name: 'demoproj', testProcess: { local: { cmd: ['echo', 'ok'] } } });
  try {
    const { handleProjectPut } = makeOnboardHandlers(fakeDeps());
    const { res, captured } = mockRes();
    const answered = await handleProjectPut(mockReq(), res, ctx(forgeRoot, {}), '/api/studio/projects/demoproj', 'DELETE');
    assert.equal(answered, false, 'projects have no DELETE surface — must fall through as unhandled');
    assert.equal(captured.status, null);
  } finally {
    rmSync(forgeRoot, { recursive: true, force: true });
  }
});

test('PUT: writes the changed field and answers 200; a POST to the same url is declined', async () => {
  const forgeRoot = baseForgeRoot();
  projectWithConfig(forgeRoot, 'demoproj', { name: 'demoproj', testProcess: { local: { cmd: ['echo', 'ok'] } } });
  const northStar = () => JSON.parse(readFileSync(join(forgeRoot, 'projects', 'demoproj', '.forge', 'project.json'), 'utf8')).northStar;
  try {
    const { handleProjectPut } = makeOnboardHandlers(fakeDeps());
    const post = mockRes();
    assert.equal(await handleProjectPut(mockReq(), post.res, ctx(forgeRoot, { northStar: 'via post' }), '/api/studio/projects/demoproj', 'POST'), false);
    assert.equal(post.captured.status, null);
    assert.equal(northStar(), undefined, 'a declined POST writes nothing');

    const put = mockRes();
    assert.equal(await handleProjectPut(mockReq(), put.res, ctx(forgeRoot, { northStar: 'updated north star' }), '/api/studio/projects/demoproj', 'PUT'), true);
    assert.equal(put.captured.status, 200, `got ${put.captured.status} body=${put.captured.body}`);
    assert.equal(northStar(), 'updated north star');
  } finally {
    rmSync(forgeRoot, { recursive: true, force: true });
  }
});

test('PUT: an invalid project id is refused 400', async () => {
  const forgeRoot = baseForgeRoot();
  try {
    const { handleProjectPut } = makeOnboardHandlers(fakeDeps());
    const { res, captured } = mockRes();
    const answered = await handleProjectPut(mockReq(), res, ctx(forgeRoot, {}), '/api/studio/projects/..', 'PUT');
    assert.equal(answered, true);
    assert.equal(captured.status, 400);
  } finally {
    rmSync(forgeRoot, { recursive: true, force: true });
  }
});

test('PUT: an unknown project 404s', async () => {
  const forgeRoot = baseForgeRoot();
  try {
    const { handleProjectPut } = makeOnboardHandlers(fakeDeps());
    const { res, captured } = mockRes();
    const answered = await handleProjectPut(mockReq(), res, ctx(forgeRoot, {}), '/api/studio/projects/ghost', 'PUT');
    assert.equal(answered, true);
    assert.equal(captured.status, 404);
  } finally {
    rmSync(forgeRoot, { recursive: true, force: true });
  }
});

test('PUT: under FORGE_DRY_BRIDGE=1 refuses with the typed dry-bridge shape', async () => {
  const forgeRoot = baseForgeRoot();
  projectWithConfig(forgeRoot, 'demoproj', { name: 'demoproj', testProcess: { local: { cmd: ['echo', 'ok'] } } });
  const had = Object.prototype.hasOwnProperty.call(process.env, 'FORGE_DRY_BRIDGE');
  const prev = process.env.FORGE_DRY_BRIDGE;
  process.env.FORGE_DRY_BRIDGE = '1';
  try {
    const { handleProjectPut } = makeOnboardHandlers(fakeDeps());
    const { res, captured } = mockRes();
    const answered = await handleProjectPut(mockReq(), res, ctx(forgeRoot, {}), '/api/studio/projects/demoproj', 'PUT');
    assert.equal(answered, true);
    assert.equal(captured.status, 409);
    assert.equal(JSON.parse(captured.body).error, 'dry-bridge');
  } finally {
    if (had) process.env.FORGE_DRY_BRIDGE = prev; else delete process.env.FORGE_DRY_BRIDGE;
    rmSync(forgeRoot, { recursive: true, force: true });
  }
});

test('PUT: an AGENTS.md file is the single source of instructions — a body instructions field is ignored when one is present', async () => {
  const forgeRoot = baseForgeRoot();
  const dir = projectWithConfig(forgeRoot, 'demoproj', { name: 'demoproj', instructions: 'original', testProcess: { local: { cmd: ['echo', 'ok'] } } });
  writeFileSync(join(dir, 'AGENTS.md'), '# Agents\n\nReal instructions live here.\n');
  try {
    const { handleProjectPut } = makeOnboardHandlers(fakeDeps());
    const { res, captured } = mockRes();
    const answered = await handleProjectPut(mockReq(), res, ctx(forgeRoot, { instructions: 'attempted override' }), '/api/studio/projects/demoproj', 'PUT');
    assert.equal(answered, true);
    assert.equal(captured.status, 200, `expected 200, got ${captured.status} body=${captured.body}`);
    const cfg = JSON.parse(readFileSync(join(dir, '.forge', 'project.json'), 'utf8'));
    assert.equal(cfg.instructions, 'original', 'AGENTS.md present ⇒ the body instructions field must be ignored');
  } finally {
    rmSync(forgeRoot, { recursive: true, force: true });
  }
});

test('PUT: declarationChanged is signalled only on a genuine demoProcess CHANGE, not on every save (W7-B6 projects-28; renamed from demoDesignNeeded, forge-mfv5.2.8)', async () => {
  const forgeRoot = baseForgeRoot();
  const steps = [{ kind: 'capture', text: 'before' }, { kind: 'verify', text: 'gate' }];
  projectWithConfig(forgeRoot, 'demoproj', { name: 'demoproj', demoProcess: steps, testProcess: { local: { cmd: ['echo', 'ok'] } } });
  try {
    const { handleProjectPut } = makeOnboardHandlers(fakeDeps());
    // An unchanged echo of the same steps must NOT trip the banner.
    {
      const { res, captured } = mockRes();
      await handleProjectPut(mockReq(), res, ctx(forgeRoot, { demoProcess: structuredClone(steps) }), '/api/studio/projects/demoproj', 'PUT');
      assert.equal(JSON.parse(captured.body).declarationChanged, undefined, 'byte-equal echo must not trip the banner');
      assert.equal(Object.hasOwn(JSON.parse(captured.body), 'demoDesignNeeded'), false, 'the retired field is never sent');
    }
    // A genuinely different demoProcess must trip it.
    {
      const { res, captured } = mockRes();
      await handleProjectPut(mockReq(), res, ctx(forgeRoot, { demoProcess: [...steps, { kind: 'present', text: 'ship it' }] }), '/api/studio/projects/demoproj', 'PUT');
      assert.equal(JSON.parse(captured.body).declarationChanged, true);
      assert.equal(Object.hasOwn(JSON.parse(captured.body), 'demoDesignNeeded'), false, 'the retired field is never sent');
    }
  } finally {
    rmSync(forgeRoot, { recursive: true, force: true });
  }
});

// ---------------------------------------------------------------------------
// demoProcessChanged — the plain exported pure function
// ---------------------------------------------------------------------------

test('demoProcessChanged: pure decision rule smoke test', () => {
  const steps = [{ kind: 'capture', text: 'x' }];
  assert.equal(demoProcessChanged(structuredClone(steps), steps), false);
  assert.equal(demoProcessChanged([...steps, { kind: 'verify', text: 'y' }], steps), true);
  assert.equal(demoProcessChanged(steps, undefined), true, 'first-ever demoProcess IS a change');
  assert.equal(demoProcessChanged(undefined, steps), false, 'a save without the field never signals');
  assert.equal(demoProcessChanged('not-an-array', steps), false);
});

// ---------------------------------------------------------------------------
// Bead forge-8vfn.6.11.13 (T1 rulings 231/233) — an ONBOARDED project can
// reach flow-ready.
//
// THE GAP, measured on S1 run 4's archived ground. `ContractReadiness` requires
// "≥ 1 relevant skill bound" for `data-flow-ready` and reads it from
// `p.skills ?? []`. Every STARTER already satisfies that — each of
// `typescript-{api,cli,web}` declares `{api,cli,web}-conventions` AND ships it
// project-local at `.forge/skills/<id>/SKILL.md` — but the ONBOARD scaffold
// wrote no `skills` key at all and created no `.forge/skills/`, so gitweave
// read `readyCount` 4 of 5 and `flow-ready: false` however green its preflight
// was. A SYMMETRY GAP between two scaffolds, not a missing feature: the create
// path was never broken.
// ---------------------------------------------------------------------------

/** The shipped library, as the scaffold sees it: a forge root that actually
 *  carries the skill the scaffold binds. Production always does — the
 *  conformance test below pins that — but a bare fixture does not, and the
 *  difference is exactly what the scaffold must react to. */
function withScaffoldSkills(forgeRoot: string): string {
  for (const id of ONBOARD_SCAFFOLD_SKILLS) {
    mkdirSync(join(forgeRoot, 'skills', id), { recursive: true });
    writeFileSync(join(forgeRoot, 'skills', id, 'SKILL.md'), `---\nname: ${id}\n---\n`);
  }
  return forgeRoot;
}

test('[6.11.13] onboard: the scaffolded contract binds at least one skill — an onboarded project can reach flow-ready', async () => {
  const forgeRoot = withScaffoldSkills(baseForgeRoot());
  try {
    const { handleProjectsOnboard } = makeOnboardHandlers(fakeDeps());
    const { res, captured } = mockRes();
    await handleProjectsOnboard(
      mockReq(), res, ctx(forgeRoot, { name: 'gitweave', qualityGateCmd: 'python -m pytest tests/' }),
      '/api/studio/projects', 'POST',
    );
    assert.equal(captured.status, 200, `expected 200, got ${captured.status} body=${captured.body}`);
    const cfg = JSON.parse(readFileSync(join(forgeRoot, 'projects', 'gitweave', '.forge', 'project.json'), 'utf8'));
    assert.ok(Array.isArray(cfg.skills), 'the scaffold must declare a skills array');
    // This IS ContractReadiness's predicate (`skills.length > 0`, from
    // `setSkills(p.skills ?? [])`) — the one unmet element of its five.
    assert.ok(cfg.skills.length > 0, 'an onboarded project with no bound skill can never read flow-ready');
    assert.deepEqual(cfg.skills, [...ONBOARD_SCAFFOLD_SKILLS]);
  } finally {
    rmSync(forgeRoot, { recursive: true, force: true });
  }
});

test('[6.11.13] every id in ONBOARD_SCAFFOLD_SKILLS resolves against the SHIPPED library — the binding cannot rot', () => {
  // The one thing a declared skill must never be is dead: `checkSkills` is a
  // HARD clause, so a constant that drifted out of `skills/` would turn every
  // future onboard hard-red. This asserts against the REAL forge root, not a
  // fixture, which is what makes it a conformance test rather than a restatement.
  const dir = mkdtempSync(join(tmpdir(), 'onboard-skill-'));
  try {
    const clause = checkSkills(dir, { skills: [...ONBOARD_SCAFFOLD_SKILLS] } as never, FORGE_ROOT);
    assert.equal(clause.pass, true, `SKILLS must pass for the scaffolded binding — ${clause.detail}`);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('[6.11.13] the scaffolded binding resolves FORGE-WIDE, which is the property that makes it work', () => {
  // An onboarded project has no project-local skills by definition — that is
  // the whole difference from a starter — so a binding that only resolved
  // project-local would be exactly as dead as no binding at all. The empty
  // temp dir above IS that condition; here it is stated as its own claim so a
  // future edit cannot satisfy the test by shipping a project-local copy and
  // quietly leaving onboarded projects broken.
  const bare = mkdtempSync(join(tmpdir(), 'onboard-skill-bare-'));
  try {
    for (const id of ONBOARD_SCAFFOLD_SKILLS) {
      assert.equal(
        existsSync(join(bare, '.forge', 'skills', id, 'SKILL.md')),
        false,
        'the fixture must have no project-local copy, or this proves nothing',
      );
      assert.ok(
        existsSync(join(FORGE_ROOT, 'skills', id, 'SKILL.md')),
        `${id} must exist forge-wide at skills/${id}/SKILL.md`,
      );
    }
  } finally {
    rmSync(bare, { recursive: true, force: true });
  }
});

test('[6.11.13] the STARTERS were never broken — each ships its declared skill project-local', () => {
  // The measurement that narrowed ruling 231 to the onboard path (ruling 233),
  // pinned so the narrowing stays true: if a starter ever stops shipping its
  // skill, that is a DIFFERENT defect and this says so by name rather than
  // letting the onboard fix look like it covered both.
  const starters = projectStartersDir(FORGE_ROOT);
  for (const type of ['api', 'cli', 'webapp']) {
    const cfgPath = join(starters, type, '.forge', 'project.json');
    assert.ok(existsSync(cfgPath), `${type} must ship a .forge/project.json`);
    const cfg = JSON.parse(readFileSync(cfgPath, 'utf8'));
    assert.ok(Array.isArray(cfg.skills) && cfg.skills.length > 0, `${type} must declare a skill`);
    for (const id of cfg.skills) {
      assert.ok(
        existsSync(join(starters, type, '.forge', 'skills', id, 'SKILL.md')),
        `${type} declares ${id} but does not ship .forge/skills/${id}/SKILL.md`,
      );
    }
  }
});

test('[6.11.13] a forge root WITHOUT the skill gets NO binding — the scaffold never writes one it cannot verify', async () => {
  // The rule the suite taught rather than the one I reasoned out. The first cut
  // declared the id unconditionally, and `onboard-born-green`'s two cases went
  // red: `checkSkills` is HARD, so an unresolvable binding stops a project being
  // born contract-green — the scaffold had created exactly the LYING BINDING
  // that clause exists to catch. A missing library is not an error here; it just
  // means there is nothing honest to bind.
  const forgeRoot = baseForgeRoot(); // deliberately WITHOUT the skills/ library
  try {
    const { handleProjectsOnboard } = makeOnboardHandlers(fakeDeps());
    const { res, captured } = mockRes();
    await handleProjectsOnboard(
      mockReq(), res, ctx(forgeRoot, { name: 'gitweave', qualityGateCmd: 'echo ok' }),
      '/api/studio/projects', 'POST',
    );
    assert.equal(captured.status, 200, `expected 200, got ${captured.status} body=${captured.body}`);
    const cfg = JSON.parse(readFileSync(join(forgeRoot, 'projects', 'gitweave', '.forge', 'project.json'), 'utf8'));
    assert.equal('skills' in cfg, false, 'no key at all — an absent binding, not an empty or dead one');
  } finally {
    rmSync(forgeRoot, { recursive: true, force: true });
  }
});

// ---------------------------------------------------------------------------
// Bead `forge-qm4d` (T1 ruling 673(ii)) — THE ROUTE SAYS WHAT IT PUT IN THE
// OPERATOR'S REPO.
//
// S1 run 5 ended RED on containment with nine undeclared paths in
// `projects/gitweave`. C's 663 attribution reads each session's own
// `file_change` events and accounts for four. `.gitignore`, `roadmap.md`,
// and `.forge/project.json` were written by THIS ROUTE, so
// no session log could ever account for them — and the story failed for the
// product working, since S1's whole subject is that forge creates `.forge/`
// rather than the story creating it by hand.
//
// The assertion is at the ROUTE, not at the scaffold: `scaffold-write-
// provenance.test.ts` proves the emission derives from what the scaffold
// returned, and this proves the route actually performs it. A helper nobody
// calls is the failure this bead already is.
// ---------------------------------------------------------------------------

test('forge-qm4d: onboarding emits a file_change for every path it wrote into the ground', async () => {
  const forgeRoot = withScaffoldSkills(baseForgeRoot());
  try {
    const { handleProjectsOnboard } = makeOnboardHandlers(fakeDeps());
    const { res, captured } = mockRes();
    await handleProjectsOnboard(
      mockReq(), res, ctx(forgeRoot, { name: 'gitweave', qualityGateCmd: 'python -m pytest tests/' }),
      '/api/studio/projects', 'POST',
    );
    assert.equal(captured.status, 200, `expected 200, got ${captured.status} body=${captured.body}`);

    const runs = readdirSync(join(forgeRoot, '_logs')).filter((d) => d.startsWith('_bridge-'));
    assert.equal(runs.length, 1, 'one bridge run, named by the request that caused the writes');
    const changed = readFileSync(join(forgeRoot, '_logs', runs[0]!, 'events.jsonl'), 'utf8')
      .split('\n').filter(Boolean).map((l) => JSON.parse(l) as { event_type: string; output_refs: string[]; metadata?: Record<string, unknown> })
      .filter((e) => e.event_type === 'file_change');

    const projectRoot = join(forgeRoot, 'projects', 'gitweave');
    for (const rel of ['.gitignore', 'roadmap.md', '.forge/project.json']) {
      assert.ok(
        changed.some((e) => e.output_refs[0] === join(projectRoot, rel)),
        `${rel} was undeclared on S1 run 5 and must now be attributable — got: ${changed.map((e) => e.output_refs[0]).join(', ')}`,
      );
    }
    assert.equal(existsSync(join(projectRoot, 'brain')), false, 'Brain 3 is central: the route writes no brain/ into the project repo (forge-mfv5.1.10)');
    assert.equal(changed[0]!.metadata?.['cause'], 'POST /api/studio/projects', 'named by its cause — "forge wrote this" without "why" is half an answer');
  } finally {
    rmSync(forgeRoot, { recursive: true, force: true });
  }
});
