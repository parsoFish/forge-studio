/**
 * The flow builder's trigger chips: its only view of what a flow fires once
 * its pull request merges. A chip per declared row, and none invented.
 */
import { test, expect } from 'vitest';
import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

import { FlowHeader, type FlowHeaderState } from '@/components/studio/flow-builder/FlowHeader';

function render(triggers: FlowHeaderState['triggers']): string {
  return renderToStaticMarkup(
    React.createElement(FlowHeader, {
      flowId: 'story-flow',
      state: { name: 'Story Flow', goal: 'Ship it.', project: '', kb: '', triggers },
      onChange: () => {},
      onSave: async () => ({ ok: true as const }),
      flows: [],
      onFlowSelect: () => {},
    }),
  );
}

test('a declared trigger renders one chip naming its kind and its target, with a remove control', () => {
  const html = render([{ on: 'merged', target: { kind: 'agent', ref: 'reflector' } }]);
  expect(html.match(/data-trigger-chip=/g)).toHaveLength(1);
  expect(html).toContain('data-trigger-chip="reflector"');
  expect(html).toContain('data-trigger-kind="merged"');
  expect(html).toContain('aria-label="Remove trigger to reflector"');
});

test('a flow that declares no trigger renders no chip', () => {
  expect(render([])).not.toContain('data-trigger-chip');
});
