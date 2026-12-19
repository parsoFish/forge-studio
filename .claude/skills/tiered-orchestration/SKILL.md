---
name: tiered-orchestration
description: Use when driving a roadmap-scale body of work autonomously across many context windows — several initiatives or lanes, each with its own gates, running unattended between operator rulings — or when one agent's context cannot hold a whole campaign and its reported status keeps drifting from what git and gh say.
---

# Tiered Orchestration

One orchestrator (T1) runs a campaign through lanes it launches as real Claude sessions; each lane (T2) runs its own gates and fans out workers (T3). State lives in files, every question reaches the operator through T1's one session, and nothing is trusted that was not re-derived from git/gh. Every rule here was bought by an incident; the incidents are in [reference/measured-lessons.md](reference/measured-lessons.md) — read that when a rule looks excessive, not before starting.

## The three tiers

| Tier | Model | Owns | Never does |
|---|---|---|---|
| **T1 — campaign orchestrator** | light | sequencing, briefs, rulings, exit gates, lane launch and retirement, the campaign lines of the ledger (launches, rulings, exit tables) | implements · reads a pane to learn state · holds initiative detail |
| **T2 — one per lane/initiative** | strong | decompose → pin tests → spawn T3 → run every gate itself → PR → merge → ledger | trusts a worker's pass/fail · carries another lane's state · asks a human in its own window |
| **T3 — workers** | mid | tests, implementation, adversarial review — fresh context, spec-only briefs | reads the campaign · reports to anyone but its spawner |

T2 is per initiative: it retains 25–50k tokens, and a five-initiative batch degrades long before it dies. Lanes are real sessions because in-process subagents cannot nest — a T2-as-subagent loses its T3 fan-out and does everything in one context.

## File-durable state

- `<campaign>/ledger.md` — write-ahead: INTENT before every irreversible action, OUTCOME after. Status is re-derived from `gh pr view --json state,mergeCommit` and git before it is trusted, never attributed from a report.
- `<campaign>/briefs/<lane>.md` — goal, exact gate commands, exit table (each row names the lane, the producer and the grep proving it exists; an empty row = refuse to launch), park points, budget.
- `<campaign>/gate-manifests/<lane>.*` — the pinned test world (`immutable-gates`).
- beads (`bd`) — the dependency DAG; a park is a bead before the lane that parked it returns.
- `<campaign>/heartbeat/` — `ACTIVE` (T1-owned), `<lane>.log` real state, `<lane>.liveness` declared job logs, `<lane>.session` id, `STALL-<lane>` flags.

Successor test: a fresh T1 with no chat history resumes from these files alone. Campaign dirs are gitignored; a permanent artifact never cites a path inside one.

## Lanes: launch · route · watch · retire

`.claude/skills/tiered-orchestration/scripts/lanes.sh` (run with no args for help). One lane = one **named** Claude session `forge-<lane>` in a detached tmux session, cwd the main checkout, its own worktree `~/forge-<lane>`.

| | T1 does | what happens |
|---|---|---|
| **launch** | `lanes.sh render …` then `lanes.sh launch <campaign> <lane> <prompt> [--open] [--attended]` (an attended session is normally also `--open`) | names the session; appends [`lane-protocol.md`](lane-protocol.md) to its system prompt; blocks `AskUserQuestion` with [`lane-settings.json`](lane-settings.json) unless `--attended`; confirms by the session appearing in `claude agents --json`; adds it to `ACTIVE` |
| **route** | record the ruling in the ledger, then `SendMessage(to: "forge-<lane>", notify_when_idle: true)` | the lane sends `PARK` / `STOP` / `OUTCOME` messages to T1's session name and ends its turn; a T3 cannot ask at all, so its question bubbles the same way; the operator is asked only by T1, with `AskUserQuestion`, in T1's session |
| **watch** | one persistent `Monitor` on `lanes.sh events <campaign>`; cron `*/5 * * * * watch-heartbeats.sh <campaign>/heartbeat` | events: `STALL` · `LANE_GONE` · `LANE_EXITED` · `LANE_BLOCKED` (a dialog only a terminal can answer) · `LANE_IDLE` (turn finished, heartbeat > 10 min — the relay hole). `notify_when_idle: true` on every message adds a one-shot notice that arrives when T1 is next idle (measured: three notices delivered together at the turn boundary, ~30 min after the lanes went idle, because T1 had not stopped working) — it wakes a waiting T1 and never interrupts a busy one; the Monitor covers the busy case |
| **retire** | `lanes.sh kill <campaign> <lane>` after re-deriving its exit rows; `lanes.sh reap <campaign>` for stragglers | ends the tmux session, drops `ACTIVE` and stall stamps, removes a clean worktree (keeps a dirty one), prunes |

A lane's messages arrive in T1's context on their own; T1 never polls. `lanes.sh peek` and `tmux attach` are for diagnosis and for attended sessions (an operator narrating in the lane's own window), never for learning whether a lane is done. A lane that has sent `OUTCOME` but whose merge T1 cannot re-derive is not done.

## Guard rails — each enforced somewhere, each bought by an incident

| rule | enforced by |
|---|---|
| A lane never asks a human in its own window | PreToolUse hook in `lane-settings.json` |
| T1 learns lane state from messages, the roster and the watcher — never from a pane | `lanes.sh events`; there is no `send` |
| A launch or a relay is confirmed by its effect, never by text being visible | `launch` polls `claude agents --json`; `SendMessage` returns delivery |
| `ACTIVE` is written by `lanes.sh launch/kill` only; T1 is never in it | `lane-protocol.md` §2; per-lane arm stamps in the watcher |
| Liveness = heartbeat log + declared job logs, never the pane; ceiling 30 min; watcher out of process | `watch-heartbeats.sh` under cron |
| Every detached job gets a background waiter so its completion wakes the lane | `lane-protocol.md` §2 |
| A worktree is removed only when clean (`lanes.sh kill`); a branch is deleted only when `git merge-base --is-ancestor` says merged (the lane's close-out — `kill` never touches branches) | `lanes.sh kill`; the lane |
| T2 runs the gates itself, in a clean worktree from the pin; file-scoped red→green, full suite once at the gate | `immutable-gates` |
| Waiving a gate run needs a recorded `git diff` proof | the ledger |
| Reclaim a lock only on three signals: heartbeat recency + a live lane-owned subprocess + the port binding | T1's judgement — a holder PID alone was wrong both ways |
| Kill by PID found via `readlink /proc/<pid>/cwd`, never `pkill -f <lane-id>` (it matches the lane's own argv); `git checkout` shares no command line and never takes `.` | — |
| Split decisions before decomposition or not at all; commit worker output on arrival | — |
| The same defect class reopened twice → the lane sends `STOP` and T1 re-plans the class | ledger `STOP` line |

## Park protocol

Pre-authorise the known park points at kickoff (ADR amendments, judgement content, new dependencies, spend ceilings). A park is: the artifact → a bead → `SendMessage` to T1 with first line `PARK <lane>: <question, artifact path, default if unanswered>` → end the turn. The default is what the lane will do if it runs out of non-dependent work before a ruling arrives: a pre-authorised park may proceed on its default, anything else waits. An unforeseen ask parks the same way while non-dependent work continues. Batch rulings: one operator sitting per lane beat every relay round-trip measured.

## Red flags — STOP

- "I'll peek the pane to see if it finished" → the events Monitor is armed; a finished lane sends `OUTCOME`, an idle one shows up as `LANE_IDLE`.
- "I'll type the ruling into the lane's terminal" → `SendMessage`.
- "The lane will de-register / clean up its own session" → `lanes.sh kill`.
- "The pane log is fresh, so it's alive" → an idle TUI redraws; only the heartbeat counts.
- "STALL flag → reclaim the lock" → the 3-signal check first.
- A coordination rule that lives only in prose → it is decoration; put it in a script, a hook or a file, or delete it.

## T1 tools — this skill's `scripts/` (`.claude/skills/tiered-orchestration/scripts/`), and every path an argument

Each was rebuilt by hand in a gitignored campaign dir for three campaigns running. They live here now so the next T1 inherits them, and none of them resolves an input from its own location: a tool that does answers a different question in each checkout (§15.148).

| tool | answers | tested by |
|---|---|---|
| `lanes.sh` | launch · list · peek · open · kill · reap · events · render | `scripts/lanes.test.ts` |
| `heartbeat.sh <campaign> <lane> "<state>" [job-log …]` | the ONE writer of `<lane>.log` + `<lane>.liveness`, from one `date` | `scripts/heartbeat.test.ts` |
| `watch-heartbeats.sh <heartbeat-dir>` | out-of-process stall watcher (cron): gap · stamp/mtime mismatch · liveness stamped without a live job | `scripts/watch-heartbeats.test.ts` |
| `lane-heartbeat-daemon.sh <campaign> <lane> [--job-pattern …] [--worktree-glob …] [--exclude-tree …] [--log-glob …] [--interval N] [--recent-min N] [--stop-file …] [--once]` | the lane's own instrument for its quiet stretches: detached-job process counts + worktree-file recency, called through `heartbeat.sh` only — never a second writer; `lanes.sh launch`/`kill` start and stop one per lane automatically | `scripts/lane-heartbeat-daemon.test.ts` |
| `ci-terminal.sh <pr> <sha>` · `--wait` · `classify <want> <got> < rows` | is this head terminal, and which way — the merge predicate. `classify` is a pure function of `name\|status\|conclusion` rows | `scripts/ci-terminal.test.ts` |
| `gate.sh <worktree> [campaign]` · `--list` | every gate the tree's own `ci.yml` names, run in its order — including the `stories` job's own costless proof stories, under the run-lock; what it did not run, named | `scripts/gate.test.ts`, `scripts/gate-stories.test.ts` |
| `gh-slot.sh <slot-file> -- <gh args…>` | one shared `gh` serialisation slot (flock, bounded wait, exit code passed through); reads call `gh` bare, never through the slot | `scripts/gh-slot.test.ts` |
| `merge-slot.sh <pr> <out>` | the merge protocol: a `merge-state-precheck.sh` call runs FIRST — DIRTY refuses at once (rc 18, no checks are ever run on a DIRTY head), UNKNOWN re-reads a bounded number of times then refuses (rc 19) if it never settles, anything else proceeds — then the slot holds MUTATIONS only (`update-branch`, merge), the CI wait sits outside it (third attempt holds across the wait — a PR cannot lose the race indefinitely); the pin precondition (`PIN_GATE_LOG`) and a cap check on the post-update head gate the merge itself. Requires `MERGE_SLOT_CAMPAIGN_DIR`; `MERGE_SLOT_REPO_FOR_CAPS` names the repo the cap check clones from — neither is guessed. Exit codes are the table at the top of the script (`EXIT_*`) | `scripts/merge-slot.test.ts` |
| `merge-state-precheck.sh <pr>` | is this PR's head even capable of running checks — the bounded `mergeStateStatus` read/retry/classify `merge-slot.sh` calls before touching the PR at all, split out to keep `merge-slot.sh` under the 800-line cap (forge-8vfn.8.1.26); exit 0 proceed, 18 DIRTY, 19 UNKNOWN/unreadable/unrecognised | `scripts/merge-slot.test.ts` (via the doors, same as `ci-terminal.sh`'s own siblings) |
| `pin-precheck.sh <gate-log> <repo> <campaign> [--expect-pin-fail <manifest>:<path>] [--changed-paths-file <file>]` | does this merge's own diff account for every FAILED pin, path-level, re-derived against the tree now — never a per-manifest blanket | `scripts/pin-precheck.test.ts` |
| `owner-census.sh <campaign>` | every pinned file owned by >1 `gate-manifests/*.txt`, and who; a report, not a gate — always exits 0, not wired into `gate.sh` | `scripts/owner-census.test.ts` |
| `pin-reconcile.sh <repo> <campaign> <glob> <from> <to> "<label>"` | rehash only the pin entries a merge touched, and append the amendment | — |
| `prod-lines.mjs [root]` | production lines per package, by that root's own `check-owner.mjs` definition | — |

## See also

- `immutable-gates` — the pinning and verification contract T2 executes.
- `adversarial-containment-review` — the review brief T3 reviewers receive.
- [reference/measured-lessons.md](reference/measured-lessons.md) — the incidents and measurements behind every rule, wave 5 → forge 1.0 M1, and the mechanisms they retired.
