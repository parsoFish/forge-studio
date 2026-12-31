/**
 * W7-B2 pinned render tests — `KbActionGroupView` (the ONE action group on
 * the KB health tab, knowledge-05/19/32). Pure-view render pins via
 * renderToStaticMarkup, same technique as kb-drain-panel-render.test.ts.
 */

import { test, expect } from 'vitest';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

import { KbActionGroupView, type KbActionGroupViewProps } from '@/components/studio/knowledge/KbActionGroup';

function baseProps(overrides: Partial<KbActionGroupViewProps> = {}): KbActionGroupViewProps {
  return {
    kbId: 'forge-dev',
    activeJob: null,
    activeJobReason: null,
    drainState: 'idle',
    busy: null,
    actionResult: null,
    actionError: null,
    onDrain: () => {},
    onRefreshIndex: () => {},
    ...overrides,
  };
}

function render(overrides: Partial<KbActionGroupViewProps> = {}): string {
  return renderToStaticMarkup(React.createElement(KbActionGroupView, baseProps(overrides)));
}

function tagContaining(html: string, marker: string): string {
  const idx = html.indexOf(marker);
  if (idx === -1) return '';
  const start = html.lastIndexOf('<', idx);
  const end = html.indexOf('>', idx);
  if (start === -1 || end === -1) return '';
  return html.slice(start, end + 1);
}

const ACTIONS = ['drain-to-green', 'kb-index'];

test('idle: both actions render, ENABLED, each with an explanation line (knowledge-32)', () => {
  const html = render();
  expect(html).toContain('data-component="kb-action-group"');
  expect(html).toContain('data-active-job="none"');
  for (const a of ACTIONS) {
    const tag = tagContaining(html, `data-action="${a}"`);
    expect(tag, a).not.toBe('');
    expect(tag, a).not.toContain('disabled');
  }
  expect(html).toContain('round by round');
  expect(html).toContain('category-index links');
  // The doors that went with the cull stay gone.
  for (const gone of ['kb-maintain-session', 'start-kb-cleanup', 'kb-delete']) {
    expect(html, gone).not.toContain(`data-action="${gone}"`);
  }
});

test('a server-reported active job disables EVERY action and shows its reason (knowledge-05)', () => {
  const html = render({
    activeJob: { kind: 'drain', runId: 'forge-dev-drain-x' },
    activeJobReason: 'a drain-to-green run is active for this kb (forge-dev-drain-x) — wait for it to finish or cancel it',
  });
  expect(html).toContain('data-active-job="drain"');
  expect(html).toContain('data-component="kb-action-gate-reason"');
  expect(html).toContain('forge-dev-drain-x');
  for (const a of ACTIONS) {
    expect(tagContaining(html, `data-action="${a}"`), a).toContain('disabled');
  }
});

test('a LOCALLY-observed running drain gates instantly, before any server poll (knowledge-05)', () => {
  const html = render({ drainState: 'running' });
  expect(html).toContain('data-active-job="drain"');
  for (const a of ACTIONS) {
    expect(tagContaining(html, `data-action="${a}"`), a).toContain('disabled');
  }
});

test('an action outcome STAYS on screen in the persistent result line (knowledge-19)', () => {
  const html = render({ actionResult: 'index: this KB 2 fix(es) applied, 0 remaining' });
  expect(tagContaining(html, 'data-component="kb-action-result"')).not.toBe('');
  expect(html).toContain('index: this KB 2 fix(es) applied, 0 remaining');
});

test('an action error renders in the persistent result line', () => {
  const html = render({ actionError: 'a drain-to-green run is active for this kb (x) — wait for it to finish or cancel it' });
  expect(tagContaining(html, 'data-component="kb-action-result"')).not.toBe('');
  expect(html).toContain('wait for it to finish');
});
