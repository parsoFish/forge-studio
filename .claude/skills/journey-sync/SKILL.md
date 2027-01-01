---
name: journey-sync
description: Keep the story suite (tests/stories/) in sync with forge-ui changes. Use whenever a change touches forge-ui load-bearing state (data-* attributes, routes, surfaces, flows/agents/skills/KB affordances), when adding or retiring a Studio capability, or before closing any session that modified forge-ui. The stories are BOTH the demo and the UI regression gate — a UI change without a story update either breaks the gate or silently rots the demo.
---

# journey-sync — the demo IS the spec

**The name is historical.** This skill served `scripts/journeys/`, which
7.6.131 retired; operator item 66 ruled "Retarget to stories", so the referent
is now the story beat. The directory keeps its name because `CLAUDE.md` invokes
the skill by it; renaming is a follow-up for whoever edits that line.

The story suite (`npm run stories`) is one artifact with **three** jobs — one
more than the journeys had. The operator-facing demo (a narrated clip + stills
in `demos/stories/<id>/`), the DOM-as-metrics regression gate (per-beat
verdicts in that directory's `story.json`), and a how-to document emitted from
the same run. `demos/` is local output: git ignores it, and CI uploads it as
the `stories` artifact. Every story is a user story; every beat is
simultaneously a demo scene, a named test case, and a documented step.

**The sync contract:** any change to a forge-ui surface a story drives must
land with the matching story update in the same PR — beats/checks for the
regression side, narration/captions/clips for the demo side, and the doc
fragment follows from the beats rather than being written separately. The
story's text is the spec an agent diffs the video/stills against; if the text
no longer describes the surface, update BOTH.

## Where things live

- `tests/stories/<id>.story.mjs` — one module per user story: `id`, `docs`,
  `ground` (project, `realSpawn`, `budget_usd`) and `beats`.
- `scripts/stories/story-file.mjs` — `loadStory` / `validateStory`: the beat
  schema, `expect.data` nested resolution, `expect.among` rules, route binding.
- `scripts/stories/run.mjs` — the runner. `--list` prints the shape without
  booting; `--story <id>`, `--costless-only`, `--ceiling`, `--approve-spend`.
- `scripts/stories/story-json.mjs` — `writeStoryJson`, the run record, and
  `storyRowFrom`, the beat score.
- `scripts/stories/docs-fragment.mjs` — `renderDocFragment`, `docPathFor`,
  `writeHowTo` (the page plus the frames it shows).

**Never hardcode a doc path.** `docPathFor(story, root)` resolves it: every
story's page is `apps/docs/src/content/docs/guides/how-to/<slug of the story
title>.md`, so the name moves when the title does.

## Rules encoded the hard way (violate = re-learn expensively)

1. **Entry-point rule:** every clip shows the END-TO-END user journey — start
   where the user triggers the function (library card, project-page button,
   + New CTA), show the trigger click, the progression, the payoff. Never open
   a clip mid-flow on a session screen.
2. **Honesty rule:** never fake a capability. Seeded/emulated stages (AI
   generation under `FORGE_ARCHITECT_NO_SPAWN=1`) mirror what the real runner
   writes and the narration says so. If the UI can't do a thing, the beat
   asserts the true state and the narration owns the limit. Assertions must
   assert reality — three "green" assertions in S5 history only ever passed
   against faked state.
3. **State ownership:** a beat must never mutate the canonical seeded
   session/cycle. Read-only re-reads, clip-only session ids (`${sid}-clip`), or
   clip-only project copies; clean both in the beat tail. A story's OWN ground
   is cleared for it — `ground-clear.mjs` captures then removes the sessions the
   run minted, and the run goes red if one survives.
4. **Clip mechanics:** fresh ephemeral context per clip, 5s context default
   timeout (a missed locator otherwise records 30s of dead video), bounded
   waits, settle at the end, size guard 4M, 1600×1000 default. Palette/zone
   drops are HTML5 DataTransfer dispatch; ReactFlow edges are real mouse drags;
   wait ~800ms after canvas node-drops before wiring (auto-fit transition), and
   wait for async starter seeds to land before driving the canvas.
5. **Pacing:** every information-reveal gets viewer processing time; load-
   bearing moments (e.g. artifact-picker choice) get an explicit on-screen
   caption callout + dwell.
6. **Isolation hazards (real money):** commit before running; the suite binds
   host-global ports 4123/4124. The runner takes the host lock, refuses a
   foreign bridge on 4123, and refuses a costed run while `_queue/` holds work
   (`scripts/stories/preflight.mjs`, `bridge.mjs`). After EVERY run verify:
   `git log -1` unchanged, `git status` clean, no `release-finalize` events in
   fresh `_logs/`, and the PR state untouched (the 2026-07-16 incident
   self-merged a PR with the operator's token).
   **And the session running the suite HOLDS STILL: `gh` mutations go before
   it or after it, never beside it (§15.441).** The run-lock protects the ports
   and the ground; it does not protect the PR namespace, and no script
   compares PR state for you: the check above is yours. Measured 2026-09-12,
   when a post-run check still did: a `gh pr create` fired 27 s after the suite
   took the run-lock, and the lane's own new PR came back as a boundary
   violation against its own run —
   "I hold the lock" is not "I may do anything else in parallel".
7. **Grounding:** seeded cycle data mirrors the real corpus
   (`brain/cycles/_raw/`, archived `_logs/` cycles) with provenance comments.
   New seeds copy a real cycle's shapes, not invented values. The live captures
   under `tests/fixtures/live-capture/` are real and are read by contract tests;
   they are data, not harness, and outlive whatever captured them.
8. **A costed story spends.** `ground.budget_usd` and `realSpawn` are declared
   in the story file — read them before running anything, never a list of ids
   kept elsewhere. A story with a non-zero budget needs an explicit funding
   ruling; `--costless-only` is the safe default when you just want the shape.

## Checklist for a UI change

1. `npm run stories -- --list` — find the affected story/beats without booting.
2. Update the beat's drive/checks for the new surface (`data-*` first — see
   `dev/studio-dom-contract.md`; add/update attributes with the UI
   change itself, then re-run `node scripts/dev-gen.mjs`).
3. Update the narration + captions so the text still describes what's shown;
   re-record the clip if the visible arc changed (entry → progression → payoff).
4. Re-run the affected story (costless ones are free: `npm run stories --
   --story proof`), then the post-run isolation checks (rule 6). Commit the
   story, the UI change and the regenerated how-to page with its frames
   together.
