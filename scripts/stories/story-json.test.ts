/**
 * story-json.test.ts — the run record (`demos/stories/<id>/story.json`) and the
 * beat score the verdict reads, both derived from one run result.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { storyRowFrom, writeStoryJson } from './story-json.mjs';

test('storyRowFrom derives the row from a run result — nothing is stored twice', () => {
  // `status` is DERIVED from the beats, never carried as its own field. That
  // is the campaign's standing cure for declared-data-fails-open: derive the
  // value from its source of truth and give the object no field to store a
  // stale copy in.
  const row = storyRowFrom({
    story: { id: 'smoke', docs: { title: 'Find a project from Home' } },
    beats: [{ status: 'green' }, { status: 'green' }],
  });
  assert.equal(row.id, 'smoke');
  assert.equal(row.status, 'green');
  assert.equal(row.beats, 2);
  assert.equal(row.greenBeats, 2);
});

test('one red beat makes the whole story red', () => {
  const row = storyRowFrom({
    story: { id: 'S5', docs: { title: 'Create an agent' } },
    beats: [{ status: 'green' }, { status: 'red' }, { status: 'green' }],
  });
  assert.equal(row.status, 'red');
  assert.equal(row.greenBeats, 2);
  assert.equal(row.beats, 3);
});

test('a story with no beats is not reported green', () => {
  // Kills `beats.every(green)`, which is vacuously true on an empty array —
  // a story that ran nothing would report as a passing story.
  const row = storyRowFrom({ story: { id: 'x', docs: { title: 't' } }, beats: [] });
  assert.notEqual(row.status, 'green');
});

/**
 * The real-ground fence's verdict (`realGroundFenceVerdict`,
 * `fixture-ground.mjs`) once went RED on the console only: `run-story.mjs`
 * never put it into the `result` object `writeStoryJson` serialises, so a run
 * that failed on this fence left no record of it in its own artifact.
 * `writeStoryJson` — the function that actually builds `story.json` — is
 * where that contract is pinned: carried through when given, absent when
 * not, so a non-fixture story's artifact is unchanged.
 *
 * `realGrounds` carries ONLY `moved` (`forge-8vfn.26` class): `hashed` and
 * `trees` count the grounds and worktrees of the CHECKOUT THAT RAN THE STORY,
 * not the product, and stay on the console summary line. `moved` is `[]` on
 * every clean run, on every host.
 */
// #890 made writeStoryJson hash the story file and read git provenance; these
// doors write into a bare temp root that has neither, so they pass
// #890's own injection seams rather than a story file they do not exercise.
const NO_PROVENANCE = { readStoryBytes: () => Buffer.from(''), gitSha: () => null, gitDirty: () => null };

test('writeStoryJson carries realGrounds: { moved } through to story.json — no hashed, no trees (forge-8vfn.26 class)', () => {
  const root = mkdtempSync(join(tmpdir(), 'story-json-realgrounds-'));
  writeStoryJson(
    {
      story: { id: 'S8', docs: { title: 'Onboard a node-library fixture' } },
      beats: [],
      realGrounds: { moved: [] },
    },
    root,
    NO_PROVENANCE,
  );
  const written = JSON.parse(readFileSync(join(root, 'demos', 'stories', 'S8', 'story.json'), 'utf8'));
  assert.deepEqual(written.realGrounds, { moved: [] });
});

test('writeStoryJson does not itself invent hashed/trees on a realGrounds object that carries them — the shape discipline is the CALLER\'s, not smuggled back in by the builder', () => {
  // A belt to the caller's brace: even if a caller regressed and passed
  // `hashed`/`trees` back in, the builder must not be the reason hashed/trees LOOK safe to
  // reintroduce — it is a pure pass-through, so whatever the caller gives it
  // is whatever story.json gets. This is the CONTROL that proves the field
  // above is scoped by the CALLER's discipline (pinned as a wiring door in
  // fixture-wiring.test.ts), not by anything writeStoryJson does.
  const root = mkdtempSync(join(tmpdir(), 'story-json-realgrounds-'));
  writeStoryJson(
    { story: { id: 'S9', docs: { title: 't' } }, beats: [], realGrounds: { moved: ['x'] } },
    root,
    NO_PROVENANCE,
  );
  const written = JSON.parse(readFileSync(join(root, 'demos', 'stories', 'S9', 'story.json'), 'utf8'));
  assert.deepEqual(Object.keys(written.realGrounds), ['moved']);
});

test('writeStoryJson omits `realGrounds` for a story that never declared it — a non-fixture artifact is unchanged', () => {
  const root = mkdtempSync(join(tmpdir(), 'story-json-realgrounds-'));
  writeStoryJson(
    { story: { id: 'smoke', docs: { title: 'Find a project from Home' } }, beats: [] },
    root,
    NO_PROVENANCE,
  );
  const written = JSON.parse(readFileSync(join(root, 'demos', 'stories', 'smoke', 'story.json'), 'utf8'));
  assert.equal('realGrounds' in written, false, 'a story with no realGrounds field must not gain one');
});

test('writeStoryJson records a path outside this checkout as it is — a local record never stops a finished run', () => {
  const root = mkdtempSync(join(tmpdir(), 'story-json-foreign-path-'));
  const escapes = [{ owner: 'unattributed', root: '/home/other/checkout', paths: ['a.txt'] }];
  writeStoryJson({ story: { id: 'S8', docs: { title: 't' } }, beats: [], fence: { escapes } }, root, NO_PROVENANCE);
  const written = JSON.parse(readFileSync(join(root, 'demos', 'stories', 'S8', 'story.json'), 'utf8'));
  assert.deepEqual(written.fence.escapes, escapes);
});
