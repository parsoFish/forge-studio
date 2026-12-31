/**
 * A builder save that changes nothing must leave the agent's SKILL.md
 * byte-identical, on every agent forge ships.
 *
 * Kills: a frontmatter key left in a SKILL.md that the loader no longer knows.
 * The projected data then differs from the file, and the save rewrites the whole
 * block: comments gone, key order lost, and the prompt built from it changed.
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import type { AgentDefinition } from '@forge/contracts';
import { listAgentDefinitions } from '@forge/agents';
import { skillRoots } from '@forge/kernel';
import { startBridge } from '../../ui-bridge.ts';
import { BLANK_STATE, buildAgentPutBody } from '../../../studio/lib/agent-authoring-view.ts';

const REPO_ROOT = fileURLToPath(new URL('../../../../', import.meta.url));

/** Every agent the roster offers for editing: the platform's own and the package-owned ones. */
const SHIPPED = listAgentDefinitions(skillRoots(REPO_ROOT))
  .map(({ slug, path }) => ({ slug, dir: dirname(path) }));

/** The two that declare `fanout:` also carry frontmatter comments, which only a byte-preserving save keeps. */
const COMMENTED = new Set(['developer-ralph', 'docs-writer']);

let forgeRoot: string;
let bridge: Awaited<ReturnType<typeof startBridge>>;

before(async () => {
  forgeRoot = mkdtempSync(join(tmpdir(), 'agent-save-unchanged-'));
  // Package-owned agents are read-only in place, so all are seeded under skills/.
  for (const { slug, dir } of SHIPPED) cpSync(dir, join(forgeRoot, 'skills', slug), { recursive: true });
  for (const dir of ['studio', join('_queue', 'done'), '_logs']) mkdirSync(join(forgeRoot, dir), { recursive: true });
  bridge = await startBridge({ forgeRoot, port: 0 });
});

after(async () => {
  await bridge.close();
  rmSync(forgeRoot, { recursive: true, force: true });
});

test('the roster forge ships is not empty and holds both agents that carry frontmatter comments', () => {
  assert.deepEqual(SHIPPED.map(({ slug }) => slug).filter((slug) => COMMENTED.has(slug)).sort(), [...COMMENTED].sort());
});

for (const { slug } of SHIPPED) {
  test(`a builder save of ${slug} with nothing changed leaves SKILL.md byte-identical`, async () => {
    const path = join(forgeRoot, 'skills', slug, 'SKILL.md');
    const original = readFileSync(path, 'utf8');
    if (COMMENTED.has(slug)) assert.match(original.split('\n---\n')[0], /^#/m, 'the frontmatter must carry a comment, or a re-serialize would not show');

    const roster = (await (await fetch(`${bridge.url}/api/studio/agents`)).json()) as { agents: AgentDefinition[] };
    const served = roster.agents.find((a) => a.slug === slug);
    assert.ok(served, `${slug} must be served by the roster route`);
    const body = buildAgentPutBody({
      ...BLANK_STATE,
      slug,
      name: served.name,
      purpose: served.purpose,
      ...served.composition,
      process: served.body,
      interactivity: served.interactivity,
      runtime: { ...served.runtime, model: served.runtime.model ?? null, range: served.runtime.range ?? [] },
      materials: served.materials ?? [],
      allowedTools: served.allowedTools,
      disallowedTools: served.disallowedTools,
    }, { create: false });

    const res = await fetch(`${bridge.url}/api/studio/agents/${slug}`, {
      method: 'PUT',
      headers: { 'content-type': 'application/json', 'x-forge-csrf': '1' },
      body: JSON.stringify(body),
    });
    assert.equal(res.status, 200, await res.text());
    assert.equal(readFileSync(path, 'utf8'), original);
  });
}
