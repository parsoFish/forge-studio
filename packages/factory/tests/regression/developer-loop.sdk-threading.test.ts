/**
 * commit a7b268d84 — an unavailable runtime.sdk value reached getAdapter. It now stops one step earlier, at resolution, with a named error.
 *
 * SDK-threading regression (WS-C / C1, SPEC §1).
 *
 * `deriveAgentSpec` now carries the SKILL.md `runtime.sdk` through to the
 * PhaseAgentSpec, and the dev-loop resolves it through `resolveSdkId` before
 * spawning. This test pins the two ends of that thread:
 *
 *   1. Stock SKILL.md defs (developer-ralph / developer-unifier) carry
 *      `sdk: 'claude'` and resolve to the live 'claude' adapter.
 *   2. A def declaring a `runtime.sdk` nothing is registered under throws at
 *      `resolveSdkId`, naming the sdk — never a silent switch to `claude`.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { dirname, join, resolve } from 'node:path';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';

import { deriveAgentSpec } from '@forge/agents';
import { resolveSdkId } from '@forge/agents';

const __dirname = dirname(fileURLToPath(import.meta.url));
const FORGE_ROOT = resolve(__dirname, '..', '..', '..', '..');

/** Write a minimal studio SKILL.md into a tmp dir and return its absolute path. */
function writeTmpSkill(dir: string, frontmatter: string): string {
  const skillDir = mkdtempSync(join(dir, 'skill-'));
  const skillPath = join(skillDir, 'SKILL.md');
  writeFileSync(skillPath, `---\n${frontmatter}\n---\n\n# Body\n`);
  return skillPath;
}

function fixtureFrontmatter(sdk: string): string {
  return `name: sdk-threading-test
description: A test agent.
phase: developer-loop
surface: unattended
purpose: Test sdk threading.
composition:
  skills: []
  tools: []
  mcps: []
  guards: []
brainAccess: advisory
interactivity: Fully autonomous.
allowed-tools: [Read, Write, Edit, Bash]
disallowed-tools: [NotebookEdit]
budgets: {}
runtime:
  sdk: ${sdk}
  strategy: fixed
  model: claude-sonnet-4-6`;
}

// ---------------------------------------------------------------------------
// 1. Stock SKILL.md → sdk: 'claude', resolves to the live adapter
// ---------------------------------------------------------------------------

test('stock developer-ralph SKILL.md carries sdk:claude and resolves to claude', () => {
  const spec = deriveAgentSpec('skills/developer-ralph/SKILL.md', FORGE_ROOT);
  assert.equal(spec.sdk, 'claude', 'derived spec carries runtime.sdk');
  assert.equal(resolveSdkId(spec.sdk), 'claude', 'resolves to the live claude adapter');
});

// ---------------------------------------------------------------------------
// 2. A runtime.sdk nothing is registered under stops at resolution, by name.
// ---------------------------------------------------------------------------

test('a def with an unregistered runtime.sdk throws at resolution, naming the sdk', () => {
  const dir = mkdtempSync(join(tmpdir(), 'sdk-threading-'));
  try {
    const skillPath = writeTmpSkill(dir, fixtureFrontmatter('gemini'));
    const spec = deriveAgentSpec(skillPath, '/');
    assert.equal(spec.sdk, 'gemini', 'derived spec carries the requested sdk verbatim');
    assert.throws(() => resolveSdkId(spec.sdk), /"gemini"/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('an unset runtime.sdk path resolves to claude', () => {
  assert.equal(resolveSdkId(undefined), 'claude');
});
