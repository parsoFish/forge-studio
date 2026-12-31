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
 * Resolves a requested sdk id to a usable one, defaulting to the canonical
 * 'claude' adapter. The gate that stops a body's free-text `runtime.sdk` from
 * reaching `getAdapter()` with an id nothing is registered under (which throws).
 *
 *   - unset/empty → 'claude'
 *   - set but not available (unregistered, or registered-but-available:false)
 *     → log `sdk.unavailable-fallback` (if a logger is supplied) and fall back
 *     to 'claude'
 *   - set and available → returned as-is
 *
 * The `log` callback is optional because the registry has no EventLogger in
 * scope.
 * TODO(threading): consumer passes a logger once runtime.sdk is threaded
 * through to the call site, so the fallback is observable in the event log.
 */
export function resolveSdkId(
  sdk: string | undefined,
  log?: (event: { type: string; sdk?: string }) => void,
): string {
  if (sdk === undefined || sdk === '') {
    return 'claude';
  }
  if (!isSdkAvailable(sdk)) {
    log?.({ type: 'sdk.unavailable-fallback', sdk });
    return 'claude';
  }
  return sdk;
}
