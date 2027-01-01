/**
 * Flow trigger validation. Check ids: trigger-kind, trigger-target,
 * trigger-projects, trigger-mode, trigger-shape.
 */
import { FLOW_TRIGGER_EVENTS } from '../flow-trigger.ts';
import { resolveBandGuard } from '@forge/agents';
import { TRIGGER_MODES } from '@forge/contracts';
import type { AgentDefinition, FlowDefinition } from '@forge/contracts';

export type TriggerFinding = {
  level: 'error';
  object: string;
  check: string;
  message: string;
};

function err(object: string, check: string, message: string): TriggerFinding {
  return { level: 'error', object, check, message };
}

export type TriggerCheckOpts = {
  /** The full registered flow-id set — enables the target-flow existence check. */
  flowIds?: ReadonlySet<string>;
  /**
   * The full discovered-project id set (`discoverProjects`) — enables the
   * `trigger-projects` membership check. Mirrors `flowIds`: omitted callers
   * skip the check, studio-lint supplies it so lint reads the SAME evidence
   * the dispatcher reads.
   */
  projectIds?: ReadonlySet<string>;
};

export function checkFlowTriggers(
  flow: FlowDefinition,
  agents: ReadonlyMap<string, AgentDefinition>,
  opts: TriggerCheckOpts | undefined,
): TriggerFinding[] {
  const findings: TriggerFinding[] = [];
  const obj = `flow:${flow.id}`;

  for (const trigger of flow.triggers) {
    // Defensive: a trigger reaching validate without a well-formed target
    // (e.g. a hand-crafted PUT body that bypassed parseFlowTrigger) is a
    // finding, never a TypeError on `trigger.target.kind`.
    if (!trigger.target || typeof trigger.target.kind !== 'string' || typeof trigger.target.ref !== 'string') {
      findings.push(err(obj, 'trigger-target', 'trigger is missing a well-formed "target: { kind, ref }"'));
      continue;
    }

    // trigger-kind: `on` must be a vocabulary member.
    if (!(FLOW_TRIGGER_EVENTS as readonly string[]).includes(trigger.on)) {
      findings.push(
        err(
          obj,
          'trigger-kind',
          `Trigger "on" value "${trigger.on}" is not a known trigger kind — must be one of ${FLOW_TRIGGER_EVENTS.join('|')}`,
        ),
      );
    }

    // trigger-target: a `flow` target must not self-loop and (when the caller
    // supplies the registered flow-id set) must reference a real flow; an
    // `agent` target must reference a real roster agent.
    if (trigger.target.kind === 'flow') {
      if (trigger.target.ref === flow.id) {
        findings.push(
          err(
            obj,
            'trigger-target',
            `Trigger target flow "${trigger.target.ref}" is this flow itself — a trigger cannot target its own flow (self-loop)`,
          ),
        );
      } else if (opts?.flowIds && !opts.flowIds.has(trigger.target.ref)) {
        findings.push(
          err(obj, 'trigger-target', `Trigger target flow "${trigger.target.ref}" is not a registered flow`),
        );
      }
    } else if (trigger.target.kind === 'agent') {
      const agentDef = agents.get(trigger.target.ref);
      if (!agentDef) {
        findings.push(
          err(obj, 'trigger-target', `Trigger target agent "${trigger.target.ref}" is not a known agent`),
        );
      } else if (trigger.on === 'merged' && resolveBandGuard(agentDef) !== 'reflection-close') {
        // An `on: merged` agent target is dispatched by finalize-merged.ts
        // ONLY when the agent declares the `reflection-close` band
        // (resolveMergeAgentHandler). Any other agent would land in the loud
        // unhandled-target branch and never run — so lint rejects it here,
        // mirroring the dispatch's own requirement (a gate must use the same
        // evidence as the path it backstops).
        findings.push(
          err(
            obj,
            'trigger-target',
            `Trigger target agent "${trigger.target.ref}" has no "reflection-close" band, so an "on: merged" trigger would never dispatch it — merge-time agent targets must be the reflect agent`,
          ),
        );
      }
    }

    // trigger-projects (D-10): SHAPE is checked UNCONDITIONALLY — independent
    // of `opts.projectIds` — so a hand-crafted PUT body (e.g. a bare string) is
    // refused even by a caller that never learns about `projectIds`. A bare
    // string is itself a valid `for...of` target (it iterates CHARACTERS) —
    // the membership loop below must never run against a malformed value.
    if (trigger.projects !== undefined) {
      const shapeOk = Array.isArray(trigger.projects) && trigger.projects.every((p) => typeof p === 'string');
      if (!shapeOk) {
        findings.push(
          err(
            obj,
            'trigger-projects',
            `Trigger "projects" must be an array of strings — got ${JSON.stringify(trigger.projects)}`,
          ),
        );
      } else if (opts?.projectIds) {
        // MEMBERSHIP: any declared id must be a REAL discovered project —
        // the same enumeration the dispatcher's event project comes from.
        for (const p of trigger.projects) {
          if (!opts.projectIds.has(p)) {
            findings.push(
              err(
                obj,
                'trigger-projects',
                `Trigger "projects" names "${p}", which is not a discovered project — must be one of ${[...opts.projectIds].join('|')}`,
              ),
            );
          }
        }
      }
    }

    // `mode` (reflect interactive|automated) is valid ONLY on an `on: merged`
    // agent target (the reflect-agent dispatch). Enum value + placement.
    if (trigger.mode !== undefined) {
      if (!(TRIGGER_MODES as readonly string[]).includes(trigger.mode)) {
        findings.push(
          err(obj, 'trigger-mode', `"mode" must be one of ${TRIGGER_MODES.join('|')} (got "${trigger.mode}")`),
        );
      }
      if (!(trigger.on === 'merged' && trigger.target.kind === 'agent')) {
        findings.push(
          err(obj, 'trigger-shape', `"mode" is only valid on an "on: merged" agent (reflect) target (got on:"${trigger.on}", target.kind:"${trigger.target.kind}")`),
        );
      }
    }
  }

  return findings;
}
