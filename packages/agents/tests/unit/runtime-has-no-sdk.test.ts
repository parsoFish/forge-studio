/**
 * An agent definition names no runtime: there is one (D-01), and nothing reads
 * a `runtime.sdk` key. A definition without the key loads, derives and spawns;
 * a line left over from an older file is an unknown key like any other, so it
 * selects nothing and an unchanged save drops it.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { runAgent } from '../../run-agent.ts';
import { loadAgentDefinition } from '../../studio/agent-registry.ts';
import { agentCapabilityDescriptor, deriveAgentSpec } from '../../studio/derive.ts';
import { serializeAgentDefinition } from '../../studio/skill-md-fidelity.ts';
import type { StreamQueryFn } from '../../pinned-sdk-query.ts';

function writeAgent(root: string, runtimeLines: string): string {
  const dir = join(root, 'skills', 'one-runtime');
  mkdirSync(dir, { recursive: true });
  const path = join(dir, 'SKILL.md');
  writeFileSync(path, `---
name: one-runtime
description: A test agent.
phase: orchestrator
surface: unattended
purpose: Test.
composition:
  skills: []
  tools: []
  mcps: []
  guards: []
interactivity: Fully autonomous.
allowed-tools: [Read]
disallowed-tools: []
budgets: { maxTurns: 1, maxBudgetUsd: 1 }
runtime:
${runtimeLines}
---

# Body
`);
  return path;
}

/** `runAgent` answers "suppressed" under either env var before it reads the injected query. */
function withoutSpawnSuppressionEnv(): () => void {
  const prior = { noSpawn: process.env.FORGE_ARCHITECT_NO_SPAWN, dry: process.env.FORGE_DRY_BRIDGE };
  delete process.env.FORGE_ARCHITECT_NO_SPAWN;
  delete process.env.FORGE_DRY_BRIDGE;
  return () => {
    if (prior.noSpawn !== undefined) process.env.FORGE_ARCHITECT_NO_SPAWN = prior.noSpawn;
    if (prior.dry !== undefined) process.env.FORGE_DRY_BRIDGE = prior.dry;
  };
}

test('a definition with no runtime.sdk loads, derives a spec and saves without one', () => {
  const root = mkdtempSync(join(tmpdir(), 'one-runtime-'));
  try {
    const path = writeAgent(root, '  strategy: fixed\n  model: claude-haiku-4-5-20251001');
    const def = loadAgentDefinition(path);
    assert.deepEqual(Object.keys(def.runtime).filter((k) => def.runtime[k as keyof typeof def.runtime] !== undefined).sort(), ['model', 'strategy']);
    assert.equal('sdk' in deriveAgentSpec('skills/one-runtime/SKILL.md', root), false, 'the derived spec names no runtime');
    assert.equal('runtimeSdks' in agentCapabilityDescriptor(def), false, 'the capability descriptor lists no runtimes');
    assert.doesNotMatch(serializeAgentDefinition(def), /^\s*sdk:/m, 'a save writes no sdk line');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

for (const [strategy, lifecycle] of [['one-shot', 'self'], ['one-shot', 'caller'], [undefined, 'self']] as const) {
  test(`a leftover runtime.sdk line selects nothing: runAgent (loopStrategy ${strategy ?? 'unset'}, lifecycle ${lifecycle}) spawns once on the injected query`, async () => {
    const root = mkdtempSync(join(tmpdir(), 'one-runtime-'));
    const restore = withoutSpawnSuppressionEnv();
    try {
      const path = writeAgent(root, `  sdk: gemini\n  strategy: fixed\n  model: claude-haiku-4-5-20251001${strategy ? `\n  loopStrategy: ${strategy}` : ''}`);
      const def = loadAgentDefinition(path);
      assert.equal('sdk' in def.runtime, false, 'the key is not part of the definition');
      assert.doesNotMatch(serializeAgentDefinition({ ...def, description: 'Edited.' }), /^\s*sdk:/m, 'a save that changes the file drops the line');
      let spawned = 0;
      const queryFn = (() => {
        spawned += 1;
        return (async function* () {
          yield { type: 'result', subtype: 'success', total_cost_usd: 0, usage: { input_tokens: 0, output_tokens: 0 } };
        })();
      }) as unknown as StreamQueryFn;
      const result = await runAgent(def, {
        workdir: root, forgeRoot: root, logsRoot: join(root, '_logs'), runId: 'RUN-one-runtime', prompt: 'x', lifecycle, queryFn,
      } as never);
      assert.equal(result.suppressed, false);
      assert.equal(spawned, 1, 'one spawn, on the one runtime');
    } finally {
      restore();
      rmSync(root, { recursive: true, force: true });
    }
  });
}
