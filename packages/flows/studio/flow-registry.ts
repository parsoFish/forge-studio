/**
 * The Flow kind's registry — load, parse and serialize `flow.yaml` (D-09,
 * SPEC §2). Carved out of `orchestrator/studio/registry.ts` (Task 13, M4-flows):
 * the package that owns the flow engine owns loading its definitions, the same
 * split the Agent kind took to `@forge/agents` and the
 * KB kind to `@forge/knowledge`.
 *
 * Every function below is BYTE-IDENTICAL to the block it came from; only the
 * imports are re-stated at the new depth. Validation still lives in a separate
 * module, and `FlowDefinition` and its member types stay in `@forge/contracts`
 * — the Flow vocabulary is shared, only the parser is flows'.
 */
import { join, resolve } from 'node:path';
import yaml from 'js-yaml';

import { flowRoots, listIdsAcrossRoots } from '@forge/kernel';

import type {
  FlowDefinition,
  FlowEdge,
  FlowKickoff,
  FlowKickoffKind,
  FlowNode,
  FlowTrigger,
} from '@forge/contracts';
import type { ManifestClass } from '@forge/contracts';

import {
  reqString,
  optString,
  reqNumber,
  optNumber,
  optBool,
  loadYaml,
} from '@forge/kernel';

// D-34's four change classes as a runtime list, imported rather than
// hand-copied — same SSOT `@forge/factory/class-profiles.ts` reads
// (`CHANGE_CLASSES`, `packages/flows/manifest.ts`). `accepts` (below) is
// checked against this ONE list, never a second copy of the four names.
import { CHANGE_CLASSES } from '../manifest.ts';

/**
 * The curated starter flow (plan → dev → review + verdict gate) the New-Flow
 * canvas seeds from. Returns null if absent so the builder falls back
 * to a blank canvas.
 */
export function loadStarterFlow(forgeRoot: string): FlowDefinition | null {
  const flowPath = join(resolve(forgeRoot), 'studio', 'starters', 'flows', 'basic.yaml');
  try {
    return loadFlowDefinition(flowPath);
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------
// Flow
// ---------------------------------------------------------------------------

function parseFlowNode(raw: unknown, file: string, index: number): FlowNode {
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new Error(`${file}: nodes[${index}] must be a mapping`);
  }
  const n = raw as Record<string, unknown>;
  const id = reqString(n, 'id', file);
  const agent = optString(n, 'agent');
  const gate = optString(n, 'gate');
  const fanOut = optString(n, 'fanOut');
  const x = optNumber(n, 'x');
  const y = optNumber(n, 'y');
  return { id, agent, gate, fanOut, x, y };
}

function parseFlowEdge(raw: unknown, file: string, index: number): FlowEdge {
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new Error(`${file}: edges[${index}] must be a mapping`);
  }
  const e = raw as Record<string, unknown>;
  return {
    from: reqString(e, 'from', file),
    to: reqString(e, 'to', file),
    artifact: reqString(e, 'artifact', file),
  };
}

function parseFlowTrigger(raw: unknown, file: string, index: number): FlowTrigger {
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new Error(`${file}: triggers[${index}] must be a mapping`);
  }
  const t = raw as Record<string, unknown>;
  const rawTarget = t['target'];
  if (rawTarget === null || typeof rawTarget !== 'object' || Array.isArray(rawTarget)) {
    throw new Error(`${file}: triggers[${index}].target must be a mapping { kind, ref }`);
  }
  const tt = rawTarget as Record<string, unknown>;
  const kind = reqString(tt, 'kind', file);
  if (kind !== 'flow' && kind !== 'agent') {
    throw new Error(`${file}: triggers[${index}].target.kind must be "flow" or "agent" (got "${kind}")`);
  }
  const out: FlowTrigger = {
    on: reqString(t, 'on', file),
    target: { kind, ref: reqString(tt, 'ref', file) },
  };
  // `on` and `mode` keep their raw strings (never coerced) so the
  // `trigger-kind` and `trigger-mode` lints can reach + reject a bad value.
  if (typeof t['mode'] === 'string') out.mode = t['mode'] as FlowTrigger['mode'];
  // `projects:` (D-10) — fail LOUD on a malformed declaration rather than
  // silently coercing it away. A silently-dropped/mis-shaped scope is exactly the
  // declared-data-fails-open antipattern this field exists to prevent, so
  // this one throws at load instead of leaving it for lint to catch later.
  // Absent stays absent (unscoped) — never defaulted to `[]` here.
  if ('projects' in t) {
    const rawProjects = t['projects'];
    if (!Array.isArray(rawProjects)) {
      throw new Error(
        `${file}: triggers[${index}].projects must be an array of project ids (got ${typeof rawProjects})`,
      );
    }
    const projects: string[] = [];
    for (const p of rawProjects) {
      if (typeof p !== 'string') {
        throw new Error(
          `${file}: triggers[${index}].projects entries must all be strings (got ${JSON.stringify(p)})`,
        );
      }
      projects.push(p);
    }
    out.projects = projects;
  }
  if (typeof t['note'] === 'string') out.note = t['note'];
  return out;
}

export function loadFlowDefinition(flowYamlPath: string): FlowDefinition {
  const d = loadYaml(flowYamlPath);

  const id = reqString(d, 'id', flowYamlPath);
  const name = reqString(d, 'name', flowYamlPath);
  const version = reqNumber(d, 'version', flowYamlPath);
  const goal = reqString(d, 'goal', flowYamlPath);
  const costCeilingUsd = reqNumber(d, 'costCeilingUsd', flowYamlPath);
  const origin = reqString(d, 'origin', flowYamlPath);

  // Seam F6 half 1 (D-34, spec §5 item 8): required,
  // non-empty — "a flow registers its accepted classes" is meaningless as an
  // optional/defaulted field, so a flow with no `accepts` fails to load
  // exactly like a flow with no `costCeilingUsd`, naming the flow and (for a
  // bad entry) the offending value.
  const rawAccepts = d['accepts'];
  if (!Array.isArray(rawAccepts) || rawAccepts.length === 0) {
    throw new Error(
      `${flowYamlPath}: flow "${id}" requires a non-empty "accepts" array (one or more of ${CHANGE_CLASSES.join(' | ')})`,
    );
  }
  const accepts: ManifestClass[] = rawAccepts.map((v, i) => {
    if (typeof v !== 'string' || !(CHANGE_CLASSES as readonly string[]).includes(v)) {
      throw new Error(
        `${flowYamlPath}: flow "${id}" accepts[${i}] must be one of ${CHANGE_CLASSES.join(' | ')}, got ${JSON.stringify(v)}`,
      );
    }
    return v as ManifestClass;
  });

  const project =
    d['project'] === null || d['project'] === undefined
      ? null
      : typeof d['project'] === 'string'
        ? d['project']
        : null;

  const kb =
    d['kb'] === null || d['kb'] === undefined
      ? null
      : typeof d['kb'] === 'string'
        ? d['kb']
        : null;

  const disposable = optBool(d, 'disposable');

  const rawNodes = d['nodes'];
  if (!Array.isArray(rawNodes) || rawNodes.length === 0) {
    throw new Error(`${flowYamlPath}: "nodes" must be a non-empty array`);
  }
  const nodes: FlowNode[] = rawNodes.map((n, i) => parseFlowNode(n, flowYamlPath, i));

  const rawEdges = d['edges'];
  if (!Array.isArray(rawEdges)) {
    throw new Error(`${flowYamlPath}: "edges" must be an array`);
  }
  const edges: FlowEdge[] = rawEdges.map((e, i) => parseFlowEdge(e, flowYamlPath, i));

  const rawTriggers = d['triggers'];
  const triggers: FlowTrigger[] =
    rawTriggers === undefined || rawTriggers === null
      ? []
      : Array.isArray(rawTriggers)
        ? rawTriggers.map((t, i) => parseFlowTrigger(t, flowYamlPath, i))
        : (() => {
            throw new Error(`${flowYamlPath}: "triggers" must be an array`);
          })();

  // kickoff (Stage C, optional). Parsed leniently — the `kind` enum is a lint
  // concern (validateFlow), not a load crash, mirroring kb.backend.
  const rawKickoff = d['kickoff'];
  let kickoff: FlowKickoff | undefined;
  if (rawKickoff !== undefined && rawKickoff !== null) {
    if (typeof rawKickoff !== 'object' || Array.isArray(rawKickoff)) {
      throw new Error(`${flowYamlPath}: "kickoff" must be a mapping`);
    }
    const k = rawKickoff as Record<string, unknown>;
    kickoff = { kind: reqString(k, 'kind', flowYamlPath) as FlowKickoffKind };
  }

  // Seam F6 half 2 (operator ruling 97): optional `review.lenses` — narrows
  // the change class's review lenses for THIS flow. Membership in the
  // class's own lenses cannot be checked here (the class table lives in
  // packages/factory, which this package may never import — same reasoning
  // as `accepts`); that check happens at runtime, where the profile is
  // actually bound (adversarial-review.ts). An empty list IS checked here:
  // "narrow to nothing" is never a legal declaration.
  const rawReview = d['review'];
  let review: FlowDefinition['review'];
  if (rawReview !== undefined && rawReview !== null) {
    if (typeof rawReview !== 'object' || Array.isArray(rawReview)) {
      throw new Error(`${flowYamlPath}: "review" must be a mapping { lenses: [...] }`);
    }
    const r = rawReview as Record<string, unknown>;
    const rawLenses = r['lenses'];
    if (!Array.isArray(rawLenses) || rawLenses.length === 0) {
      throw new Error(`${flowYamlPath}: flow "${id}" "review.lenses" must be a non-empty array of lens names`);
    }
    const lenses = rawLenses.map((v, i) => {
      if (typeof v !== 'string' || v.length === 0) {
        throw new Error(`${flowYamlPath}: flow "${id}" review.lenses[${i}] must be a non-empty string`);
      }
      return v;
    });
    review = { lenses };
  }

  return { id, name, version, goal, project, kb, costCeilingUsd, origin, accepts, review, disposable, nodes, edges, triggers, kickoff, path: flowYamlPath };
}

// consumed by the M2 bridge PUT routes (no production call site until then)
export function serializeFlowDefinition(def: FlowDefinition): string {
  // Strip path before serializing; fixed key order; lineWidth 100
  const { path: _path, ...rest } = def;

  // Build plain object with explicit key order
  const out: Record<string, unknown> = {};
  out['id'] = rest.id;
  out['name'] = rest.name;
  out['version'] = rest.version;
  out['goal'] = rest.goal;
  out['project'] = rest.project;
  out['kb'] = rest.kb;
  out['costCeilingUsd'] = rest.costCeilingUsd;
  out['origin'] = rest.origin;
  out['accepts'] = rest.accepts;
  if (rest.review !== undefined) out['review'] = { lenses: rest.review.lenses };
  if (rest.disposable !== undefined) out['disposable'] = rest.disposable;
  out['nodes'] = rest.nodes.map(({ id, agent, gate, fanOut, x, y }) => {
    const n: Record<string, unknown> = { id };
    if (agent !== undefined) n['agent'] = agent;
    if (gate !== undefined) n['gate'] = gate;
    if (fanOut !== undefined) n['fanOut'] = fanOut;
    if (typeof x === 'number') n['x'] = Math.round(x);
    if (typeof y === 'number') n['y'] = Math.round(y);
    return n;
  });
  out['edges'] = rest.edges;
  out['triggers'] = rest.triggers;
  if (rest.kickoff !== undefined) out['kickoff'] = { kind: rest.kickoff.kind };

  return yaml.dump(out, { lineWidth: 100, quotingType: '"', forceQuotes: false });
}

/**
 * List the ids of every registered flow — directory presence only, no
 * flow.yaml load/validate — across EVERY flow root (SEAM F1, operator
 * ruling item 81): `studio/flows/<id>/flow.yaml` AND every
 * `packages/<pkg>/flows/<id>/flow.yaml`. Used by the R1-01 KB binding
 * cross-reference checks (the KB create route; studio-lint.ts reuses its own
 * already-computed flow-directory listing inline) so both share one
 * definition of "a registered flow id". THROWS, naming both roots, if the
 * same id is a real directory under more than one root — never "first root
 * wins" (`listIdsAcrossRoots`, `@forge/kernel`).
 */
export function listFlowIds(forgeRoot: string): string[] {
  return listIdsAcrossRoots(flowRoots(forgeRoot));
}
