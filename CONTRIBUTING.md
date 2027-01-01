# Contributing to Forge

> **New here?** Read [`ARCHITECTURE.md`](ARCHITECTURE.md) first — it maps every path
> to one of forge's three scopes (framework · cycles/agents · projects) and states the
> cross-scope rule. Which scope a file is in tells you the rule that governs changes there.

## Prerequisites

- Node.js via [nvm](https://github.com/nvm-sh/nvm) — `nvm use` in the repo root picks the right version.
- Install dependencies: `npm install`
- The Claude Agent SDK key (`ANTHROPIC_API_KEY`) must be set for any test that hits the live API. CI tests use injected mocks and do not require a key.

## Build and test gates

Every PR must pass all four gates before merge:

```bash
npm run build          # TypeScript compile — zero errors
npm test               # the full unit-test suite via node:test
forge studio lint      # validate agents/flows/catalog/kb defs; exits non-zero on error
forge brain lint       # 8 structural integrity checks on brain/; exits non-zero on error
```

Run the story suite if you touch `apps/studio/` or any Studio surface:

```bash
npm run stories        # headless operator stories (video + DOM assertions + how-to docs)
```

Story S10 is the real-money regression run (D-08): a live cycle on gitpulse, from idea to merged pull request. It starts only with `--approve-spend`, which is the operator's to pass — never run it in automated CI.

## Commits

Conventional commits, no exceptions:

```
feat: add a KB backend behind the knowledge seam
fix: unifier exits non-zero when no WI branches found
refactor: extract cycle helpers to cycle-helpers.ts
docs: extend SPEC §2 with the gate contract
test: add a KB backend conformance suite
chore: update @anthropic-ai/claude-agent-sdk
```

No AI-attribution lines (`Co-authored-by: …`) in commit messages.

## One concern per PR

Each PR touches one seam, one fix, or one phase. Stacked PRs are fine; squash-merge on stacked PRs is not (the lesson lives in `brain/forge-dev/`).

## The decision rule

If your change conflicts with or supersedes a decision in `DECISIONS.md` or `SPEC.md`, **update that row first** — rationale required — before changing the code. Those rows are load-bearing; a code change that contradicts one without updating it will be sent back.

## Extension points

The three seams that accept new implementations without touching core orchestration are documented in the published Extension seams reference:

1. **KbBackend** — the brain's storage seam (`packages/knowledge/kb-backend.ts`). Filesystem-only today (`FilesystemKbBackend`); the seam is present for a future second backend.
2. **Flow** — add a new agent workflow (`studio/flows/`).
3. **Skill/agent** — define a new phase agent (`skills/`).

Read that guide before starting extension work.

## Where to ask

Open an issue or start a discussion in the repo. For architectural questions that touch a decision, reference its `D-xx` id.
