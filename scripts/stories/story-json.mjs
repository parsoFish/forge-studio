/**
 * story-json.mjs — one story run's verdict record, `demos/stories/<id>/story.json`.
 *
 * `demos/` is local output: git ignores it and CI uploads it as the `stories`
 * artifact. The record therefore keeps whatever the run reports, this
 * checkout's own paths included.
 *
 * Each RED beat in `story.json`'s `beats[]` carries `redKind: 'product' |
 * 'harness'` (absent on a green beat — see `beatVerdict`/`stuckVerdict` in
 * `beats.mjs` and `named()` in `beats-drive.mjs`). 'product' means the runner
 * reached a page and JUDGED it against the beat's declared `expect`; 'harness'
 * means it gave up before any such judgement was possible.
 */
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

/** sha256, hex, first 16 chars. */
function shortDigest(bytes) {
  return createHash('sha256').update(bytes).digest('hex').slice(0, 16);
}

/** `git rev-parse HEAD` in `root`, or `null` when it cannot be read — a
 *  refusal here would stop every run over a checkout mid-rebase. */
function defaultGitSha(root) {
  const res = spawnSync('git', ['-C', root, 'rev-parse', 'HEAD'], { encoding: 'utf8' });
  return res.error === undefined && res.status === 0 ? res.stdout.trim() : null;
}

/** The three trees a story RUN writes to, excluded from the dirty check below:
 *  its frames and story.json, its how-to page on the docs site, and the frames
 *  published for that page. */
const GENERATED_TREES = ['demos/stories', 'apps/docs/src/content/docs/guides/how-to', 'apps/docs/public/media/stories'];

/**
 * Whether `root`'s working tree has uncommitted SOURCE changes, or `null` when
 * that cannot be determined. Scoped past `GENERATED_TREES`: in a multi-story
 * run an unscoped status would report the previous story's own output as dirt.
 * `run` is INJECTED so a test can assert the exact pathspec.
 */
export function defaultGitDirty(root, { run = spawnSync } = {}) {
  const res = run('git', ['-C', root, 'status', '--porcelain', '--', '.', ...GENERATED_TREES.map((t) => `:!${t}`)], {
    encoding: 'utf8',
  });
  return res.error === undefined && res.status === 0 ? res.stdout.trim().length > 0 : null;
}

/** The `spend` field of the record, from `artifactSpend`'s shape. A result that
 *  carries none writes the HONEST GAP, never a bare `$0`, which would read as
 *  "nothing was spent" when nobody looked. */
function spendFieldFor(result) {
  const s = result.spend;
  if (s !== null && typeof s === 'object' && typeof s.usd !== 'undefined') {
    return Object.freeze({ usd: s.usd, unmeasured: s.measured === false ? (s.label ?? true) : false });
  }
  return Object.freeze({ usd: null, unmeasured: 'not passed to the artifact writer' });
}

/**
 * Narrow `summariseRunSpend`'s object to exactly `{measured, usd, label}`, the
 * shape `spendFieldFor` reads: `priced` and `notes` are console diagnostics for
 * the run's own transcript, not the artifact's stable contract.
 */
export function artifactSpend(spend) {
  return Object.freeze({ measured: spend.measured, usd: spend.usd, label: spend.label });
}

/** The beat score `containmentVerdict` prints and decides on. `status` is
 *  DERIVED from the beats and never stored as its own field. */
export function storyRowFrom(result) {
  const beats = result.beats ?? [];
  const greenBeats = beats.filter((b) => b.status === 'green').length;
  // An empty story is not green: `every` is vacuously true on an empty array,
  // which would report a story that ran nothing as a passing story.
  const status = beats.length > 0 && greenBeats === beats.length ? 'green' : 'red';
  return Object.freeze({ id: result.story.id, status, beats: beats.length, greenBeats });
}

/** Write one story's record, with the checkout state and the story-file digest
 *  that produced it. */
export function writeStoryJson(result, root, { gitSha = defaultGitSha, gitDirty = defaultGitDirty, readStoryBytes = readFileSync } = {}) {
  const dir = join(root, 'demos', 'stories', result.story.id);
  mkdirSync(dir, { recursive: true });
  const record = {
    ...result,
    git: { sha: gitSha(root), dirty: gitDirty(root) },
    spend: spendFieldFor(result),
    storyDigest: shortDigest(readStoryBytes(join(root, 'tests', 'stories', `${result.story.id}.story.mjs`))),
  };
  writeFileSync(join(dir, 'story.json'), `${JSON.stringify(record, null, 2)}\n`);
}
