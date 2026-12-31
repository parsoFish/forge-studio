/**
 * The KB LIFECYCLE route — create. Split out of `bridge-studio-kbs.ts` in
 * M4 PR 4b.
 */
import type { SessionStatusIoPort } from './kb-drain-model.ts';
import { type IncomingMessage, type ServerResponse } from 'node:http';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import {
  resolveGuardedPath,
  defaultConfigPath,
  loadConfig,
  resolveProjectsDir,
  discoverProjects,
} from '@forge/kernel';
import { loadKbDescriptor, serializeKbDescriptor } from './studio/kb-descriptor.ts';
import { tryGetKbBackend } from './kb-backend.ts';
import { KB_BINDING_KINDS, type KbBinding } from '@forge/contracts';
import { KB_ID_RE, isReservedId, sendJson, allowedOrigin, sanitizeError, pathOnly, type RouteContext } from '@forge/kernel';
import { KB_SEEDING_ANCHOR_PREFIX, mintProjectBrainSeedingSession } from './bridge-studio-kbs.ts';

/**
 * POST /api/studio/kbs — create a knowledge base (M5-4).
 *
 * The largest arm in the surface. Writes kb.yaml, seeds the anchor layer and
 * (for a project-bound KB) mints a project-brain session.
 *
 * Returns false for a non-matching URL (passthrough), never throws.
 */
/**
 * The one collaborator this handler cannot import.
 *
 * `listFlowIds` is the Flow-kind loader in `orchestrator/studio/registry.ts`;
 * a rank-2 package may not import the legacy tree, and the Flow kind is not
 * carved until wave 4. Declared STRUCTURALLY (a function shape, not the real
 * type) so this file names no forbidden module even in a type position, and
 * supplied at `apps/forge/routes.ts`, which `classify()` gives no rule at all.
 * `listFlowBandIds` rides along for the same reason one rank higher
 * (`@forge/flows`).
 *
 * `discoverProjects` is NOT here: it already lives in `@forge/kernel`, and the
 * registry merely re-exports it — this file was taking a legacy detour to a
 * symbol it may import directly.
 */
export type KbCreateDeps = {
  /** `orchestrator/studio/registry.ts`'s `listFlowIds`. */
  listFlowIds: (forgeRoot: string) => string[];
  /** `@forge/flows`'s `listFlowBandIds`. */
  listFlowBandIds: (forgeRoot: string, flowId: string) => string[];
  /** The guarded session-status writer, as a port (ruling 99) — the create
   *  route mints a project-brain seeding session and this package may not
   *  import `@forge/sessions` to write its status. */
  sessionStatusIo: SessionStatusIoPort;
};

export function createKbCreateHandler(deps: KbCreateDeps) {
  const { listFlowIds, listFlowBandIds, sessionStatusIo } = deps;
  return async function handleKbCreate(
  req: IncomingMessage,
  res: ServerResponse,
  ctx: RouteContext,
  rawUrl: string,
  method: string,
): Promise<boolean> {
  // Normalise here, not only in the caller: the route table hands handlers the
  // RAW url so an arm that later needs the query string still has it, and
  // `pathOnly` is idempotent (COMMON §15.2 — an un-normalised handler fails its
  // own anchored regex against `?x=1`, declines, and the request 404s silently).
  const url = pathOnly(rawUrl);
  const origin = allowedOrigin(req);

  // ---- POST /api/studio/kbs (create a new KB) (M5-4) ---------------------
  if (url === '/api/studio/kbs' && method === 'POST') {
    try {
      // 1. Parse request body
      let body: unknown;
      try {
        body = await ctx.readBody();
      } catch {
        sendJson(res, 400, { error: 'invalid JSON body' }, origin);
        return true;
      }
      if (body === null || typeof body !== 'object' || Array.isArray(body)) {
        sendJson(res, 400, { error: 'body must be a JSON object' }, origin);
        return true;
      }
      const b = body as Record<string, unknown>;

      // 2. Validate id (slug-guard blocks path traversal)
      const id = typeof b['id'] === 'string' ? b['id'].trim() : '';
      if (!id) {
        sendJson(res, 400, { error: 'id is required' }, origin);
        return true;
      }
      if (!KB_ID_RE.test(id)) {
        sendJson(res, 400, { error: `invalid kb id — must match ${KB_ID_RE} (one path segment, case-preserving)` }, origin);
        return true;
      }
      if (isReservedId(id)) {
        sendJson(res, 400, { error: `kb id "${id}" is reserved (the /knowledge/new builder lives at that path) — choose another id` }, origin);
        return true;
      }

      // 3. Validate name + desc (non-empty strings)
      const name = typeof b['name'] === 'string' ? b['name'].trim() : '';
      if (!name) {
        sendJson(res, 400, { error: 'name is required and must be non-empty' }, origin);
        return true;
      }
      // W7-B2 (knowledge-22): the form has ALWAYS marked Description
      // optional — honour it. The KB descriptor contract (SPEC §4 / R1-01)
      // keeps `desc` a required non-empty field, so an omitted description
      // gets an honest, binding-derived default instead of a 400.
      const descInput = typeof b['desc'] === 'string' ? b['desc'].trim() : '';

      // 4. Validate binding (R1-01 KB contract — replaces the old scope enum)
      const bindingRaw = b['binding'];
      if (bindingRaw === null || typeof bindingRaw !== 'object' || Array.isArray(bindingRaw)) {
        sendJson(res, 400, { error: 'binding is required and must be an object' }, origin);
        return true;
      }
      const bindingObj = bindingRaw as Record<string, unknown>;
      const kind = typeof bindingObj['kind'] === 'string' ? bindingObj['kind'] : '';
      if (!(KB_BINDING_KINDS as readonly string[]).includes(kind)) {
        sendJson(res, 400, { error: `binding.kind must be one of: ${KB_BINDING_KINDS.join(', ')}` }, origin);
        return true;
      }
      let binding: KbBinding;
      if (kind === 'unique') {
        binding = { kind: 'unique' };
      } else {
        const ref = typeof bindingObj['ref'] === 'string' ? bindingObj['ref'].trim() : '';
        if (!ref) {
          sendJson(res, 400, { error: `binding.ref is required for binding.kind "${kind}"` }, origin);
          return true;
        }
        if (kind === 'flow') {
          const flowIds = listFlowIds(ctx.forgeRoot);
          if (!flowIds.includes(ref)) {
            sendJson(res, 400, { error: `binding.ref "${ref}" is not a registered flow id` }, origin);
            return true;
          }

          // R1-06: an optional band scope, meaningful only on a flow binding.
          // Reject an unknown band up front, naming the flow's real band
          // vocabulary — mirrors the ref-existence check just above.
          const bandRaw = bindingObj['band'];
          if (bandRaw !== undefined && bandRaw !== null) {
            if (typeof bandRaw !== 'string' || bandRaw.length === 0) {
              sendJson(res, 400, { error: 'binding.band must be a non-empty string when present' }, origin);
              return true;
            }
            const realBands = listFlowBandIds(ctx.forgeRoot, ref);
            if (!realBands.includes(bandRaw)) {
              sendJson(
                res,
                400,
                { error: `binding.band "${bandRaw}" is not one of flow "${ref}"'s real bands: ${realBands.join(', ')}` },
                origin,
              );
              return true;
            }
            binding = { kind: 'flow', ref, band: bandRaw };
          } else {
            binding = { kind: 'flow', ref };
          }
        } else {
          const projectsDir = resolveProjectsDir(ctx.forgeRoot, loadConfig(defaultConfigPath(ctx.forgeRoot)));
          const projectIds = discoverProjects(projectsDir, ctx.forgeRoot).map((p) => p.id);
          if (!projectIds.includes(ref)) {
            sendJson(res, 400, { error: `binding.ref "${ref}" is not a discovered project id` }, origin);
            return true;
          }
          binding = { kind: 'project', ref };
        }
      }

      // 4b. Default the description from the binding when omitted (see the
      // knowledge-22 note above) — binding is fully validated by here.
      const desc = descInput !== ''
        ? descInput
        : binding.kind === 'project'
          ? `Project knowledge base for ${binding.ref}.`
          : binding.kind === 'flow'
            ? `Flow knowledge base for ${binding.ref}${'band' in binding && binding.band ? ` (band ${binding.band})` : ''}.`
            : `Knowledge base "${name}".`;

      // 5. Containment: `brain/` is the fixed, forgeRoot-derived root and `id`
      // is its own segment (never folded into the root — see the CONTRACT
      // section of ./studio-path-guard.ts). Replaces a vacuous lexical check.
      const brainBase = resolve(ctx.forgeRoot, 'brain');
      const kbGuard = resolveGuardedPath(brainBase, [id]);
      if (!kbGuard.ok) {
        sendJson(res, 400, { error: 'path traversal detected' }, origin);
        return true;
      }
      const kbDir = kbGuard.realPath;

      // 6. Reject if already exists (409). `exists` is lstat-based, so a
      // DANGLING symlink occupying the slot is a 400 from the guard above
      // rather than the EEXIST-500 the old `existsSync` produced — and can
      // never become a create-through-the-link.
      if (kbGuard.exists) {
        sendJson(res, 409, { error: `kb already exists: ${id}` }, origin);
        return true;
      }
      // 6b. W7-B2 (knowledge-V01): the id must be unique across BOTH
      // containment roots — brain/<id> (checked above) AND the central
      // per-project root brain/projects/<id> (SPEC §4). Without this, a new
      // KB named after an already-onboarded project scaffolded a second,
      // empty kb.yaml at brain/<id> that the resolver (roots tried in order
      // [brain/, brain/projects/]) then resolved FIRST — silently shadowing
      // the project's real central brain everywhere.
      if (tryGetKbBackend(ctx.forgeRoot, id) !== null) {
        sendJson(res, 409, { error: `kb already exists: ${id} (its brain lives at brain/projects/${id})` }, origin);
        return true;
      }

      // 7. Scaffold: mkdir brain/<id>/ + brain/<id>/themes/ + brain/<id>/_raw/
      mkdirSync(join(kbDir, 'themes'), { recursive: true });
      mkdirSync(join(kbDir, '_raw'), { recursive: true });

      // 8. Write brain/<id>/kb.yaml via the canonical serializer (leaves
      // `processes` absent — the KB resolves every obligation to its default
      // via resolveKbProcesses until an operator opts into an override).
      // forge-3oq: stamp `origin: 'studio'` on every KB created through this
      // route — mirrors the flow write path's `origin: existing?.origin ??
      // 'studio'` stamp (apps/forge/bridge-studio-writes.ts). Never 'seed' — that
      // token is reserved for the two shipped OOTB brains, committed by
      // hand, so an operator-created KB can never claim OOTB provenance.
      const kbYamlPath = join(kbDir, 'kb.yaml');
      writeFileSync(kbYamlPath, serializeKbDescriptor({ id, name, binding, desc, path: kbYamlPath, origin: 'studio' }), 'utf8');

      // 9. Verify loadKbDescriptor can round-trip it
      loadKbDescriptor(kbYamlPath);

      // 10. R1-06-F2: hand off to a project-brain seeding session — mirrors
      // POST /api/project-brain/start's `{ ok: true, sessionId }` contract
      // (apps/forge/ui-bridge.ts:3797-3826) plus its status.json write, so the new,
      // still-empty KB gets a REAL agentic seeding pass through the SAME
      // shell (GET /api/studio/sessions/project-brain/:sessionId) rather
      // than a separate, competing seed path (T1 ruling Q3 removed the old
      // POST .../bootstrap route for exactly this reason). The session
      // carries the created KB's OWN descriptor (kb_id/kb_binding) so a
      // flow/band-scoped KB seeds against its real scope, not a re-derived
      // `{kind:'project'}` guess (T1 ruling Q4).
      //
      // Session-dir anchor: a project binding nests the session under its
      // own (real, discovered) project dir — the established architect/
      // instructions/demo-builder shape, and a real project so it is a
      // legitimate discovered project, not a phantom. Every other binding kind
      // has no natural project home; anchoring it under the bare KB id created a
      // top-level `projects/<kbId>/` dir that `discoverProjects` surfaced as a
      // PHANTOM project (MAJOR 2). It nests under a dot-prefixed anchor instead,
      // which `discoverProjects` filters out while the runner still finds its
      // status there (via the anchored `projectRoot`).
      const projectsRoot = resolveProjectsDir(ctx.forgeRoot, loadConfig(defaultConfigPath(ctx.forgeRoot)));
      const sessionProject = binding.kind === 'project' ? binding.ref : `${KB_SEEDING_ANCHOR_PREFIX}${id}`;
      // The write itself lives in `bridge-studio-kbs.ts`. That module used to
      // own this package's IMPORT of `@forge/sessions`; since ruling 99 there
      // is no such import anywhere in the package — the guarded writer arrives
      // as a port the assembly supplies, so the KB surface has ZERO edges to
      // sessions rather than one shared one.
      const sessionId = mintProjectBrainSeedingSession(projectsRoot, ctx.logsRoot, sessionProject, id, binding, sessionStatusIo.write);

      // W7-B2 (knowledge-23): `project` (the seeding session's anchor) rides
      // along so the create form can LINK the operator to the session it
      // just spawned instead of silently discarding the sessionId.
      sendJson(res, 200, { ok: true, id, sessionId, project: sessionProject }, origin);
    } catch (err) {
      sendJson(res, 500, { error: sanitizeError(err) }, origin);
    }
    return true;
  }

  return false;
  };
}
