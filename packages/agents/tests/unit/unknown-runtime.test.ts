/**
 * An agent never runs on a runtime its definition did not name: `runAgent`
 * refuses an unregistered `runtime.sdk` before any spawn: one-shot, one-shot under
 * a phase that owns the lifecycle, and the invocation path.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { runAgent } from '../../run-agent.ts';
import { loadAgentDefinition } from '../../studio/agent-registry.ts';
import type { StreamQueryFn } from '../../pinned-sdk-query.ts';

for (const [strategy, lifecycle] of [['one-shot', 'self'], ['one-shot', 'caller'], [undefined, 'self']] as const) {
  test(`runAgent (loopStrategy ${strategy ?? 'unset'}, lifecycle ${lifecycle}) refuses runtime.sdk "gemini" by name and spawns nothing`, async () => {
    const root = mkdtempSync(join(tmpdir(), 'unknown-runtime-'));
    try {
      const dir = join(root, 'skills', 'other-runtime');
      mkdirSync(dir, { recursive: true });
      writeFileSync(join(dir, 'SKILL.md'), `---
name: other-runtime
description: A test agent.
phase: orchestrator
surface: unattended
purpose: Test.
composition:
  skills: []
  tools: []
  mcps: []
  guards: []
brainAccess: advisory
interactivity: Fully autonomous.
allowed-tools: [Read]
disallowed-tools: []
budgets: { maxTurns: 1, maxBudgetUsd: 1 }
runtime:
  sdk: gemini
  strategy: fixed
  model: claude-haiku-4-5-20251001
${strategy ? `  loopStrategy: ${strategy}\n` : ''}---

# Body
`);
      let spawned = 0;
      const queryFn = (() => {
        spawned += 1;
        return (async function* () {
          yield { type: 'result', subtype: 'success', total_cost_usd: 0, usage: { input_tokens: 0, output_tokens: 0 } };
        })();
      }) as unknown as StreamQueryFn;
      await assert.rejects(
        runAgent(loadAgentDefinition(join(dir, 'SKILL.md')), {
          workdir: root, forgeRoot: root, logsRoot: join(root, '_logs'), runId: 'RUN-unknown-runtime', prompt: 'x', lifecycle, queryFn,
        } as never),
        /unknown runtime "gemini"/,
      );
      assert.equal(spawned, 0, 'nothing was spawned');
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
}
