/**
 * yaml-preview-render.test.ts — the Definition Preview
 * (`components/studio/agent-builder/YamlPreview.tsx`) prints one object,
 * `buildAgentPreviewModel`'s output: what Save sends (`buildAgentPutBody`) plus
 * the SKILL.md fields the builder shows and never sends. The preview once kept
 * its own list of fields and drifted from the save, so the first test compares
 * the printed text with the save body itself and names no field.
 */
import { test, expect } from 'vitest';
import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

import { YamlPreview } from '@/components/studio/agent-builder/YamlPreview';
import { buildAgentPreviewModel, buildAgentPutBody, type AgentBuilderState } from '@/lib/agent-authoring-view';

function fullState(): AgentBuilderState {
  return {
    slug: 'contract-check',
    name: 'Contract Check',
    purpose: 'Declare the onboard-preflight band guard.',
    skills: ['demo'],
    tools: ['git'],
    mcps: [],
    guards: ['event-log', 'onboard-preflight'],
    hooks: ['notify'],
    process: 'First line.\nSecond line with <b>markup</b> & "quotes".',
    interactivity: 'Never runs on the flow path.',
    runtime: { sdk: 'claude', strategy: 'fixed', model: 'claude-haiku-4-5-20251001', range: [] },
    brainAccess: 'advisory',
    materials: ['images'],
    allowedTools: ['Read'],
    disallowedTools: ['Bash', 'Task'],
    phase: 'contract-check-phase',
    costCeilingEnforceable: false,
    fanout: { drivingArtifact: 'work-items', concurrencyCap: 3 },
    description: 'Reusable contract-check guard for onboarding flows.',
    library: true,
    surface: 'flow-node',
    budgets: { maxBudgetUsd: 12.5, maxTurns: 40 },
  };
}

/** The object the operator reads: the text of the block, parsed back. */
function shown(state: AgentBuilderState): Record<string, unknown> {
  const html = renderToStaticMarkup(React.createElement(YamlPreview, { definition: buildAgentPreviewModel(state) }));
  const pre = /data-component="yaml-preview"[\s\S]*<pre[^>]*>([\s\S]*)<\/pre>/.exec(html)?.[1] ?? '';
  return JSON.parse(pre.replace(/&quot;/g, '"').replace(/&#x27;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&'));
}

test('the preview shows exactly what Save sends, every field and value', () => {
  const state = fullState();
  const sent = JSON.parse(JSON.stringify(buildAgentPutBody(state, { create: false })));
  expect(Object.keys(sent).length).toBeGreaterThan(5);
  expect(shown(state)).toMatchObject(sent);
});

test('the preview also shows the declared fields Save leaves as they are on disk', () => {
  const { slug, phase, description, library, surface, fanout, budgets } = fullState();
  expect(shown(fullState())).toMatchObject({ slug, phase, description, library, surface, fanout, budgets });
});

test('a field the agent does not declare is not in the preview', () => {
  const keys = Object.keys(shown({
    ...fullState(), phase: '', description: '', surface: '', library: undefined, fanout: undefined, budgets: undefined,
  }));
  for (const key of ['phase', 'description', 'surface', 'library', 'fanout', 'budgets']) expect(keys).not.toContain(key);
});
