/**
 * `resolveInitiativeId` — the check between an operator-typed id and a queue path.
 *
 * `runRequeue` folds the resolved id into `_queue/<state>/<id>.md`, a worktree path and a
 * branch name, so the traversal cases go through `runRequeue` itself with a decoy manifest
 * planted where the escaped path would land.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { resolveInitiativeId } from '../../initiative-id.ts';
import { runRequeue } from '../../forge-requeue.ts';

const CANONICAL = 'INIT-2026-05-19-trafficgame-backpressure-live';

test('resolveInitiativeId: returns canonical input as-is (no registry needed)', () => {
  for (const typed of [CANONICAL, `  ${CANONICAL}\n`]) {
    const r = resolveInitiativeId(typed);
    assert.equal(r.kind, 'ok');
    if (r.kind === 'ok') assert.equal(r.canonical, CANONICAL);
  }
});

test('resolveInitiativeId: unknown input returns kind=not-found', () => {
  for (const typed of ['not-a-real-thing', '', 'traf#1', 'backpressure']) {
    assert.equal(resolveInitiativeId(typed).kind, 'not-found', JSON.stringify(typed));
  }
});

for (const typed of ['../x', 'a/b', `../${CANONICAL}`, `${CANONICAL}/../x`, '/etc/passwd', '..\\x']) {
  test(`runRequeue: the traversal-shaped id ${JSON.stringify(typed)} is refused by name, and the file it points at is untouched`, () => {
    const forgeRoot = mkdtempSync(join(tmpdir(), 'forge-requeue-id-'));
    try {
      const pending = join(forgeRoot, '_queue', 'pending');
      mkdirSync(join(pending, 'a'), { recursive: true });
      const decoy = `---\ninitiative_id: ${CANONICAL}\nproject: demo\n---\n# decoy\n`;
      const decoys = [join(forgeRoot, '_queue', 'x.md'), join(forgeRoot, '_queue', `${CANONICAL}.md`), join(pending, 'a', 'b.md')];
      for (const p of decoys) writeFileSync(p, decoy);
      assert.throws(() => runRequeue(typed, { forgeRoot }), (err: Error) => {
        assert.match(err.message, /no initiative resolves/);
        assert.ok(err.message.includes(typed), 'the refusal names the id');
        return true;
      });
      for (const p of decoys) assert.equal(readFileSync(p, 'utf8'), decoy);
    } finally {
      rmSync(forgeRoot, { recursive: true, force: true });
    }
  });
}
