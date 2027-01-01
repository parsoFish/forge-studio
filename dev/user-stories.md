# Forge Studio — user stories

> The complete list of operator journeys Forge Studio purports to support, tiered against the 1.0 gate. This file is the product's story catalogue: `docs/roadmaps/1.0.md` §3 takes its gate list from here, the story harness (`tests/stories/`) implements the G-tier rows, and the M4 cull ledgers take their cull candidates from §8. When a story changes, change it here first.
>
> Derived 2026-08-28 from two independent drafts (product surface: MVUS, operator journey, 21 journeys, 33 routes, bridge route groups · intent/market: roadmaps R3/R4/R6, the software-factory vocabulary) merged and re-verified against main `03bf47db`.

**Actor.** One technical operator running a portfolio of side projects, who never leaves Studio. Vocabulary: **Factory** (one assembled, running pipeline; the OOTB develop flow is one) · **Flow** (ordered stations) · **Station** (where an agent or gate acts) · **Gate** (human or automated approval) · **Agent** · **Skill** · **Brain** (in-product) / Knowledge (outward).

**Tier key.** **G** = 1.0 gate (a story with beats, a script, a clip and a usage-doc fragment) · **1** = must work at 1.0, proven by a named story beat or a package contract test · **2** = must work at 1.0 as its own story (promoted to S10) · **3** = post-1.0 · **⚑** = a surface no operator asked for — cull candidate.

**Groups.** BUILD a factory (B) · RUN a factory (R) · TUNE the factory (T) · OPERATE the platform (O). Row count: 9 G + 10 B + 13 R + 5 T + 7 O = **44**, plus S0 (harness smoke) and S10 (promoted from R-01).

## 1. Corrections recorded while merging the drafts

1. Draft B RF-12 "no session cancel" is **stale** — `scripts/journeys/sessions-index.mjs` W7-A2 drives `[data-action="cancel-session"]` on Home cards and `/sessions` rows with a two-step confirm; crashed sessions read as crashed.
2. Draft A S30 "no page/journey for operator-authored triggers" stands in a narrower form — the one trigger kind is `merged`, declared in `flow.yaml`; the flow builder shows a flow's declared triggers and removes them, and authors none.
3. Draft A S26 "no journey exercises the preflight fix action" is **wrong** — `skills.mjs:607` performs "The REAL click: fix-agent dispatch → demo-builder session → navigation" (SK-4).
4. Draft A S24 "override evidence thin" is **unfounded** — `hooks.mjs:413-503` (HK-3) drives blocked → approve refused → override disabled until a reason → override recorded.
5. Draft A S32 "no successor" is **half right** — `packages/stations/phases/release-finalize.ts` exists (opt-in via `releaseProcess`, runs after verdict approval, log-and-continue). What has no author is the in-cycle DRAFT changelog it promotes (the single combined review/assembly phase wrote it). Spec §5 v2 names no changelog at all.
6. Draft A S3 "does not exist" was true when drafted; `forge project reset` is that capability.
7. Scheduler control: there is no operator-facing scheduler control surface for a journey to drive — `forge serve` claims every eligible pending manifest the moment `forge studio` has it live, so no start/pause/resume beat exists or is needed. The one scheduler key in `forge.config.json` is `scheduler.maxConcurrentInitiatives`.
8. `/recovery` page: confirmed absent (`forge-ui/app/recovery` missing); only `roadmap.mjs` `roadmap-recovery` beat, where the dry-bridge refuses real requeue/abandon. `docs/operator-journey.md` still claims the page → M0 Lane C.
9. Plan-internal drift: spec §4 says "Journeys 21 → 6–8" and §7.4 "≤ 8 journeys"; the later 1.0.md §3 addendum says the harness is **replaced, not collapsed** by nine stories (M1 builds, M6 deletes). 1.0.md governs; §7.4 should read "nine stories + smoke".

## 2. Tier G — the 1.0 gate stories (S1–S9, plus S10 below)

| id | tier | title | actor trigger | beats | outcome | surfaces | packages | evidence today | absorbs (from drafts) |
|---|---|---|---|---|---|---|---|---|---|
| S1 | G | Onboard an existing project | "a repo forge doesn't manage yet" · ground **gitweave** | name + north star → `.forge/project.json` scaffolds → onboarding agent drives contract → preflight fix (auto/agent) → preflight MET → first architect plan approved at the plan gate | contract-ready project in the roster, plan approved | `/projects` (CTA), `/sessions/onboarding/*`, `/projects/[id]`, `/artifact?type=plan&mode=gate` | projects, sessions, knowledge | `stand-up-onboard.mjs` + `flows-onboard.mjs` (agent turns emulated, NO_SPAWN); R4-02 implemented; gitweave cloned, never onboarded → red on real ground until M5 | RF-1, A-S26/R-13 preflight fix, plan-gate approve (RF-4), secrets names (OP-3) |
| S2 | G | Create a new project from scratch | "brand-new project, no repo" | pick starter/blank → name / north star / gate cmd → instructions + project-brain sessions → project created (**name collision refuses**, never deletes) → first flow run reaches the plan gate | new contract-ready project, run parked at plan gate | `/projects/new`, `/sessions/instructions/new`, `/sessions/project-brain/new` | projects, sessions, flows | `stand-up-create.mjs` (real writes; agent turns emulated); R4-03 implemented; wave-7 finding S1: collision silently deletes existing project + brain, HTTP 200 → add as a refusing beat + projects regression test | RF-2, BF-7 starters, OP-9 collision guard, instructions authoring (R3-05) |
| S3 | G | Reset a project contract to the latest forge shape | "betterado drifted from the contract template" · ground **betterado** | `forge project reset <id>` / Studio "Rebuild contract" → regenerate `project.json` sections + project skills + `testProcess/demoProcess/releaseProcess` from `studio/starters/project.json.example` → preserve north star / instructions / secret names → drift report → preflight MET | current contract, no lost intent, readable drift report | `/projects/[id]` (new control); CLI | projects, sessions | did not exist when drafted; lands M4 projects lane, proven M5 | TF-3, TF-4 process-clause edit, OP-3 secrets preserved |
| S4 | G | Create a new flow | "a custom pipeline, not the OOTB one" · ground gitpulse | builder → drag agents/gates → wire artifact edges → bind KB (Advanced) → declare accepted manifest classes (spec §5.8) → save → `forge studio lint` clean → one Run on gitpulse → Monitor shows the run → verdict | lint-clean, parity-checked flow that ran once for real to a verdict | `/flows/new`, `/flows/[id]`, `/flows/[id]/run/[runId]`, `/monitor` | flows, factory, apps/studio | `flows-author.mjs` real DnD + lint + topological parity vs seed; **no operator-authored flow has ever run to a verdict on a ground** → red at "run" | BF-3, BF-8 bind KB, RF-3 one Run button, RF-5 monitor |
| S5 | G | Create a new agent | "a worker with a specific skill/tool composition" | compose skills / tools / MCPs / hooks from starters → tool fence → model / effort + budget → run standalone → watch live (poll, cancel) → history + cost honest on the agent page | runnable agent with an honest run ledger | `/agents/new`, `/agents/[id]`, `/agents/[id]/run/[runId]` | agents, library, sessions | `agents.mjs` (real composition; `agents-scratch-build` drives the model picker; dispatch spawn-suppressed); R2-01/R2-02/R3-01 implemented | BF-1, RF-11 standalone run, A-S21 live watch, A-S28 picker, cost on agent page |
| S6 | G | Create a new KB | "accumulate knowledge for this project/flow" | bind scope (project or flow band) → seed → a planner run reads it (brain-index event visible) → drain shows a rendered diff → approve | bound, seeded KB a planner demonstrably reads, with a reviewed drain | `/knowledge/new`, `/knowledge` | knowledge, sessions | `knowledge.mjs` genuinely real (in-process `runProjectBrainTurn`/`runBrainLint`); R1-06 PR #107 + #164 | TF-1, TF-2/A-S27 drain, TF-5 read-proof |
| S7 | G | Create library components | "a reusable skill / hook / template / instructions set" | authoring session → describe → scan → (blocked → override with recorded reason) → approve → bind to an agent from the builder's hook zone → the hook fires | approved, bound, functioning component | `/skills/new\|[id]`, `/hooks/new\|[id]`, `/templates/new\|[id]`, `/sessions/authoring/*` | library, sessions, agents | `skills.mjs`/`hooks.mjs`/`templates.mjs` real file writes; HK-3 override fully driven; R4-21 authoring agent live-proven | BF-2, A-S24 hook approve/override, instructions creator |
| S8 | G | Install library components from community | "someone built it — I want it in my palette" | browse registry (fresh facts) → install by id **and** by URL → (MCP/connection: preview + confirm before `npm install`, M4 library lane) → scan → approve → appears as a composer chip | installed, approved, immediately usable | `/community`, `/community/[kind]/[id]`, `/community/new`, `/connections`, `/connections/[id]` | library | `community.mjs` install-by-id on vendored fixtures; by-URL + real `npm install` unproven (D7 forbids network in harness); `connections.mjs` real catalog + probe; registry refresh PR #163 | BF-4, A-S23 connections, A-S25 registry refresh |
| S9 | G | Do all of S1–S8 through the assistant | "just tell forge what I want" | ask the sessions spine → SDK / model / effort set per session → the S1–S8 outcome lands → cost recorded and shown → resume or cancel any session from Home / `/sessions` | any of S1–S8 via one conversation, cost visible | `/sessions`, `/sessions/[kind]/new`, `/sessions/[kind]/[sessionId]` | sessions (+ all) | no e2e journey; R4-22 spine live-proven; F4 runner migration declined by operator → R4-23; `sessions-index.mjs` proves resume + cancel | OP-7, A-S12/RF-12 resume+cancel, per-session picker, session cost |

---

## 3. B — Build a factory

| id | tier | title | actor trigger | beats | outcome | surfaces | packages | evidence today | in S1–S9 |
|---|---|---|---|---|---|---|---|---|---|
| B-01 | 1 | Start from a curated starter | "a clean base, not forge's production weight" | pick starter (`plan/dev/review` agent, `basic` flow, `project.json.example`) → instantiate → edit | live object with no production phase coupling | `/agents/new`, `/flows/new`, `/projects/new` | library, projects | D-14 `studio/starters/`; `agents.mjs` `agents-starters` beat | S2 (project starter), S4 (basic flow), S5 (agent starters) |
| B-02 | 1 | Bind a KB scope into an agent or flow | "read this KB at plan time" | open agent/flow → bind band scope → save → read-policy guard checks who may read it | KB read is guard-enforced, not advisory | `/flows/new` (Advanced), `/agents/[id]`, `/knowledge/new` | knowledge, agents, flows | R1-06 binding contract + guard; `flows-author.mjs` "bind a KB" beat | S4 + S6 |
| B-03 | 1 | Choose model / effort per agent or session | "run this on the cheap tier" | kickoff or agent page → picker over the agent's declared model tiers → run lands on the chosen tier, cost recorded | run executes on the chosen tier | `/agents/[id]`, `/sessions/[kind]/new` (`KickoffModelTierPicker`) | agents, sessions, kernel | picker driven in `agents-scratch-build`; every agent runs on the Claude Agent SDK (D-01), so there is no SDK to choose | S5 + S9 |
| B-04 | 1 | Browse, probe, install a connection (tool/MCP) | "wire this MCP into an agent" | `/connections` → open → probe → install (preview + confirm) → compose into an agent | probed, installed connection in the palette | `/connections`, `/connections/[id]` | library, agents | `connections.mjs` real probe (`git --version`); install unproven (D7); M4 library lane adds preview+confirm | S8 (install) + S5 (compose) |
| B-05 | 1 | Approve or override a security-scanned hook | "this hook needs a human okay" | scan → blocked verdict → approve structurally refused → override disabled until reason → override recorded as a distinct act → hook fires | hook runs only with a recorded decision | `/hooks/[id]` (ApprovalRecordPanel) | library | `hooks.mjs` HK-3 complete | S7 |
| B-06 | 1 | Author the class → gate-profile table | operator sets factory policy once (H7) | edit the data table (class → iter-0 / required-paths / `testProcess.*` at merge boundary / review lenses / capture / reflect / single-WI) → lint → next initiative of that class inherits it | editable policy, zero code change | data file in `packages/factory` — **no Studio editor asked for** | factory | does not exist: hardcoded in PM `SKILL.md` + `gate-recipes.ts`; M5 Lane A | none; proven by **G2** (docs class merge) + factory `contract.test.ts` ⚑ do not build a UI editor |
| B-07 | 3 | Promote a `_local/` object into forge core | "ship my local skill in the tracked tree" | promotion UI → branch → PR → merge, provenance intact | shadow → tracked | none | library, kernel | R3-08/R3-09 planned; wave-8 design-only | none |
| B-08 | 3 | Fork / duplicate an existing flow or agent | "like X, but…" | open X → duplicate → new slug → edit independently | independent copy | none | library, flows | no affordance; nobody asked | none |
| B-09 | 3 | Deprecate / retire a library component safely | "old skill must go without breaking bindings" | mark deprecated → see `carried-by` references → confirm | gone from palette; bindings warn | none | library | none; `carried-by` count on `/hooks` is the only adjacent read | none |
| B-10 | 1 (=G3) | Assemble a second factory from data only; platform survives deleting the example | "prove factory ≠ the OOTB pipeline" | `registerFactory` (e.g. `forge-docs`) with zero platform edits → run to merge on gitpulse → delete `packages/factory` in a scratch worktree → `forge studio` boots (CI test) | construction-platform claim proven | none (data + CI) | factory, kernel, flows | `packages/factory` does not exist; M5 CI test; M7 exit | not a story — **G3** gate + CI deletable-factory test |

---

## 4. R — Run a factory

| id | tier | title | actor trigger | beats | outcome | surfaces | packages | evidence today | in S1–S9 |
|---|---|---|---|---|---|---|---|---|---|
| R-01 | **2 → S10** | Run the example factory to a merged PR from Studio | "build this feature; I'll gate the risky parts" · ground gitpulse | drop idea (`/architect/new`) → architect interview → plan gate (class confirmed) → one Run → build (Ralph fan-out) → integrate band → review → verdict gate → **merge** → reflect (one-shot) → theme visible → cost = event log | a merged PR on a real ground, driven and gated entirely from Studio | `/architect/new`, `/sessions/architect/[sid]`, `/artifact?type=plan&mode=gate`, `/flows/forge-develop`, `/flows/[id]/run/[runId]`, `/artifact?type=verdict&mode=gate`, `/monitor` | factory, flows, sessions, agents, projects, apps/studio | `flows-run.mjs` (29 beats, phases emulated); real proof is S10, a funded run; M6 Lane C already requires "G1 merges driven from Studio" | promoted → **S10** (§7) |
| R-02 | 1 | Approve or send back a human gate (plan / verdict), incl. an AC-anchored review comment that becomes a fix-WI | reviewer reaches a gate | read artifact → approve (= continue; at verdict, = merge) **or** reject with typed feedback / anchored comment → fix-WIs land on the same branch → re-review → MET | no restart; approve is the merge | `/artifact?type=plan\|verdict&mode=gate` | flows, factory | D-07, D-20 (R4-08-F2), D-20; `flows-run` verdict-gate beats; `/api/review-comments/*` | S1/S2 (plan gate) + S10 (verdict gate, send-back beat) |
| R-03 | 1 | Monitor live runs of every kind; see what's stuck | "is anything running / stuck?" (operator ON-8) | Home → Monitor → flow runs + standalone runs + sessions in one ledger → open a run → live log / cost poll → Home and Monitor agree | one honest cross-kind ledger | `/monitor`, `/flows/[id]/run/[runId]`, `/agents/[id]/run/[runId]` | flows, agents, sessions, apps/studio | `monitor.mjs` real; R6-01 F1/F4/F5 done; F2 liveness strip + F3 activity verdict planned — build only if a story beat needs them | S4 ("monitor shows the run"), S5 (live watch), S10 |
| R-04 | 1 | Triage the portfolio: Home + Projects pillar | "what needs me now; which project is broken?" | land on `/` → constellation + attention strip + activity → `/projects`: contract-broken vs half-onboarded vs ready, search/filter/needs-you → open one | one screen answers "what's blocked on me" | `/`, `/projects` | apps/studio (composed) | `home.mjs` + `projects.mjs` real (broken fixture grounded on gitpulse's real legacy config); R6-07 PR #124; R4-11 | M1 smoke story (Home → Projects) + the first beat of every story |
| R-05 | 1 | Resume or cancel an in-flight session | "which sessions wait on me; kill the crashed one" | Home strip → `/sessions` → crashed reads crashed with the runner's error → cancel (two-step) → resume the live one into its shell | back in the session that needs a decision; no bad-state sessions | `/sessions`, `/sessions/[kind]/[sessionId]` | sessions | `sessions-index.mjs` W7-A2 (cancel real) | S9 |
| R-06 | **2 → S10 beat** | Recover a stalled / crashed initiative without losing WI work | crash or park mid-cycle | find it (roadmap drawer / Monitor) → inspect preserved worktree → requeue / abandon / `resume_from` last completed phase → resolves cleanly | WI work preserved; honest terminal state; no orphan worktree | `/projects/[id]` roadmap drawer (no `/recovery` page) | flows | D-06 `resume_from` dogfooded; `/api/recovery/*` real; only the `roadmap-recovery` beat (dry-bridge refuses real git); doc drift on `/recovery` | none → fold into S10 as "act 2: forced stop → resume"; requeue/abandon covered by the flows regression tier (replayed crash trace from the campaign's recorded traces) |
| R-07 | 1 | Browse a project's roadmap and start a queued initiative | "what's next, and can I just start it" | Roadmap tab → ordered list (open work, then finished) → card drawer → Start development | queued initiative starts | `/projects/[id]` (Roadmap tab) | flows, projects | `roadmap.mjs` real (cycle history + WI snapshot); operator-driven (wave-6 B′, roadmap-scale ambition) | S10 kickoff beat (start from the roadmap card after S1's plan) |
| R-08 | 1 | Run an agent when a flow's PR merges (the `merged` trigger) | "fire itself, don't make me click" | flow declares `triggers: [{ on: merged, target }]` in `flow.yaml` → operator merges the PR → the finalize sweep confirms the merge and dispatches the target inline, inside the declared `projects:` scope | reflection runs without a click | `/flows/[id]` (Advanced: trigger chips) | flows | forge-develop declares `{ on: merged, target: reflector }`; reflect is dispatched by it | — |
| R-09 | 1 | See honest, non-double-counted cost against the ceiling | "what's this costing; am I near the limit" | open run / session / agent → live cost → ceiling gauge (warn 70 %) → per-WI / per-phase rollup → equals the event log | Studio figure == event-log figure; architect cost non-zero | `/architect/*`, `/flows/[id]/run/*`, `/agents/[id]`, `/sessions/*` | kernel (event-cost), flows, agents, sessions | `flows-run-cost-rollup` beat; **defects**: `CostTracker` triple-counts ($80.83 vs $30.19), architect logs `cost_usd: 0` — M0 Lane A red-first tests; R5-03 planned | S5 (agent), S9 (session), S10 (run); kernel event-cost contract test; spec §7.3 |
| R-11 | 3 ⚑ | Regenerate a project's demo via the demo-builder session | "the demo capture needs a touch-up" | launch demo-builder → steer → capture/verify/present composed → approve → locked as a skill | reproducible demo skill | `/sessions/demo/[sid]` | sessions, factory | `demo-builder.mjs` real shell (agent turn emulated); also the fix-agent target for the demo clause (SK-4) | none; survives only if S1/S3's `demoProcess` fix beat needs it after the demo-agent LLM node is cut → sessions-lane cull ledger |
| R-12 | 1 | Fix a failing contract-readiness check (auto / agent) | "preflight is red, fix it" | checklist → auto-fix or agent-fix → preflight re-runs → green | contract-ready without hand-editing JSON | `/projects/[id]` preflight panel | projects, sessions | `skills.mjs` SK-4 real fix-agent click; `stand-up-onboard` reads failures; `fix-agent` / `fix-auto` routes | S1 (drive contract-green) + S3 (preflight re-run) ⚑ two endpoints → one `fix` with a mode |
| R-13 | 3 | Approve and publish a release (changelog / version / tag) | "ship it with notes" | review DRAFT changelog → approve → release-finalizer bumps semver + pre-merge steps → merge → CI tags | tagged release, human-confirmed notes | none | factory (or cut) | `release-finalize.ts` exists (opt-in `releaseProcess`, log-and-continue); DRAFT changelog author was the single combined review/assembly phase (retired 2026-07-17); spec §5 v2 names no changelog | none; **M5 / D-34 decision**: derive the draft in `integrate` from the AC table, or retire `releaseProcess` (S3 still regenerates it) |

---

## 5. T — Tune the factory

| id | tier | title | actor trigger | beats | outcome | surfaces | packages | evidence today | in S1–S9 |
|---|---|---|---|---|---|---|---|---|---|
| T-01 | 1 | Maintain a KB: lint → drain → review the diff | "the KB has a backlog; show me what changed" | open KB → drain-to-green (lint → auto-fix → agent-fix per residual → re-lint) → rendered diff of each parked prose edit → approve or reject | lint-clean KB; never a silent write | `/knowledge` | knowledge | PR #164 drain-to-green; R4-19-F2 PR #132 (dup themes, dangling edges); `knowledge.mjs` maintain/cleanup beats real; `forge brain lint` 12 checks | S6 ("drain shows a rendered diff"); knowledge contract test ⚑ 5 sub-endpoints → one op |
| T-02 | 1 | See last cycle's reflect theme change this cycle's plan | "prove learning compounds" | run N reflects (one-shot, optional by class) → theme written → run N+1 plan cites it → Studio shows the read | closed loop visible on one screen | `/artifact?type=reflection`, `/knowledge`, plan gate | factory, knowledge, apps/studio | R4-09 reflect implemented; planner read mandated by policy; the visible trace is M5's own exit criterion (unmet); `/artifact?type=reflection&mode=gate` operator interview ⚑ (spec §5: reflect is one-shot) | S6 (brain-index event) + S10 (reflect beat, run twice) + M5 exit table |
| T-03 | 3 | Mark stale knowledge historical (never delete) | a one-shot note aged out | `status: historical` → stays queryable, deprioritised | noise down, history kept | none (script) | knowledge | M0 Lane C scripted sweep (172 files); a practice, not a feature | none |
| T-04 | 1 | Edit a project's process clauses (test / demo / release) | tooling changed | contract page → edit clause → save → preflight re-runs | declared processes match reality, checked mechanically | `/projects/[id]` | projects | R1 partial (R1-03 in-progress, R1-04 planned) | S3 (regenerate) + S1 (onboard); projects contract test (preflight C1–C10) |
| T-05 | 3 | Swap the KB backend | "point knowledge somewhere else" | pick a backend for a scope | KB on another engine | none | knowledge, kernel | one implementation; planner read bypasses the seam; **H8**: make the seam real + conformance test, or drop the plural | none — a seam, not a story (spec §10) |

---

## 6. O — Operate the platform

| id | tier | title | actor trigger | beats | outcome | surfaces | packages | evidence today | in S1–S9 |
|---|---|---|---|---|---|---|---|---|---|
| O-01 | 1 | Install forge on a fresh machine and reach a merged PR | new operator / fresh box | clone → `npm install` → `npm run build` → `forge studio` → follow the generated getting-started → first merged PR | working install, documented to a merge | CLI, `apps/docs/src/content/docs/guides/` | apps/forge, docs | source checkout works (D1); R8-01 packaging out of scope (spec §10) | M7 "nine stories on a clean checkout, one recorded run"; tutorial generated by S1/S2 (M1 harness triple output); spec §7.5 |
| O-02 | 1 | Manage per-project secrets (names-only model) | a project needs a PAT / token | write `projects/<id>/secrets.env` (gitignored) → forge resolves by NAME only → probe answers a live call | agents authenticate; values never in a prompt or log | none — file convention **by design** | projects, kernel | `packages/projects/contract-stages.ts` never opens `secrets.env`; sentinel test; M0-B proves the betterado PAT answers a REST GET; D2 | S3 (secret names preserved); projects contract test ⚑ Draft A S33 "secrets UI" — do not build |
| O-03 | 3 | Configure platform-wide settings | "change concurrency" | edit `forge.config.json` (`projectsDir`, `projects.remote`, `scheduler`, `postMergeCi`, `review`, `runs`) | consistent policy | file — no settings page | kernel | 6 keys today; caps config-owned (D-20) | none ⚑ do not build a settings page |
| O-04 | 1 | Attach a second Studio window; never take over a live cycle | second window / bridge looks dead | `GET /api/health` identity → healthy bridge REUSED → `--attach` read-only → `--force-takeover` only deliberately | no accidental SIGKILL of an in-flight cycle | CLI `forge studio` | apps/forge | CLAUDE.md protocol operational (F1); harness port-identity preflight | story harness v2 inherits port identity (§3.1); apps/forge health-route test |
| O-05 | 3 | Upgrade forge preserving `_local/` objects | new forge version | pull → operator objects survive | no clobbering | none | apps/forge, kernel | R8-01 planned | none |
| O-06 | 3 | Back up / restore forge state | safety net beyond git | snapshot → restore | recoverable | none | kernel, projects | nothing; git is the durability layer | none |
| O-07 | 3 | Decommission a managed project deliberately | done with a side project | confirm → archive/remove project + brain + queue entries | clean removal, no surprise loss | none | projects | only adjacent behaviour is the wave-7 S1 defect (create-collision silently deletes an existing project + brain) | story tier 3; the collision **refusal** is a tier-1 S2 beat + projects regression test (incident-justified keep) |

**Row count: 9 G + 10 B + 13 R + 5 T + 7 O = 44.**

---

## 7. The 1.0 gate list (S0–S10)

S1–S9 unchanged, plus **one** promotion:

- **S10 — Run the example factory to a merged PR from Studio** (R-01). Ground gitpulse; costed (H2); green expected M5 (factory v2) and re-run M6 from Studio. It is G1 given a story script — M6 Lane C already requires "G1 merges driven from Studio", so it adds no spend, only the demo clip + tutorial the gate lacks. Beats: idea → interview → plan gate (class confirmed; R-02) → kickoff from the roadmap card (R-07) → build → integrate → review → verdict gate with one send-back comment (R-02) → merge → reflect one-shot → theme visible (T-02) → cost equals the event log (R-09). **Act 2** (optional, M6): forced stop mid-build → resume from the last phase (R-06). Run twice to satisfy M5's "theme from run N read in run N+1".
- The M1 smoke story (Home → Projects pillar, R-04) is S0 — harness proof, not a gate.
- No other tier-2 candidate survives folding: B-06 (class table) is proven by G2 + a factory contract test; O-01 (install) is the M7 clean-checkout run itself.

(1.0.md §3 and the spec §7 carry S10 and "ten stories + smoke" as of this revision.)

## 8. Cull candidates (seed for each lane's cull ledger)

| lane | candidate | why |
|---|---|---|
| factory | interactive reflect gate `/artifact?type=reflection&mode=gate` (T-02) | spec §5 makes reflect one-shot, optional by class |
| factory | `release-finalize` phase + `releaseProcess` clause (R-13) | draft author gone; decide derive-or-retire in M5 (D-34) |
| factory | demo-agent LLM node, `demo-fix`, `extractGwtBlocks`, class-blind standing ACs | already listed cut in spec §5 |
| sessions | demo-builder session kind `/sessions/demo/*` (R-11) | exists for the retired demo-agent; keep only if S1/S3's demoProcess fix beat needs it |
| flows | R6-01 F2 liveness strip / F3 activity verdict | unbuilt; build only if an S4/S10 beat needs them |
| flows | `/api/recovery/*` without a page + `docs/operator-journey.md` `/recovery` claim | keep routes, fix the doc (M0-C) |
| knowledge | `/active-job`, `/maintenance` (T-01) | one drain/maintain operation in `routes.ts` |
| knowledge | `KbBackend` plural (T-05) | H8 |
| projects | `preflight/fix-agent` + `fix-auto` (R-12) | one `fix` with a mode |
| projects | secrets UI, settings page (O-02, O-03) | never build — file conventions by design |
| harness | adversarial test-literal routes (`/api/agents/Bad_Slug`, `evilkb`, `dblslash-hook-detail`, `/api/a\|b\|thing/:id`…) | not surface; the tests are among the 29 presumed-keep ratchets — count as zero stories |
| harness | 19 journeys + `index.mjs` | replaced by S0–S10 (M6) — do not port beats that no story owns |

## 9. Stories the market expects that forge does not name (tiered)

| # | story | tier | nearest 1.0 primitive |
|---|---|---|---|
| 1 | Stage promotion for a flow/agent (dev → staged → live) | 3 | `_local/` + R3-09 promotion (B-07); `forge studio lint` on save |
| 2 | In-product versioned rollback of a flow/agent definition | 3 | flows/agents are git-tracked data files; `git revert` |
| 3 | Cost forecasting / alert before a run | 3 | kickoff ceiling + `--approve-spend` (H2) declares, does not forecast |
| 4 | Cross-factory dependency graph (flow A output → flow B input) | 3 | spec §5.8 architect→flow one-to-many; the `merged` trigger (R-08) |
| 5 | Component trust tiers beyond binary approve | 3 | scan → approve/override (B-05); registry freshness |
| 6 | Audit / compliance export | 3 | JSONL event log + PR history + approval ledgers (`hook-approvals.yaml`) |
| 7 | Cross-project cost dashboard over time | 3 | spec §7.3 cost-per-merged-initiative by class is a ledger figure, not a dashboard |
| 8 | Canary / staged rollout of an agent or model change | 3 | none; single-operator wedge makes it YAGNI |

Deliberate non-goals, not gaps: multi-operator/RBAC, non-SWE connectors, sandboxed community-hook execution (spec D3 — the only future isolation candidate).

## 10. Maintenance rule

- A new operator capability is not real until it has a row here with a tier, and a G-tier row is not real until `tests/stories/<id>.story.mjs` exists and runs.
- A surface with no row is a cull candidate by definition; add the row or remove the surface.
- Tier changes are recorded with the date and the evidence (a story beat, a contract test, an incident).
- Post-1.0 rows (tier 3) are not roadmap commitments; they are the register that keeps the platform honest about what a factory construction platform is expected to do.
