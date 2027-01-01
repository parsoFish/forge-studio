/**
 * An agent definition declares no upload kinds: a standalone run takes a
 * project, inputs and a cost ceiling, and nothing else. A `materials:` line
 * left in an older file is an unknown key like any other: whatever its shape
 * it loads, reaches no capability, and goes when the file is next rewritten.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { buildStandaloneRunPrompt } from '../../agent-dispatch.ts';
import { loadAgentDefinition } from '../../studio/agent-registry.ts';
import { agentCapabilityDescriptor } from '../../studio/derive.ts';
import { serializeAgentDefinition } from '../../studio/skill-md-fidelity.ts';
import { validateAgent } from '../../studio/validate-agent.ts';

for (const line of ['materials: [images]', 'materials: [holograms]', 'materials: images']) {
  test(`a leftover "${line}" line is ignored: it loads, lints clean, grants nothing and is not written back`, () => {
    const root = mkdtempSync(join(tmpdir(), 'no-materials-'));
    try {
      const dir = join(root, 'skills', 'no-materials');
      mkdirSync(dir, { recursive: true });
      const path = join(dir, 'SKILL.md');
      writeFileSync(path, `---
name: no-materials
description: A test agent.
phase: orchestrator
surface: unattended
purpose: Test.
composition:
  skills: []
  tools: []
  mcps: []
  guards: []
runtime:
  strategy: fixed
  model: claude-haiku-4-5-20251001
${line}
interactivity: Fully autonomous.
allowed-tools: [Read]
disallowed-tools: []
budgets: { maxTurns: 1, maxBudgetUsd: 1 }
---

# Body
`);
      const def = loadAgentDefinition(path);
      assert.equal('materials' in def, false, 'the key is not part of the definition');
      assert.equal('materials' in agentCapabilityDescriptor(def), false, 'the capability descriptor lists no upload kinds');
      assert.deepEqual(validateAgent(def).filter((f) => f.check.startsWith('materials')), []);
      assert.doesNotMatch(buildStandaloneRunPrompt(def, {}), /materials/i);
      assert.doesNotMatch(serializeAgentDefinition({ ...def, description: 'Edited.' }), /^materials:/m);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
}
