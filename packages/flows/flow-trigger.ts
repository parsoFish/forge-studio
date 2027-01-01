/**
 * Flow triggers: declaration-driven firing of the one kind that exists,
 * `on: merged`.
 *
 * A flow declares zero or more `triggers: [{ on: merged, target, mode?,
 * projects? }]` in its flow.yaml. `finalize-merged.ts` fires them once a merged
 * PR is confirmed and runs the target inline with the merged cycle's context —
 * forge-develop's `{on: merged, target: {kind: agent, ref: reflector}}`. There
 * is no hardcoded "on merge run reflect" anywhere, and nothing else starts a
 * run: a factory starts on a named operator act.
 *
 * The dispatcher is injected, so unit tests assert firing without running an
 * agent.
 */
import type { FlowDefinition, FlowTrigger } from '@forge/contracts';

/** The `on:` vocabulary. Flow validation rejects every other value. */
export const FLOW_TRIGGER_EVENTS = ['merged'] as const;
export type FlowTriggerEvent = (typeof FLOW_TRIGGER_EVENTS)[number];

/**
 * The scope predicate (D-10): whether a trigger's declared `projects:` covers
 * the project an event resolved to. Pure.
 *
 *   - `declaredProjects === undefined` → unscoped → always in scope.
 *   - A DECLARED scope — including `[]`, "scoped to nothing" — requires a
 *     resolved `eventProject` that is a STRICT IDENTITY member of the list
 *     (`Array.includes` on strings; never prefix, substring or
 *     case-insensitive). An unresolved (`null`/`undefined`) project, or a
 *     resolved one that is not a member, fails closed with a reason naming
 *     both.
 */
export type TriggerScopeVerdict = { inScope: true } | { inScope: false; reason: string };

export function decideTriggerProjectScope(
  declaredProjects: string[] | undefined,
  eventProject: string | null | undefined,
): TriggerScopeVerdict {
  if (declaredProjects === undefined) return { inScope: true };
  if (eventProject !== undefined && eventProject !== null && declaredProjects.includes(eventProject)) {
    return { inScope: true };
  }
  const reason =
    eventProject === undefined || eventProject === null
      ? `event project unresolved against declared scope [${declaredProjects.join(', ')}]`
      : `event project "${eventProject}" is not a member of declared scope [${declaredProjects.join(', ')}]`;
  return { inScope: false, reason };
}

export type FireFlowTriggersDeps = {
  /** Dispatch one matching trigger: finalize-merged runs the target inline. */
  dispatch: (trigger: FlowTrigger, event: FlowTriggerEvent) => void | Promise<void>;
  /** Observability hook fired just before each matching trigger dispatches. */
  onFire?: (trigger: FlowTrigger) => void;
  /**
   * The project this event resolved to — the merged manifest's own project.
   * Every matching trigger is checked against it through
   * `decideTriggerProjectScope` before it dispatches; absent or `null` means
   * unresolved, which fails a declared scope closed and leaves an unscoped
   * trigger unaffected.
   */
  eventProject?: string | null;
  /**
   * Called instead of `onFire`/`dispatch` for an out-of-scope trigger, which is
   * never pushed onto the returned `fired` array — never a silent drop.
   */
  onSkip?: (trigger: FlowTrigger, reason: string) => void;
};

/**
 * Fire the triggers a flow declares for `event`. Reads `flow.triggers`, selects
 * those whose `on` matches `event`, checks each against `deps.eventProject`,
 * dispatches the in-scope ones via the injected `dispatch` (awaited in
 * declaration order), and returns the triggers that fired. A flow with no
 * matching trigger fires nothing — the empty, expected case.
 */
export async function fireFlowTriggers(
  flow: Pick<FlowDefinition, 'id' | 'triggers'>,
  event: FlowTriggerEvent,
  deps: FireFlowTriggersDeps,
): Promise<FlowTrigger[]> {
  const fired: FlowTrigger[] = [];
  for (const trigger of flow.triggers) {
    if (trigger.on !== event) continue;
    const verdict = decideTriggerProjectScope(trigger.projects, deps.eventProject);
    if (!verdict.inScope) {
      deps.onSkip?.(trigger, verdict.reason);
      continue;
    }
    deps.onFire?.(trigger);
    await deps.dispatch(trigger, event);
    fired.push(trigger);
  }
  return fired;
}
