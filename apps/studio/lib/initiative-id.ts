/**
 * W7-B7 (artifact-plan-18/-25) — the ONE initiative-id resolution rule for
 * every verdict-posting surface on the /artifact page.
 *
 * The verdict routes validate `INIT-YYYY-MM-DD-slug`; run handles in the UI
 * are routinely CYCLE ids (`<timestamp>_<initiativeId>` — the timestamp
 * segment carries no `_`). DemoReviewSurface and ReviewVerdictForm both
 * resolve through here; the bridge does not recover the id server-side.
 */

/**
 * Prefer `initiativeId` when it already looks like an initiative id;
 * otherwise pull the id out of the `<timestamp>_<initiativeId>` cycle id.
 * Falls back to the given `initiativeId` verbatim when neither recovers —
 * the route's own validation stays the authority.
 */
export function effectiveInitiativeId(initiativeId: string, cycleId: string): string {
  if (/^INIT-/.test(initiativeId)) return initiativeId;
  const idx = cycleId.indexOf('_');
  const fromCycle = idx >= 0 ? cycleId.slice(idx + 1) : cycleId;
  return /^INIT-/.test(fromCycle) ? fromCycle : initiativeId;
}
