/**
 * `@forge/agents/testing` — the test-only subpath (bead forge-8vfn.5.31).
 *
 * These exports have no production consumer outside this package — only
 * `apps/forge` and `packages/sessions` tests reach for them. Folding them
 * into the main door (`index.ts`) would widen the package's PRODUCTION public
 * API on the strength of a test's convenience; a dedicated subpath keeps the
 * distinction the brief asks for.
 */
export { DEFAULT_IDLE_DEADLINE_MS } from './stream-deadline.ts';
export type { DispatchAgentRunOpts, DispatchAgentRunResult } from './agent-dispatch.ts';
