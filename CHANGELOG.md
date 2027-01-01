# Changelog

All notable changes to Forge are documented here.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres (loosely, pre-1.0) to [Semantic Versioning](https://semver.org/).

## [1.0.0] - Unreleased

**The 1.0 plan: a construction platform, packaged along its seams.** *Delete
the weight, cut the tree along its real boundaries, make the example factory
deletable, and prove it with ten operator stories that are the e2e test, the
demo and the usage doc at once.* Eight milestones (M0–M7) driven as parallel
lanes, PRs #228 onward, each milestone closed by a real merge on a real
ground or recorded NOT MET. The version stays 0.x until the tag; the plan and
its exit tables are in [`docs/roadmaps/1.0.md`](docs/roadmaps/1.0.md). The
work below ships on main as **0.10.0** (2026-10-05) and through the gitweave
capstone's I1–I3; 1.0.0 is tagged after the capstone's I4–I6, an operator
review of what GitWeave does, and an improve-and-simplify runway.

### Added

- **Nine packages and two apps** (M2–M4, [D-29](./DECISIONS.md)):
  `contracts ← kernel ← {library, knowledge, projects} ← agents ← sessions ←
  flows ← stations ← factory ← apps/{forge, studio}` under npm workspaces, the
  allow-graph enforced by dependency-cruiser as a shrinking ratchet, per-package
  LOC caps in `QUARRY.md`, an 800-line file cap and one owner per file.
  `SPEC.md` holds the six contracts, each enforced by a contract test.
- **The story harness** (M1, M6): ten operator stories under `tests/stories/`
  — onboard a project, create one, reset a contract, create a flow, an agent,
  a KB, library components, install from the community registry, do it all
  through the assistant, and run the example factory to a merged PR from
  Studio. One script yields the verdict per beat, the clip and frames, and the
  tutorial or how-to page. Stories run on forge-owned fixture grounds (M7).
- **A deletable example factory** (M5, [D-32](./DECISIONS.md)):
  no package imports `@forge/factory`; the assembly reaches it through one
  resolution seam that treats absence as supported, and a CI job proves the
  platform boots with the package removed.
- **Change class and typed acceptance criteria** (M5, [D-34](./DECISIONS.md)):
  a required `class: code | docs | config | infra` the architect sets and every
  work item inherits; an operator-authored class → gate-profile table; typed
  `{given, when, then}` criteria shared by architect, PM, review and PLAN.html.
- **A second factory from data** (M7): `forge-docs` runs architect → plan →
  build → integrate → review → verdict with one enumerated seam entry in
  `apps/forge` and zero platform edits, merged on gitpulse.
- **A spend bound that halts** (M7): a declared per-initiative ceiling stops
  the cycle with a named, resumable event; proven by a deliberate-breach
  control run.
- **`forge project reset` / Studio "Rebuild contract"** (M4–M5): regenerates a
  project's contract mechanisms from the current template, preserving its
  north star, instructions and secrets, with a drift report.
- **Every operator interaction is a session kind** (M7, [SPEC §5](./SPEC.md)):
  the plan gate, verdict gate and reflection run through the one generic
  session panel with a finalizer; the second verdict-write path is gone.
- **Demo evidence** (M7): story-derived demos, in-clip cinematography, media
  in the PR, and a no-delta control run.
- **Studio supervises `forge serve`** (M7, [D-12](./DECISIONS.md)): `forge studio` starts
  one serve per forge root, restarts it with backoff, stops it once on exit and
  reports its state on `GET /api/health`; claimable work runs at once, with no
  scheduler lifecycle control anywhere.
- **The one emergency halt** (M7, [D-03](./DECISIONS.md)):
  one Studio control, shown on every page while on, stops every new claim —
  queue claims, fix-loop re-entry and agent dispatches — while every active
  run finishes; the record survives restarts, and releasing it starts the
  queued work in order.
- **One start, one end** (M7): a run id has at most one live agent turn,
  refused in code with a 409; every agent, node and cycle start writes exactly
  one end on every exit, an operator stop ending `stopped`; the story harness
  checks this pairing at the end of every run.
- **The forge repo's refs are guarded** (M7): a `reference-transaction` hook
  refuses any agent commit to, or ref move in, the forge repo; a session turn's
  budget is the lesser of what the session declared and what the bridge funded.
- **The published site** (docs refactor W0–W7, R13/R16): one Astro site under `apps/docs` — a getting-started
  path, one guide per primitive, a how-to per story rendered from the story itself (`generated_from:`, never
  hand-edited), and `covers:` front matter tying every page to the code it documents. Agent-dev material
  (SPEC, DECISIONS, QUARRY, plans) stays out of the site. Word budgets are ceilings (D-37); word ceilings, a
  stale-path citation check and a banned-content lint run in CI.
- **One readiness verdict** ([SPEC §6](./SPEC.md)): a project is ready when its five Face-A declarations and
  its dependencies hold, and every claim is gated on it. **The demo planner plans, the orchestrator proves**
  ([D-45](./DECISIONS.md)): the planner chooses evidence form and narrative as inert data; the declaration is
  the means, the orchestrator captures and compares.
- **Kickoff gate with operator-authored work items** ([D-48](./DECISIONS.md)): after the plan is approved the
  operator can add, edit and delete work items (title, typed criteria, gate command, files, dependencies —
  defaulting to the plan's leaves) before the first build; D-47 coverage re-evaluates with them; refused by
  name once built.
- **PM repair turns** ([D-49](./DECISIONS.md)): a set-validation failure gives the project manager up to two
  repair turns fed its own errors verbatim; Requeue on such a failure repairs, never re-plans; exhaustion is
  terminal by name with the errors recorded.
- **Typed send-back at the verdict gate** (amended [D-20](./DECISIONS.md)): the verdict surface offers the same
  typed work items (rationale, criteria, gate command, files); a runnable command found in a blocking comment
  becomes the fix item's gate.
- **Save owns its PR** (capstone fixes .22/.23/mfv5.1.33): Save on a protected branch opens the PR, merges
  only on the presence of green, and deletes the merged remote branch so the next Save fast-forwards.
- **Truthful review** (mfv5.1.30): a review scopes an appended work item by the commits recorded for it,
  refuses to reuse prior findings once a work item has delivered since the judged head, and judges a runnable
  WHEN by running it. **Truthful verdict card** (nk1y.33/.34): the headline reads from reviewer blockers and operator comments
  alike; approving over an open blocker requires the operator's rationale, recorded in the verdict and PR body.
- **A dev loop that cites the gate** (nk1y.35): every iteration brief carries the gate's own stdout; a repeat
  failure shows both outputs side by side; "stale" without a run at head is refused.
- **Reflection folds the operator's answers back** (nk1y.27/.26): themes are amended after the operator answers,
  with a named event; multi-answer questions render as checkboxes.
- **UI design constraints** ([D-46](./DECISIONS.md), `dev/UI-CONSTRAINTS.md`): height budgets per surface
  type, a density-token scale with no literal pixels, at most five top-level sections; every Studio route and
  generated how-to measured and brought inside (the S10 how-to 43,436 → 7,161 px; seven Studio routes brought
  inside their budgets).
- **Brain index per category** ([D-44](./DECISIONS.md)): every committed theme is linked from its category
  index; `forge brain lint` flags an orphan theme.
- **Minimal verdict page** (mfv5.1.31): the verdict/demo gate is a story-led page in forge's identity, stdout as
  the default evidence for CLI checkpoints, review above demo (16,788 → 1,598 px).
- **Capstone: GitWeave through forge** (R13, forge-mfv5): onboarding, I1 "honest baseline" (543 tests from 242
  failing, GitWeave #42), I2 "apply engine, Terraform retired" (live acceptance against a real org,
  GitWeave #44) and I3 "self-service" — I3a, the green apply path (GitWeave #45, `93fbaec`), and I3b,
  self-service with request-time policy (GitWeave #47, `285848c`, after four verdict rounds) — each planned,
  built, reviewed, demoed and reflected by the example factory under declared ceilings. The forge gaps I3
  surfaced were fixed on main: a Kickoff Start rebases onto main (#1211); a gate whose only result is skipped
  does not pass (#1216); the fix-loop drain halts on a terminal failure (#1218); a resume rebase tolerates
  forge's own scratch (#1219); the demo planner gets a repair turn (#1220); an operator-authored work item's
  criteria each carry a falsifying check ([D-20](./DECISIONS.md), [D-47](./DECISIONS.md); #1221), and a guard
  check keeps its exit-code verdict (#1222); a
  boot classifies a stranded run and a resume never recreates its branch from main
  ([D-06](./DECISIONS.md); #1223).

### Changed

- **Identity** (M7): the package is `forge-studio`, a builder of software
  factories. The develop flow is the example factory, and its gates are its
  own; `check-identity` fails any current-state doc that narrates them as the
  product's.
- **Stories run from Studio end to end**, driving the real nav and asserting
  `data-*` state per beat; costed stories refuse to start without
  `--approve-spend`.
- **Resume** keeps a halted attempt's work: `resume_from` gains `plan` and
  `pr-open`, and a resumed develop run rebases once at re-entry
  ([D-06](./DECISIONS.md)).
- **Session ceilings** (nk1y.5): every session kind runs under a declared ceiling; an unpriced or crashed call
  is charged its remaining cap; the architect fails closed by name with the resume act shown.
- **Studio's first bridge call uses the launched port** (nk1y.29); the brain write lease lives under
  `_logs/`, is released on SIGTERM and a dead holder's lease is reaped at boot (nk1y.28).

### Removed

- The flat `orchestrator/` and `cli/` production trees, `loops/`, and the old
  journey harness — its journey scripts, UI walkthrough, dead-paths crawler,
  recorded e2e demos and their CI jobs — replaced by the story suite.
- The instruction-layer cruft (M0): stale docs, one-shot brain notes and
  SKILL.md drift, culled before any code moved; hand-written docs held at
  ≤ 25 pages.
- Every open bead the plan produced (M7): closed as fixed and merged or
  closed with a named reason; the flake register emptied.
- The 320-px filmstrip composite as a checkpoint's evidence: the native still is kept, the grid is a thumbnail
  (nk1y.30).
- CLI verbs with a second door or no caller: `forge init` (`forge studio` scaffolds on launch), `forge create`,
  `forge project migrate`, `forge community` and the per-kind verbs `forge architect`, `forge demo-builder` and
  `forge project-brain` (every agent starts as `forge agent run <id>`); `npm run verify:cycle`.
- Every trigger kind but `merged`: cron, webhooks (`POST /api/hooks/:id`), `flow-complete` and `agent-complete`,
  the flow-run request queue, the builder's trigger editor and the agent page's standing-trigger list with its
  read (`GET /api/triggers`), with the `croner` and `@octokit/webhooks-methods` dependencies.
- The runtime adapter registry, the gemini and aider adapters and the `runtime.sdk` field: agents run on the
  Claude Agent SDK ([D-01](./DECISIONS.md)).
- Definition keys that changed nothing at run time: an agent's `brainAccess` (the project manager's brain-read
  check is now unconditional), `materials` and the attach-files run option, `executor` and the inert iteration
  and gate fields; a flow's `budgets.wedgeKillMs` and a node's `resumable`; a session kind's `legacyRoutes` and
  the structured turn style; `project.json`'s `repo`, `buildProcess`, `logging`, `metrics` and `sweep`.
- Knowledge maintenance doors: the Consolidate button, the operator-started cleanup, guidance pinning, the
  Ingest Activity tab, the starter packs and the retention tag. The drain and the index refresh stay.
- Studio surfaces with a second door or no press: the gate bar beside the verdict page, the activity drawer and
  the event tail, the project page's Start work bar, the roadmap canvas (now an ordered list), the project
  showcase page, the redirects for retired URLs and the search boxes on the Flows, Hooks, Templates and
  Connections indexes.
- Bridge routes nothing in the repository called, among them `GET /api/graph`, `GET /api/liveness`,
  `POST /api/runs` and `POST /api/initiatives`.
- Desktop and webhook notifications (`notify` in `forge.config.json`), and the per-cycle `report.md`,
  `recap.md` and `brain-lint.md`.
- Six skills no spawn path loaded (`cruft-sweep`, `pre-impl-interview`, `handoff`, `demo`, `changelog-semver`,
  `doc-updater`), and `brain-maintenance` with the cleanup it drafted.
- Harness weight: the lane scripts of the tiered-orchestration skill, the verify-cycle family, the story
  alignment gate and the story gallery. `demos/` is local output and no longer tracked (317 files).

## [0.9.0] - 2026-08-28

**Wave 8, "Coherence."** *Make what forge is doing legible to its operator, and
make what the operator does to forge durable.* Eight operator notes and every
open P1/P2 bead, driven as sixteen lanes plus a six-lane fix wave (22 in all) lanes and PRs #202–#226, closed
by a hostile exit gate whose findings became a sixth-lane fix wave. The full
close-out — exit criteria with their evidence, what the gate found, and the
lessons — is in [`docs/roadmaps/README.md`](docs/roadmaps/README.md) under
"Wave 8 — Coherence".

### Added

- **Monitor pillar** (`/monitor`, ON-8): flow runs, standalone agent runs,
  interactive sessions, queue/scheduler and attention in one place; Home keeps a
  summary strip fed by the same derivation. The Run button on an agent page is
  reachable without scrolling — and the journey now hit-tests the control
  itself, not its panel.
- **Drain transparency** (ON-3/ON-4): every drain finding carries a
  before/after diff, deep-links to its node in Explore, and a pending draft
  raises a Home attention row. The edit-soundness audit covers every edit the
  agent can make — no class filter, scope derived from the KB, one write-root
  fence for both spawn paths — so a drain can no longer delete a real brain
  edge silently (`forge-d8l`, closed at the fourth recurrence).
- **Session surface fits every kind** (ON-5): panes are derived per session
  from its real turns and live affordances; no kind shows an empty
  architect-shaped transcript. Legacy-shape sessions (pre-`status.json`) are
  readable instead of 404ing behind a link.
- **Library authoring** (ON-6): templates get an authoring loop through the
  creation agent; the template editor has one dismiss control. A hook approval
  pins the **whole package** it authorises — any changed file makes it
  needs-review, the scanner reads every executable file, and `finalize`
  preserves every staged file or refuses with a reason.
- **Community pulls real data** (ON-1): a deterministic API refresh with no
  LLM turn, a repo-scoped registry, rows that link back to their source; the
  `community-refresh` session kind is retired.
- **Library hooks actually dispatch**: a bound, approved hook fires at all seven
  spawn sites, with a credential fence and an enumeration ratchet that also
  sees adapter-registry spawn sites.
- **Failure visible everywhere** (ON-7): a failed architect/PM reads as failed
  with its error and phase; the last fail-open Studio read is closed; a
  deterministic PM failure is never classified transient and retries zero
  times; split work-item ids (`WI-4a`) are accepted and chained.
- **ADR 045** — the operator workspace (`_local/`) and promotion into forge
  core (ON-2, design spike; build tracked as beads).
- **Projects index** tells broken from healthy, with activity/progress derived
  from the source of truth, and filter/sort/search.
- **`ui:journey` is crash-idempotent**: one root cause (no signal handlers,
  ~19 of 25 cleanup steps unreachable) behind two "flaky" beats; a runtime
  residue ratchet; the journey host lock identifies a checkout's Studio.
- **Gates that bite**: `check-raw-fs-guarded`'s scope is derived from bridge
  reachability (which found an unguarded `TriggerTarget.ref` path escape and
  put `bridge-recovery`'s routes under the lint); forged or non-ancestor
  `main@sha` baseline stamps are refused; Start Run can no longer silently
  repoint a queued initiative.

### Changed

- Rate-limit detection in the failure classifier reads the error's own fields
  (the previous blob scan had zero real-world precision across 354 cycle logs).
- `MONITOR_SECTIONS` removed; the `/monitor` sessions section is headed
  "Active sessions".
- The community registry's freshness is derived from `registry.yaml`
  `meta.lastRefresh`, never from session rows.

### Fixed

- A deterministic PM failure whose metadata contained a rate-limit token was
  classified transient and retried twice (F3); a cost-ceiling stop could be
  outranked by a rate-limit error in the same window (F3).
- The drain's edge-soundness audit skipped `prose`-classed edits and
  snapshotted one brain directory while the agent wrote anywhere; a deleted
  brain file was never audited; `approveKbCleanup` applied parked drafts with
  no audit; operator-created KBs sat outside the slug universe; a zero-findings
  consolidate read "cleared" (F1, `forge-d8l` 4th recurrence closed).
- A hook approval survived a swapped sibling file — the swapped code ran
  under an approval issued for different bytes; `finalize` silently truncated
  multi-file hooks; an O(N³) file selection stalled the bridge 1.9 s per hook
  (F2).
- The agents journey measured the Run panel's rect, not the control's — the
  panel was being crushed by the YAML preview and Playwright's auto-scroll hid
  it; the monitor journey passed vacuously at zero state; three `agents.mjs`
  fixtures leaked `_logs/_agent-*` dirs (F4).
- `check-raw-fs-guarded` was scoped by filename — two byte-identical tainted
  files, only the `bridge-studio*` one scanned; an unguarded `TriggerTarget.ref`
  wrote outside the queue root; the baseline-stamp CI job re-shallowed itself
  (F5).
- Wave-8 surfaces linked to 236 legacy-shape sessions the read route 404'd
  (F6).
- `ui:journey` left gitignored session state after a kill and silently failed
  later runs (C2b); Start Run silently repointed a queued initiative (A3); the
  refresh registry draft's Approve was permanently disabled (wave-7 residue
  closed by B5).

### Known gaps carried to wave 9 (named, not rounded)

the wave-8 scope row "every open P1 and P2 bead" is **NOT MET** and is recorded that way. Twenty-six beads are re-homed under a wave-9 head epic (`forge-59ca`): the wave-7 regate residue clusters the lanes partially closed (`forge-6gv.2.1`, `.3.1`, `.5.1`, `.5.2`, `.6.1`, `.7.2`, `.8.1`, `.8.2`, `.9.1`, `.9.2`, `.13.1` — all P1, each annotated per row with what landed), the two P1s the ON-7 real-cycle vehicle surfaced (`.16` cost ceiling enforced only at phase boundaries, `.17` a deliverable in a gitignored path), the F-wave follow-ups (`.20`, `.28`, `forge-ler4`, `forge-u8y2`, `forge-3mxa`, `forge-38dl`, `forge-rofi`, `forge-9694`, `forge-92r7`), the three ADR-045 build beads (`.10.1–.3`), and `forge-hqkm` (the uncapped `_logs/` scan, plus its two unfiled siblings now filed as `forge-omk0`). Behind them: 25 `[W8-C4]` P3 beads minted from the exit gate's S3 findings. R3-02 (skill-generator flow), named wave-9 head by the wave-8 plan, is sequenced against this residue by the operator.

## [0.8.0] - 2026-08-22

**Wave 7, "Close the loops."** The operator's first week of daily-driving
Studio became a 338-finding register, sixteen initiatives across four waves,
and PRs #173–#199 plus this gate round. Judged against one question per
initiative: *does the operator get from "start" to "done" without a terminal?*
The full close-out — exit criteria with their evidence, the 262-of-262
route-coverage accounting, and fourteen lessons — is in
[`docs/roadmaps/README.md`](docs/roadmaps/README.md) under "Wave 7 — Close the
loops". This section also carries the accumulated unreleased work that shipped
alongside it (0.7.0 was tagged without its own section).

### Added

- **The walkthrough harness is a standing gate** (`scripts/ui-walkthrough/`):
  a deterministic crawl with console/4xx/page-ready assertions and a
  per-environment coverage floor, plus the ten-cluster explorer fan-out that
  spends real tokens where a path can only be validated by running it.
- **`e2e-deadpaths` runs in CI** as its own job — it had been carrying
  structural a11y assertions that nothing executed.
- **`scripts/check-disabled-reason.mjs`** in CI with an empty allowlist: every
  disabled primary CTA names why, inputs included.
- **`forge-ui/tsconfig.tests.json`** — the first tsc project to typecheck
  forge-ui's own tests; it found five real type errors on arrival.
- **Session lifecycle**: cancel/abandon for every session kind; a runner crash
  reads `crashed` with its stderr; stall detection.
- **The scheduler is a first-class Studio object again** — status plus
  start/pause/stop on Home and the Flows pillar.
- **Library authoring** — skills, hooks, templates and connection config gain
  create/edit/delete.
- **Per-question interview forms**, and a `revise` verdict on every draft kind.
- **Per-route tab titles, breadcrumbs, skip-link landmarks and focus-visible**,
  with an `--accent` token that is actually contrast-checked.

- **Brain-maintenance agent (R4-19-F2).** `forge brain lint` gains two
  judgment-tier checks — `duplicate-theme` and `dangling-edge` (which found 2
  real dangling edges in forge's own brain) — and a `kb-cleanup` interactive
  session kind ships as pure turnSpec data on the ADR-043 primitive (no new
  orchestrator runner), with its brain-maintenance skill structurally
  excluded from brain-ingest and a cleanup-plan approval flow driven by the
  kb-maintain journey.
- **List-level KB health (UI honesty pass).** The `GET /api/studio/kbs`
  descriptor carries a per-KB lint summary (computed per call, derived not
  stored), Home's attention strip gains a real KB-skew row through the existing
  `fetchStudioKbs()` — no new polling path — and every OOTB badge reads a
  server-side per-type `provenance` field (honest `unknown` where the server
  cannot attest, instead of client-side inference).

### Changed

- **The Reflect flow is retired**; the reflector runs as a post-merge agent run
  and on demand. **Onboarding is a session kind**, not a flow.
- The flow **RunRail collapses its COMPLETE group** past 10 runs, and the
  **history ledger pages** 15 rows at a time. Both are deliberate; the
  walkthrough crawler now expands progressive disclosure before harvesting
  links, because hiding links from an operator's eye also hides them from a
  crawler.
- A session row carries the **mapped** run status on `data-run-status` and its
  raw runner phase on `data-session-phase`.
- `expectedRoutes.host` re-recorded 924 → 715 after the one-id rule collapsed a
  duplicate cycle id-space — 262 of the 266 unreached routes are bare-id
  `/artifact` duplicates still reachable under the canonical id.
- `npm run lint` honours `.gitignore`, so it no longer reds on local notes that
  CI never sees.

- **Runner prompts re-authored onto `SKILL.md` (R4-23, ADR-024).** The four
  legacy interactive runners (instructions-creator, demo-builder,
  project-brain-builder, architect) were each driven by TWO prompts: their
  agent's `SKILL.md` **and** a second, hand-written TypeScript prompt appended
  after it — so the agent's intent lived in two places and the TypeScript half
  won. Each runner's task prose now lives in its `SKILL.md` as
  `<!-- turn: <id> -->` sections selected by one shared loader
  (`loadSkillTurnPrompt`), and the runner keeps only data assembly and control
  flow. Accepted LIVE, one real spawn per kind, not by golden byte-match.
- **Skill-prompt loading now fails LOUD.** The four runner-private
  `loadSkillPrompt` helpers fell back to a one-line default when the skill file
  was missing or unreadable. That was survivable when the skill was only a
  preamble; now that the task instructions live there, a fallback would launch
  an agent with no task and no signal. The shared loader throws instead, naming
  the skill, the requested turn id and the available ids.

### Removed

- **`resolveInteractiveAgent`** (ADR-043 §4's interactive-host mirror) — dead
  exported orchestrator surface with zero production callers since it landed
  (bead `forge-4y7`). `resolveDispatchableAgent` is byte-for-byte untouched;
  the complement property is now asserted against the shared
  `agentCapabilityDescriptor` predicate.

### Fixed

- **An agent whose last standalone run died could never be run again.** The run
  panel reattached to it, believed it `running` forever, and disabled the whole
  form with no reason on any control.
- **Studio's own shipped `basic` starter flow could never run**: a starter
  materialised by a flow save carried no `phase`, so dispatch failed while the
  readiness panel showed green.
- **Every project onboarded through the standard form could never be saved** —
  `git init` with no first commit left an unborn HEAD and every Studio write
  500'd.
- **Approve was permanently disabled for every community-refresh registry
  draft** — a package-shape gate applied to a kind whose package can never have
  that shape.
- **A session's file tabs snapped back to the first file every poll tick**, so
  no file but the first could be read on the review that gates an irreversible
  commit.
- `/projects/<unknown-id>` fired three per-project reads and 404'd all three
  before rendering the honest NotFound.
- A frozen cycle whose `pr-description.md` sits at the cycle-log root
  advertised a PR tab that 404'd — the run model and the route that serves what
  it declares had disagreed.
- `check-kb-ingest-affordance` reported false violations on any tree with a git
  worktree under `.claude/`.
- `ui:journey` leaked every standalone run its kickoff arc dispatched, and
  never swept its three history-ledger fixtures at all.

- **Request-path containment hardening (SEC).** The projects-root-fold ratchet
  rule now detects aliased/renamed/receiver-qualified callees, roots discovered
  by binding, template literals and wrapped calls, and its allowlist is keyed by
  the **audited expression** rather than a file line — a same-count substitution
  is now a finding, and unrelated edits no longer desync the pins. Shared path
  guards reject non-string request segments structurally (400, never a 500),
  and `POST /api/demo-builder/start` derives its repo path from the guard's own
  output before any read.
- **Flow status honesty.** Library FlowCards derive their status through the
  same `flowLineage`-aware derivation the flow monitor and Home use, ending the
  three-surface disagreement; no stored status field anywhere.
- **ADR-043 corrected on three counts** (2026-08-14 amendment): architect is
  never migrated onto the interactive primitive and `AGENT_RUNNERS` is not
  deleted; §4's mirror is deleted rather than kept; and the ADR's implied net
  orchestrator-surface decrease is measured, reported as a **+110-line
  increase**, and declared not collectable — so no future initiative is planned
  against it.

## [0.6.0] - 2026-07-17

Production-repo cleanup campaign sessions **S5–S6** (zero platform-function
change — the suite stayed at 1987/1987 throughout). Bump rationale: new
user-visible capabilities (Added) → minor.

### Added

- **Clips-first UI-journey demo** — `scripts/e2e-journey.mjs` rebuilt as a thin
  runner over 10 user-story journey modules (`scripts/journeys/`), one per
  capability-diagram box in a building-blocks throughline (skills → onboard →
  create → knowledge → agents → flows-author → flows-run → extensions). Every
  beat is simultaneously a demo scene and a named test case (auto-tagged into a
  tracked `demos/e2e/results.json`); the gallery is tabbed per journey with 21
  looping end-to-end clips (1600×1000, viewer-processing dwells) + key stills.
  Includes genuine in-UI flow authoring (palette drag → edge wiring → verdict
  gate → save → topological parity vs the production seed) and corpus-grounded
  seeds with provenance to real archived cycles.
- **`journey-sync` skill** (`.claude/skills/journey-sync/`) + a CLAUDE.md rule:
  forge-ui changes must sync the affected journey (beats/checks + narration/
  clips) in the same PR.
- **Community health + doc CI** — CODE_OF_CONDUCT (Contributor Covenant 2.1),
  SECURITY (GitHub private Security Advisories flow), issue/PR templates,
  `.github/workflows/ci.yml` running the existing gates (build, test, studio
  lint, brain lint) plus `npm run lint` (markdownlint-cli2 over `docs/**` +
  root) and two drift guards proven to fail on injected drift:
  the ADR-index check (completeness + next-free) and
  `scripts/check-docs-claims.mjs` (docs/README coverage vs `git ls-files`).

### Fixed

- **Harness isolation (real-money hazard)** — `ui:journey` now refuses to seed
  while a forge daemon is alive or stray queue manifests exist
  (its daemon guard), strips the grounding project's
  `releaseProcess` for the run so the bridge's verdict-approve cannot start a
  real release-finalizer, sandboxes the seeded review worktree as a no-remote
  git repo, and restores/sweeps all seeded state (including corpus archives an
  emulated cycle leaves behind). Follows the 2026-07-16 incident in which a
  real finalizer committed, pushed, and self-merged a PR (documented in
  `docs/known-gaps.md` item 10, with the remaining platform hardening).
- ADR-index drift (037 unlisted, stale next-free) and three unindexed docs —
  the exact drift classes the new guards now police.

### Changed

- CLAUDE.md's forge-ui DOM-as-metrics convention rewritten against the live
  tree (every attribute grep-verified); demo output re-homed under `demos/`;
  the full-session walkthrough video retired in favour of per-capability clips.

## [0.5.0] - 2026-07-12

Refinement campaign **Phases 3–5** — the post-betterado "remove guardrails over
adding new ones" tightening pass. Delivered as four waves, each review-gated and
real-cycle-validated (verify:cycle 7/7 on gitpulse for Waves 1 & 2).

### Wave 0 — SDK env-pin (G8)

- **`pinnedAgentEnv` + `pinnedSdkQuery` are the sole entry seam** to the agent
  SDK, with a structural import lock banning every bypass form — host proxy
  wrappers can no longer leak into phase agents (the cause of the early
  max-turns spiral). 29 stale worktrees swept.

### Wave 1 — Phase 3: design-phase consolidation

- **ADR 037 compiled WI contracts.** `wi-spec-compiler` deterministic core turns
  profile/Brain-3 constraints into mandatory-id constraint blocks injected at the
  PM seam; `creates:` is mandatory (with a `verification_artifact` escape),
  coupling violations reject→compile.
- **`ralph-spec-lint`** (prove-or-warn) shares `gateRequiredPaths` with the
  runtime — no spec/runtime drift possible.
- **`architect-completeness-critic`** one-shot acknowledge — blocked a real
  finalize with 3 valid findings on its first production run.
- **Plan-everything-before-kickoff** — flow_id-aware dependency gate; roadmap
  `ready`/`blockedBy` + batched develop start.

### Wave 2 — Phase 4: ralph conformance + parallel work items

- **Honest delivered/discarded events** at the dev-loop boundary.
- **Per-WI worktrees + single-flight merge-back fan-in**; Map outcomes with a
  completeness invariant.
- **Concurrent dispatcher** (`FORGE_DEV_WI_CONCURRENCY`, default 1 — concurrency
  proven live).
- **Bounded merge-conflict requeue** with conflict-context injection (iter-0
  sharp-gate append semantics).
- **Git identities** (`forge-ralph+<wi>` / `forge-unifier` / `forge-orchestrator`)
  via the SDK env seam.
- **Per-WI worktree self-heal** at cycle start; **scratch-safe merge-back**
  (pre-merge strip + untracked-overwrite remediation) — killed the 5×-recurring
  gitpulse scratch-leak class at the seam.

### Wave 3 — Phase 5: platform pillars + skills

- **`seedProjectBrain` at the Studio creation seam** — seeds
  `kb.yaml`/`profile.md`/themes per ADR 035, idempotent and lint-clean.
- **`project-scoped-review`** library skill — end-state audit method, evidence
  per claim.

### verify-cycle harness

- Multi-initiative spine (batch hand-off, serve/approve loop, per-init gates +
  aggregate ceiling); critic-acknowledge round-trip; watch teed/reaped/
  self-healing (orphan prevention from spawn); greenfield tier auto-syncs project
  main; abort-fast on repeated verdict 409s.

## [0.4.0] - 2026-06-24

### Knowledge base — guided lint resolution

- **New "RESOLVE LINT" panel on the Knowledge page.** Lint findings are now
  classified into three resolution tiers and the operator works through them:
  - **AUTO** — one click applies deterministic fixers (insert/dedupe a category-
    index link line, clamp/stamp frontmatter dates, git-mv mis-routed themes).
    This wires the long-dead `brain lint --fix` stub for the first time.
  - **AGENT** — one click dispatches a surgical `brain-fix` haiku Read+Edit turn
    per finding, each verified by re-linting the file.
  - **USER** — walks each decision one at a time; the operator's answer drives an
    agent turn that applies it, then re-lints to confirm.
- **Per-project brains are visible in Studio's KB graph** (gitpulse, mdtoc,
  betterado, trafficGame) — the resolver/scanner now recurse into
  `brain/projects/<id>/`.
- **KB node articles render markdown** (markdown-it + DOMPurify), `[[wikilinks]]`
  preserved as jumps; the brain **Lint button** reports findings instead of always
  "failed".

### Reflection

- **Operator feedback auto-re-runs the reflector** so a late note is distilled
  into the brain — reliably (fixed the manifest-id resolution that silently
  no-op'd every rerun), and bounded (recent-feedback-only boot reconcile, skipped
  in no-spawn runs) so it never floods.

### Demo + contract

- **Demos capture REAL before/after CLI output** even when a fresh build is
  imperfect (the capture no longer skips on a non-green build).
- **`forge preflight` gains a `DEMO-SKILL` clause** flagging a project that
  declares a demoProcess but lacks the generated `.forge/skills/demo-design/`
  machinery; onboarding + the generator pin that fixed path.

### Cleanup

- Removed the never-wired central `project-artifacts/` demo-history + contract
  scheme (dead code; ADR 035 amended), guarded against return.

## [0.3.0] - 2026-06-22

### Knowledge graph — real force-directed layout (d3)

- **The KB graph now uses `d3-force` + `d3-zoom`/`d3-drag`** instead of a
  hand-rolled spring integrator and custom pan/zoom. This fixes three things:
  - **Pan/zoom no longer freezes.** The old wheel handler closed over a stale
    `vp` snapshot while `vpRef` was reassigned underneath it, so once the settle
    loop stopped re-rendering, panning/zooming drifted (the buttons, which read
    the ref directly, kept working — the exact reported symptom). d3-zoom owns
    the viewport transform imperatively, no stale closures.
  - **Layout is deterministic.** The seed positions are derived from each node's
    layer + order (no `Math.random`), so a graph lays out identically every load.
  - **Dragging a node pulls its neighbours.** A drag fixes the node and reheats
    the simulation, so linked nodes stretch toward it and re-settle (drop to pin;
    double-click to release). New `d3-force`/`d3-zoom`/`d3-selection`/`d3-drag`
    dependencies.

### Demo + artifact polish (post-S9 refinements)

- **Demos show REAL captured CLI output, not prose.** `forge demo capture` now runs
  a checkpoint's `command` argv in both the before (main) and after (branch HEAD)
  worktrees and back-fills the actual terminal stdout/stderr, rendered side-by-side
  in the demo — replacing hand-written "before/after" notes for CLI tools.
- **PR artifact "Why/What/How" renders as markdown.** The PR-description body on the
  artifact page is now rendered (markdown-it + DOMPurify) instead of shown as literal
  `##`/`**` text. A bare `## Why` section heading is no longer mis-parsed as the PR title.
- **Demo evidence de-duplicated from the PR view.** The `DemoComparison` block was
  removed from the `type=pr` artifact view — the same evidence already lives on the
  `type=demo` and verdict-gate views, so the PR page now carries only the PR itself.
- **"Back to monitor" no longer 404s on retired flows.** The artifact page's
  breadcrumb + back link now validate the run's `flow_id` against the live flow set
  (`/api/studio/flows`); an old cycle on a retired flow (`release-refine`,
  `forge-cycle-with-review`) degrades to the dashboard cascade `/` instead of
  linking to a now-deleted `/flows/<id>`.
- **The PLAN artifact actually renders.** Only the rendered `PLAN.html` is
  snapshotted into a cycle's `artifacts/` (no `plan.json` / `PLAN.md`), so the
  `type=plan` view always fell through to "Artifact not yet produced". It now
  falls back to showing `PLAN.html` in a locked-down (`sandbox=""`) iframe, and
  the plan chip/badge is relabeled `PLAN.html` to match the real artifact.
- **The flow-monitor run rail no longer grows the page forever.** The monitor
  shell is now a fixed-height (`100vh`) app shell, so the left run rail scrolls
  internally instead of stacking initiatives off the bottom of the page. Each
  status group (NEEDS YOU / ACTIVE / FAILED / QUEUED / COMPLETE) is now a
  collapsible section with a chevron + run-count badge — minimise the COMPLETE
  pile to keep the rail navigable. New `data-run-group` / `data-group-collapsed`
  / `data-group-count` hooks + a `data-action="toggle-run-group"` control.
- **Merged cycles no longer strand as "active".** A cycle that merged (reached
  `_queue/done/`) but whose reflector started and never emitted `end` (crashed /
  interrupted) was reported `active` forever by the run-model reconciliation.
  The hold on `complete` is now bounded by staleness (`WEDGE_THRESHOLD_MS`): a
  cycle quiet past the wedge threshold trusts its `done/` placement and reports
  `complete`, while a genuinely-live cycle mid-reflection still shows `active`.
- **Per-project Roadmap is now a serpentine timeline over time.** The project
  Roadmap tab replaces the dependency-level card grid with a winding S-curve
  arrow (`SerpentineTimeline`): initiatives ordered chronologically (oldest →
  arrowhead "NOW"), each a status-coloured node branching off the spine, with
  dotted arcs for inter-initiative dependencies. Clicking a dot pops that
  initiative's detail card (work items + start-development) up off the dot — a
  connector-stubbed popover anchored to its point on the timeline — instead of
  a separate card grid; Escape / × / re-click dismisses it. New
  `data-roadmap-timeline` / `data-roadmap-node` / `data-roadmap-popover` hooks.

## [0.2.0] - 2026-06-21

S9 — **the 3-stage spine is the REAL runtime + the CLI is retired as the operator
surface**. (Reconciles the stray 0.1.1 self-release back into a clean lockstep bump.)

### Added

- **Spine as the runtime.** The `forge-architect → [plan gate] → forge-develop →
  [verdict gate] → merge → forge-reflect` spine now runs end-to-end on real cycles
  (proven on the gitpulse verify ground). `scripts/verify-cycle.mjs` (historical: since deleted) drives the spine
  via the bridge API as three gated runs threading one cycle_id (DEC-2), and now WAITS
  for `reflector.end` so reflect-writes-central-brain is asserted.
- **Per-flow spine observability (Model B).** Each flow's monitor renders its OWN slice;
  a threaded run surfaces under all three flows via a derived `flowLineage` (keyed off
  globally-unique nodes). WI fan-out on the develop `dev` node is now run-driven.
- **DEC-6 recovery surface.** Bridge routes `GET /api/recovery/:id`,
  `POST /api/recovery/:id/{abandon,requeue}`, `POST /api/initiatives` + a `/recovery`
  UI screen replace the retired `forge review --inspect/--abandon` + `forge requeue`.

### Changed / Fixed

- The architect→develop hand-off reuses the preserved worktree (work-items survive);
  a closure-less `ready-for-review` cycle is moved out of in-flight by the scheduler.

### Removed

- The `release-refine` + `forge-cycle-with-review` legacy flows; the flow-less
  `web-scraper` + `security-auditor` agents.
- The operator CLI surface (cycle / enqueue / metrics / review / report / log / requeue) —
  `forge studio` is the sole operator surface. `serve` / `architect` / `brain` / `demo` /
  `preflight` stay dispatchable but hidden (internal spawn targets + agent/dev tools).

## [0.1.1] - 2026-06-21

## [0.1.0] - 2026-06-21

Forge Studio adopts **0.x pre-release versioning**: minor/patch bumps land as work
ships; **v1.0.0 is reserved for the first releasable cut** (operator-gated). This
0.1.0 line consolidates the Studio-era pre-release work — S8 (the Forge Reflect
flow + retirement of the forge-cycle monolith), M7/M8 (Studio consolidation +
extension seams), and the productionisation pass.

### S8 — Forge Reflect flow + monolith retirement

- **Forge Reflect** — the third seed flow (`studio/flows/forge-reflect`): a deep
  retrospective (repeated actions, roadblocks, operator notes) that writes the
  central forge-owned project brain post-merge (via `finalize-merged`).
- **forge-cycle monolith retired** (DEC-3). The 3-flow set
  (forge-architect → forge-develop → forge-reflect) replaces it; there is no
  default flow and no fallback — every manifest names its flow.

### Productionisation pass

This covers the **productionisation pass**: a release final-loop, disk-based
project auto-discovery, a creds-free reference project, and a hard cull of removed
seams (Zep, graphify) and stale framing (forge-v2).

#### Added

- **Release final-loop.** An in-cycle drafted changelog → operator **Approve** →
  `release-finalize` (commits the changelog + docs) → forge merges the PR → CI
  tags + publishes the release. Codified as contract clause **C10**, with the
  `release-finalizer`, `doc-updater`, and `changelog-semver` skills.
- **Disk-based project auto-discovery + first-run onramp.** Managed projects are
  discovered from disk — any directory under `projects/` (or `$FORGE_PROJECTS_DIR`)
  carrying a `.forge/project.json` is a managed project. No central registry file.
- **`projects/mdtoc`** — a neutral, creds-free reference project (the default
  `verify:cycle` ground; betterado remains the live tier).
- **Getting-started guide + onboarding scaffolding** —
  [`apps/docs/src/content/docs/guides/getting-started.md`](apps/docs/src/content/docs/guides/getting-started.md),
  [`studio/starters/project.json.example`](studio/starters/project.json.example),
  and the per-project `secrets.env` convention.
- **Runtime-adapter `runtime.sdk` threading** — the resolved SDK id flows through
  to `getAdapter(sdkId)`, with Gemini/Aider conformance.

#### Removed

- **Zep KB backend** — `orchestrator/kb-backends/` and `@getzep/zep-cloud`. The KB
  seam is now filesystem-only (`FilesystemKbBackend`).
- **graphify** — tooling, config, and generated artifacts.
- **`studio/projects.yaml`** project registry — replaced by disk auto-discovery.
- **ADRs 005, 014, 016, 023** — superseded/consolidated (023 → ADR 031).
- **forge-v2 / v1-vs-v2 framing** — the product is "Forge Studio".
- **Dead dependencies** — `blessed-contrib`, `globby`, `@getzep/zep-cloud`, `dagre`.

#### Changed

- **KB simplified to filesystem-only.** The `KbBackend` seam stays; the second
  (Zep) implementation is gone.
- **ADRs consolidated to current state.**
- **Docs split into public (operators) vs internal (contributors).**

### Studio era (M7 consolidation + M8 seams)

This covers the **M7 consolidation** (Forge Studio became the one product)
and the **M8 seams** (modularity-as-subsumption: every extension point now has a
real data-table dispatch and a second, gated implementation behind it).

### Added

#### M8 — extension seams (modularity-as-subsumption)

- **Node-executor registry for the flow engine** (ADR-028).
  Flow nodes are dispatched through a data-table + node-executor registry. The old
  hard-coded `classifyNode` switch is gone; adding a node type is a registry entry,
  not a code branch.
- **Runtime adapter registry** (ADR-029).
  The dev-loop builds agents via `getAdapter(sdkId).createAgent` through the
  `RuntimeAdapter` registry instead of calling `createClaudeAgent` directly, so the
  underlying coding agent is swappable.
- **`KbBackend` seam** (ADR-027).
  The brain's store sits behind a `KbBackend` interface dispatched from `kb.yaml`
  (`orchestrator/kb-backend.ts`). Filesystem-only today (`FilesystemKbBackend`); the
  seam is present for a future second backend.
- **Unifier as a first-class flow node.** `runUnifierPhase`
  (`orchestrator/phases/developer-loop.ts`) is now an independently-dispatchable
  flow node rather than logic buried inside the cycle runner.
- **Second implementation behind the runtime-adapter seam (subsumption proof)**
  (ADR-032). The runtime seam resolves
  real drop-in alternatives, registered but **dependency- and credential-gated**
  (`available: false` until provisioned):
  - **Gemini** `RuntimeAdapter` — `loops/_adapters/gemini` (needs `@google/genai` + `GEMINI_API_KEY`).
  - **Aider** dev-loop `RuntimeAdapter` — `loops/_adapters/aider` (needs the Aider CLI + a model key).
  - Adapters are wired in the adapter registry and surfaced in `studio/catalog.yaml`.

#### M7 — Studio consolidation (Forge Studio is the one product)

- **Forge Studio is the single product surface** (ADR-031).
- **`forge studio` launches the operator UI** — a deterministic launcher; harnesses
  no longer scrape stdout to find the UI.
- **Native architect in Studio** — the architect interview and the PLAN gate were
  rebuilt natively inside Studio.
- **Unified `/artifact` viewer** — the `/review` and `/reflect` human moments now
  render on the single `/artifact` viewer (ADR-020).
- **Cycle-monitor regression guards** on the Studio flow monitor.

### Changed

- **Orchestrator internals refactored for the seams.** `cycle.ts` helpers were
  extracted to `cycle-helpers.ts` to break the flow-runner → cycle inside-out
  dependency, and node dispatch moved from a switch to the executor registry.
- **CLI collapsed to a runtime spine.** The CLI is now the runtime spine plus the
  Studio launcher; the bridge is the operator API.

### Removed

- **The pre-Studio `/dashboard`** and its exclusive component cluster were deleted
  (Studio fully replaces it).
- **The deprecated `forge watch` alias** was retired in M8-E. Use `forge studio`.
  (The shared launcher implementation in `apps/forge/forge-watch.ts` remains; only the CLI
  alias was removed.)

### Licensing

- Forge is distributed under **AGPL-3.0-or-later**. See
  [ARCHITECTURE.md](ARCHITECTURE.md) for what
  that means for self-hosting operators and contributors, plus a dependency license
  audit.

[1.0.0]: https://github.com/parsoFish/forge-studio/commits/main
[0.1.1]: https://github.com/parsoFish/forge-studio/compare/v0.1.0...v0.1.1
[0.1.0]: https://github.com/parsoFish/forge-studio/releases/tag/v0.1.0
