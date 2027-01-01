/**
 * 7.6.18 — the failing hard-clause NAMES the scheduler writes when it REFUSES its own claim.
 * RAW frontmatter: `parseManifest` models only architect-written keys. Exactly ONE reader; two
 * formulas for one fact is the drift this bead is about. An accepted claim writes the key with
 * an EMPTY value, so the match stays on its own line (`\s*` would return the next one).
 */
export function manifestBlockedClauses(rawFrontmatter: string): string[] {
  return (rawFrontmatter.match(/^claim_blocked_clauses:[ \t]*(.+)$/m)?.[1] ?? '')
    .split(',').map((c) => c.trim()).filter((c) => c !== '');
}
