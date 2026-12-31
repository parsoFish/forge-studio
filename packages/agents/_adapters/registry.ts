/**
 * Adapter registry (M6-2, SPEC §1).
 *
 * Maps sdk id → RuntimeAdapter. The registry is the source of truth for
 * which adapters are installed and available. The catalog.yaml `available`
 * flag is reconciled with this registry: a sdk is selectable in the UI iff
 * `isSdkAvailable(id)` returns true here.
 *
 * Adding a real second adapter later:
 *   1. Implement RuntimeAdapter in packages/agents/_adapters/<sdk>/index.ts.
 *   2. Run the conformance suite (packages/agents/_adapters/conformance.ts) — must pass.
 *   3. Import + register below.
 *   4. Install the npm dep (ask-first event per PRINCIPLES.md).
 */

import { claudeAdapter } from './claude/index.ts';
import type { RuntimeAdapter } from './types.ts';

// ---------------------------------------------------------------------------
// Registry
// ---------------------------------------------------------------------------

const ADAPTERS: Record<string, RuntimeAdapter> = {
  claude: claudeAdapter,
};

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

/**
 * Returns the adapter registered under `id`.
 * Throws with a clear message (including the list of known ids) if unknown.
 */
export function getAdapter(id: string): RuntimeAdapter {
  const adapter = ADAPTERS[id];
  if (!adapter) {
    const known = Object.keys(ADAPTERS).join(', ');
    throw new Error(`Unknown adapter id "${id}". Registered ids: ${known}`);
  }
  return adapter;
}

/**
 * Returns the ids of every registered adapter.
 * Drives the UI SDK picker: only ids returned here are candidates.
 */
export function registeredSdkIds(): string[] {
  return Object.keys(ADAPTERS);
}

/**
 * Returns true iff a registered adapter with the given id reports
 * `available: true`. An unregistered id always returns false (no throw —
 * callers use this as a boolean gate, not as a presence check).
 */
export function isSdkAvailable(id: string): boolean {
  return ADAPTERS[id]?.available === true;
}

/**
 * Resolves a requested sdk id to a usable one: unset or empty is `claude`, an
 * id with no usable adapter throws, naming it. An agent never runs on a runtime
 * its definition did not name.
 */
export function resolveSdkId(sdk: string | undefined): string {
  if (sdk === undefined || sdk === '') return 'claude';
  if (!isSdkAvailable(sdk)) {
    const usable = registeredSdkIds().filter(isSdkAvailable).join(', ');
    throw new Error(`unknown runtime "${sdk}": an agent definition's runtime.sdk must be one of: ${usable}`);
  }
  return sdk;
}
