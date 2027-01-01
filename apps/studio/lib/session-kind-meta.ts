/**
 * session-kind-meta — the ONE client-side mirror of `studio/session-kinds.yaml`
 * (W7-B1: home-sessions-19/20, crosscut-13, community-21).
 *
 * WHY THIS MODULE EXISTS: before it, three surfaces each hand-kept their own
 * copy of "which session kinds exist / what they're called / how to start
 * one" — `SessionsIndex.tsx`'s KICKOFF_LINKS, the kickoff page's
 * KICKOFF_KINDS, and CSS `text-transform: capitalize` standing in for a real
 * title on the index rows. The first two had ALREADY drifted in both
 * directions (home-sessions-19: one list had architect but no
 * community-refresh, the other the reverse) and the third rendered
 * "Kb-Cleanup"/"Community-Refresh" (home-sessions-20, community-21). Every
 * kind-level fact a client surface needs now reads from HERE.
 *
 * DRIFT DISCIPLINE: this is still declared client-side data — the server
 * truth lives in `studio/session-kinds.yaml` (bridge routes resolve kinds
 * against it live). `lib/session-kind-meta.test.ts` reads that REAL yaml off
 * disk and asserts this module mirrors it kind-for-kind (ids, titles,
 * agents), so a registry edit that misses this module turns the suite red
 * instead of silently drifting — the same pin discipline
 * `agent-ledger.test.ts`'s round-8 title check established. (W8-B5b WI-3:
 * the `community-refresh` kind that drifted alongside architect in
 * home-sessions-19 has since been retired outright — see the removal note
 * on `startCommunityRefresh()` in `bridge-client.ts`.)
 *
 * Lookups FAIL HONEST: an unknown kind's title is the raw kind id (never a
 * fabricated pretty label), its agent is `null` (never a guessed slug).
 */

export type SessionKindMeta = {
  /** The registry descriptor id (`studio/session-kinds.yaml` `- id:`). */
  id: string;
  /** The descriptor's own authored `title:` — the ONE human name. */
  title: string;
  /** The descriptor's `agent:` — the SKILL slug that drives this kind. */
  agent: string;
  /** Where the operator starts one, or `null` for a kind with no direct
   *  kickoff surface. Architect keeps its bespoke native entry
   *  (`/architect/new`, SPEC §5 — never the generic form). */
  kickoffHref: string | null;
  /** For a kind no operator starts: the page its sessions are opened from. */
  openedFrom?: string;
};

export const SESSION_KIND_META: readonly SessionKindMeta[] = [
  { id: 'architect', title: 'Planning session', agent: 'architect', kickoffHref: '/architect/new' },
  { id: 'instructions', title: 'Instructions session', agent: 'instructions-creator', kickoffHref: '/sessions/instructions/new' },
  { id: 'project-brain', title: 'Brain creation session', agent: 'project-brain-builder', kickoffHref: '/sessions/project-brain/new' },
  { id: 'demo', title: 'Demo capability session', agent: 'demo-builder', kickoffHref: '/sessions/demo/new' },
  // W7-C1 (sessions-kinds-01/crosscut-14, flows-20): the onboard-project
  // FLOW wrapper was retired — the onboarding SESSION is the one surface, so
  // it gains a real generic kickoff (previously kickoffHref: null, which
  // left /sessions/onboarding/new a dead end).
  { id: 'onboarding', title: 'Onboarding session', agent: 'onboarding-agent', kickoffHref: '/sessions/onboarding/new' },
  { id: 'authoring', title: 'Authoring session', agent: 'creation-agent', kickoffHref: '/sessions/authoring/new' },
  // Minted by the KB drain only: no kickoff. Its door leads to Knowledge, where the drain runs.
  { id: 'kb-cleanup', title: 'KB cleanup session', agent: 'brain-fix', kickoffHref: null, openedFrom: '/knowledge' },
  // W8-B5b WI-3: the 'community-refresh' row (agent: 'community-refresh',
  // kickoffHref: '/sessions/community-refresh/new') was removed here — that
  // whole session kind is retired.
];

const META_BY_ID: ReadonlyMap<string, SessionKindMeta> = new Map(SESSION_KIND_META.map((m) => [m.id, m]));

/** The descriptor's authored title, or the raw kind id for an unknown kind —
 *  honest-verbatim, never a fabricated label (home-sessions-20). */
export function sessionKindTitle(kind: string): string {
  return META_BY_ID.get(kind)?.title ?? kind;
}

/** The agent slug behind a kind, or `null` when unknown — never guessed.
 *  Feeds `home-view.ts`'s constellation derivation (home-sessions-14): a
 *  working session lights its agent's hex only through this REAL mapping. */
export function sessionKindAgent(kind: string): string | null {
  return META_BY_ID.get(kind)?.agent ?? null;
}

/**
 * Resolve an agent slug to its reachable session ENTRY route, or `null` when
 * the agent genuinely has none — a fabricated href to a route that doesn't
 * exist is the dead-path failure mode this replaces (W7-B4, agents-22: the
 * agent builder's "open a session" affordance derives its href from HERE,
 * the same parity-pinned table every other kind-level surface reads —
 * the frozen one-entry SESSION_ENTRY_HREF_BY_SLUG map is deleted).
 * Architect's bespoke `/architect/new` rides its own row's `kickoffHref`.
 */
export function sessionEntryHrefForAgent(slug: string): string | null {
  return SESSION_KIND_META.find((m) => m.agent === slug)?.kickoffHref ?? null;
}

/** False only for a kind the registry says no operator starts (kb-cleanup:
 *  the KB drain mints it). An unknown kind stays true, as before. */
export function sessionKindHasKickoff(kind: string): boolean {
  return META_BY_ID.get(kind)?.kickoffHref !== null;
}

export type KickoffEntry = { kind: string; label: string; href: string };

/**
 * The ONE kickoff list (home-sessions-19 / crosscut-13): a door for every
 * kind — the generic `/sessions/<kind>/new` kinds, architect's bespoke
 * entry, and, for a kind no operator starts, the page that opens its sessions.
 * Rendered by `/sessions` in BOTH states (populated AND empty — the CTA row
 * must never vanish just because work is in flight). Labels are the
 * descriptors' own titles, never a second hand-written string.
 */
export const KICKOFF_ENTRIES: readonly KickoffEntry[] = SESSION_KIND_META.flatMap((m) => {
  const href = m.kickoffHref ?? m.openedFrom;
  return href === undefined ? [] : [{ kind: m.id, label: m.title, href }];
});

/**
 * Per-kind form spec for the generic kickoff page
 * (`app/sessions/[kind]/new/page.tsx`) — moved here from that page so the
 * kind list, titles and agent slugs live in ONE module beside the rest of
 * the kind-level facts (the page previously carried its own KICKOFF_KINDS
 * map, the second half of home-sessions-19's two-list drift).
 *
 * `blurb` (W7-B1, sessions-kinds-05): the operator-facing one-liner the
 * context card LEADS with — what the session does and what it produces, in
 * plain English. The agent slug / SKILL path / session directory remain as
 * a secondary provenance line, never the headline.
 */
export type KickoffKindSpec = {
  /** Plain-English "what this session does" — the context card's lede. */
  blurb: string;
  /** The skill slug this kind's agent runs — resolves the SKILL.md-declared
   *  model envelope via `fetchAgentCapability()` (the unfiltered per-slug
   *  route, W6-B6 fix — NOT `fetchStudioAgents()`'s roster, which drops
   *  every `library:false` kickoff-only agent). Kept in lockstep with the
   *  registry descriptor's own `agent:` by `session-kind-meta.test.ts`. */
  agentSlug: string;
  artifactLabel: string;
  /** 'none' (W6-CR-3, historical — the now-retired community-refresh kind
   *  was the first with no project selector at all): no project
   *  selector — the kind's `/start` route takes none. */
  selector: 'project' | 'none';
  /** A free-text prompt field. `authoring`'s `/start` body REQUIRES one
   *  (`promptRequired: true`). Every other surviving kind's `/start` route
   *  needs no operator prose at kickoff (instructions/demo take their brief
   *  on a LATER turn, via their own panel's briefing step). */
  promptLabel?: string;
  promptPlaceholder?: string;
  promptRequired?: boolean;
};

/** The ONE lookup for a kind's kickoff spec — `Object.hasOwn`-guarded
 *  (review round 1): a bare `KICKOFF_SPECS[kind]` resolves Object.prototype
 *  members ('constructor', 'toString', …) to truthy functions, silently
 *  bypassing the unknown-kind guard on `/sessions/<kind>/new`. */
export function kickoffSpecFor(kind: string): KickoffKindSpec | null {
  return Object.hasOwn(KICKOFF_SPECS, kind) ? KICKOFF_SPECS[kind] : null;
}

export const KICKOFF_SPECS: Record<string, KickoffKindSpec> = {
  instructions: {
    blurb: 'Drafts (or refreshes) the project’s AGENTS.md working instructions, interviewing you when it needs answers — you approve the draft before it lands.',
    agentSlug: 'instructions-creator',
    artifactLabel: 'AGENTS.md draft',
    selector: 'project',
  },
  demo: {
    blurb: 'Builds a reviewable demo of the project’s current capability — you give feedback per generation and lock the one worth keeping.',
    agentSlug: 'demo-builder',
    artifactLabel: 'Demo generations',
    selector: 'project',
  },
  authoring: {
    blurb: 'Turns your description into a working skill or hook package, iterating with you — the package lands in the library once you finalize it.',
    agentSlug: 'creation-agent',
    artifactLabel: 'Package',
    selector: 'project',
    promptLabel: 'Describe what to build',
    promptPlaceholder: 'Describe what it should do…',
    promptRequired: true,
  },
  'project-brain': {
    blurb: 'Seeds a per-project brain — explores the repo, stages starter themes, and waits for your review before committing them.',
    agentSlug: 'project-brain-builder',
    artifactLabel: 'Seeded structure',
    selector: 'project',
  },
  // W7-C1 (sessions-kinds-01): the onboarding session's generic kickoff —
  // project select only; `POST /api/studio/onboarding/start` takes
  // {project, inputs?} and nothing else (onboarding-agent is strategy:fixed,
  // so the tier picker renders its read-only chip).
  onboarding: {
    blurb: 'Brings the project up to the forge↔project contract — runs the onboarding agent against the repo, then checks the real preflight and reports what still fails.',
    agentSlug: 'onboarding-agent',
    artifactLabel: 'Contract report',
    selector: 'project',
  },
  // W8-B5b WI-3: the 'community-refresh' entry (agentSlug:
  // 'community-refresh', selector: 'none', an optional "Focus" brief) was
  // removed here — that whole session kind is retired. It was the only
  // entry ever declared with `selector: 'none'`.
};
