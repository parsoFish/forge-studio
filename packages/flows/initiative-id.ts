/**
 * Initiative ids. `INIT-YYYY-MM-DD-<slug>` is the one form, and it names queue files, branches,
 * worktrees and log directories — so the shape check here is also the path-traversal guard on
 * every caller-supplied id.
 */

/** Canonical id pattern for initiative IDs. */
const CANONICAL_PATTERN = /^INIT-\d{4}-\d{2}-\d{2}-[a-z0-9]+(-[a-z0-9]+)*$/;

/**
 * The ONE test for "is this a canonical initiative id" (W7-FIX-A3, round-2
 * finding 6). Every enqueue/route guard that folds a caller-supplied id into a
 * queue path shares this predicate instead of copying the regex — a copy that
 * drifts is a fail-open guard (an id one site accepts and another refuses).
 * Pure, total, and safe on any input; also the path-traversal guard on the id.
 */
export function isCanonicalInitiativeId(id: string): boolean {
  return typeof id === 'string' && CANONICAL_PATTERN.test(id);
}

export type ResolveResult = { kind: 'ok'; canonical: string } | { kind: 'not-found' };

/** An operator-typed id, trimmed, or `not-found` when it is not canonical. */
export function resolveInitiativeId(input: string): ResolveResult {
  const canonical = input.trim();
  return isCanonicalInitiativeId(canonical) ? { kind: 'ok', canonical } : { kind: 'not-found' };
}
