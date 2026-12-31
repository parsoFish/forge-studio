/**
 * An attempt that throws BEFORE its cycle opens a log (here: git cannot create
 * the worktree) still leaves a record. The scheduler parks the manifest in
 * failed/; without an event of its own the reason would exist nowhere.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { runOne } from '../../scheduler-run-one.ts';
import { getPaths } from '../../queue.ts';
import type { PhaseWiring } from '../../phase-wiring.ts';

const ID = 'INIT-2026-12-31-outer-throw';

test('runOne: a throw outside the cycle parks the manifest AND records why, as an orchestrator error event', async () => {
  const root = mkdtempSync(join(tmpdir(), 'forge-runone-throw-'));
  const prevSkip = process.env.FORGE_SKIP_CONTRACT_CHECK;
  process.env.FORGE_SKIP_CONTRACT_CHECK = '1';
  try {
    const git = (cwd: string, ...args: string[]): string => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: 'pipe' });
    const repo = join(root, 'repo');
    const origin = join(root, 'origin.git');
    mkdirSync(repo);
    git(root, 'init', '-q', '--bare', origin);
    git(repo, 'init', '-q', '-b', 'main');
    git(repo, '-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-q', '--allow-empty', '-m', 'base');
    git(repo, 'remote', 'add', 'origin', origin);
    git(repo, 'push', '-q', 'origin', 'main');

    const paths = getPaths(join(root, '_queue'));
    for (const p of [paths.pending, paths.inFlight, paths.readyForReview, paths.merged, paths.done, paths.failed]) mkdirSync(p, { recursive: true });
    const manifestPath = join(paths.inFlight, `${ID}.md`);
    writeFileSync(manifestPath, `---\ninitiative_id: ${ID}\nproject: p\nproject_repo_path: ${repo}\ncreated_at: 2026-12-31T00:00:00Z\niteration_budget: 5\ncost_budget_usd: 5\nclass: code\nphase: in-flight\nflow_id: forge-develop\n---\n\n# x\n`);
    // The worktrees root is a FILE, so `worktree.add` throws.
    writeFileSync(join(root, '_worktrees'), 'not a directory');

    const unreached = async (): Promise<never> => { throw new Error('UNEXPECTED: the cycle must never start'); };
    await runOne(manifestPath, `${ID}.md`, {
      queueRoot: paths.root, worktreesRoot: join(root, '_worktrees'), maxConcurrentInitiatives: 1, heartbeatIntervalMs: 60_000,
      staleHeartbeatMs: 300_000, pollIntervalMs: 5_000, recoverIntervalMs: 300_000,
      notify: { desktop: false, webhook_url: null }, logsRoot: join(root, '_logs'),
    }, undefined, { executor: { run: unreached }, runClosure: unreached, runReflector: unreached } as unknown as PhaseWiring);

    assert.ok(existsSync(join(paths.failed, `${ID}.md`)), 'the manifest is parked in failed/');
    const logPath = join(root, '_logs', ID, 'events.jsonl');
    const events = existsSync(logPath) ? readFileSync(logPath, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l) as { message: string; event_type: string; metadata: { reason?: string } }) : [];
    const threw = events.filter((e) => e.message === 'attempt.threw');
    assert.equal(threw.length, 1, `exactly one attempt.threw event: ${JSON.stringify(events)}`);
    assert.equal(threw[0]!.event_type, 'error');
    assert.match(threw[0]!.metadata.reason ?? '', /_worktrees/, 'the event carries the thrown message');
  } finally {
    if (prevSkip === undefined) delete process.env.FORGE_SKIP_CONTRACT_CHECK;
    else process.env.FORGE_SKIP_CONTRACT_CHECK = prevSkip;
    rmSync(root, { recursive: true, force: true });
  }
});
