// @vitest-environment jsdom
/**
 * Home, Monitor and `/agents` read the agent-run history in ONE request. When it fails, each page says so with the shared
 * failure state and a Retry, never an empty ledger that reads as "nothing has ever run" (A1-09).
 * The real pages are mounted; only the network is faked.
 */
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import * as React from 'react';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push() {}, replace() {}, refresh() {}, back() {}, forward() {}, prefetch() {} }),
  usePathname: () => '/', useSearchParams: () => new URLSearchParams(), useParams: () => ({}),
}));

import HomePage from '@/app/page';
import MonitorPage from '@/app/monitor/page';
import AgentsPage from '@/app/agents/page';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const RUN = {
  id: 'run-read', when: '2026-01-01T00:00:00Z', what: 'a run that was read', agents: ['a0'], status: 'complete',
  costUsd: 1, href: '/agents/a0/run/run-read', linkKind: 'standalone',
};
const AGENTS = ['a0', 'a1', 'a2'].map((id) => ({ id, name: id, purpose: 'p', skills: [], tools: [], mcps: [], guards: [], hooks: [] }));
const EMPTY = { ok: true, projects: [], kbs: [], runs: [], attention: [], sessions: [], pending: [] };

let recentFails: boolean;
let recentUrls: string[];
let host: HTMLElement;
let root: Root;

function fakeFetch(input: unknown): Promise<Response> {
  const path = String(input).replace(/^https?:\/\/[^/]+/, '');
  const json = (status: number, body: unknown) => Promise.resolve(new Response(JSON.stringify(body), { status }));
  if (path.startsWith('/api/agents/runs/recent')) {
    recentUrls.push(path);
    return recentFails ? json(500, { error: 'log directory unreadable' }) : json(200, { ok: true, rows: [RUN] });
  }
  if (path === '/api/studio/agents') return json(200, { agents: AGENTS });
  if (path === '/api/studio/flows') return json(200, { flows: [{ id: 'f', name: 'f', nodes: [], edges: [] }] });
  return json(200, EMPTY);
}
class QuietSocket { addEventListener() {} removeEventListener() {} close() {} send() {} }

const settle = async () => {
  for (let i = 0; i < 12; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
};
const open = async (Page: React.ComponentType) => {
  await act(async () => root.render(React.createElement(Page)));
  await settle();
};
const press = async (selector: string) => {
  await act(async () => host.querySelector<HTMLButtonElement>(selector)!.click());
  await settle();
};

beforeEach(() => {
  recentFails = false;
  recentUrls = [];
  vi.stubGlobal('fetch', fakeFetch);
  vi.stubGlobal('WebSocket', QuietSocket);
  vi.stubGlobal('EventSource', QuietSocket);
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

describe.each([
  { name: 'Home', Page: HomePage, section: '[data-section="activity"]', url: '/api/agents/runs/recent?limit=20&kind=standalone' },
  { name: 'Monitor', Page: MonitorPage, section: '[data-section="activity"]', url: '/api/agents/runs/recent?limit=20&kind=standalone' },
  { name: '/agents', Page: AgentsPage, section: '[data-section="recent-agent-runs"]', url: '/api/agents/runs/recent?limit=20' },
])('$name', ({ Page, section, url }) => {
  test('a failed read shows the shared failure state with the bridge\'s own reason; Retry reads again and clears it', async () => {
    recentFails = true;
    await open(Page);
    const error = host.querySelector(`${section} [data-component="fetch-error"]`);
    expect(error?.getAttribute('data-fetch-http-status')).toBe('500');
    expect(error?.textContent).toContain('log directory unreadable');

    recentFails = false;
    await press(`${section} [data-action="retry-fetch"]`);
    expect(host.querySelector('[data-component="fetch-error"]')).toBeNull();
    expect(host.querySelector(section)?.textContent).toContain('a run that was read');
  });

  test('a read that succeeds is one request for the whole roster and shows no failure', async () => {
    await open(Page);
    expect(recentUrls).toEqual([url]);
    expect(host.querySelector('[data-component="fetch-error"]')).toBeNull();
    expect(host.querySelector(section)?.textContent).toContain('a run that was read');
  });
});

test('/agents: View all runs reads again under the expanded bound', async () => {
  await open(AgentsPage);
  await press('[data-action="recent-runs-show-all"]');
  expect(recentUrls).toEqual(['/api/agents/runs/recent?limit=20', '/api/agents/runs/recent?limit=100']);
});
