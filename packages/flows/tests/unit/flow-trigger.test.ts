import { test } from 'node:test';
import assert from 'node:assert/strict';

import { fireFlowTriggers, type FlowTriggerEvent } from '../../flow-trigger.ts';
import type { FlowTrigger } from '@forge/contracts';

function flow(triggers: FlowTrigger[]): { id: string; triggers: FlowTrigger[] } {
  return { id: 'forge-develop', triggers };
}

function t(on: string, ref: string): FlowTrigger {
  return { on, target: { kind: 'flow', ref } };
}

test('fires only the triggers whose `on` matches the event', async () => {
  const dispatched: Array<{ ref: string; event: FlowTriggerEvent }> = [];
  const fired = await fireFlowTriggers(
    flow([t('merged', 'retro-flow'), t('flow-complete', 'other-flow')]),
    'merged',
    { dispatch: (tr, event) => { dispatched.push({ ref: tr.target.ref, event }); } },
  );

  assert.deepEqual(fired, [t('merged', 'retro-flow')]);
  assert.deepEqual(dispatched, [{ ref: 'retro-flow', event: 'merged' }]);
});

test('no matching trigger → dispatch never called, returns []', async () => {
  let called = false;
  const fired = await fireFlowTriggers(
    flow([t('flow-complete', 'other-flow')]),
    'merged',
    { dispatch: () => { called = true; } },
  );
  assert.equal(called, false);
  assert.deepEqual(fired, []);
});

test('empty triggers → returns [] (the common case)', async () => {
  const fired = await fireFlowTriggers(flow([]), 'merged', { dispatch: () => {} });
  assert.deepEqual(fired, []);
});

test('dispatches every matching trigger in declaration order and awaits async dispatch', async () => {
  const order: string[] = [];
  const fired = await fireFlowTriggers(
    flow([t('merged', 'a'), t('merged', 'b')]),
    'merged',
    {
      dispatch: async (tr) => {
        await Promise.resolve();
        order.push(tr.target.ref);
      },
    },
  );
  assert.deepEqual(order, ['a', 'b']);
  assert.equal(fired.length, 2);
});

test('onFire observability hook runs before each dispatch', async () => {
  const seen: string[] = [];
  await fireFlowTriggers(
    flow([t('merged', 'retro-flow')]),
    'merged',
    {
      onFire: (tr) => { seen.push(`fire:${tr.target.ref}`); },
      dispatch: (tr) => { seen.push(`dispatch:${tr.target.ref}`); },
    },
  );
  assert.deepEqual(seen, ['fire:retro-flow', 'dispatch:retro-flow']);
});

// ---------------------------------------------------------------------------
// D-10 at the firing site: fireFlowTriggers checks each matching trigger's
// `projects:` scope against `eventProject` before it dispatches.
// ---------------------------------------------------------------------------

function scopedTrigger(on: string, ref: string, projects: string[] | undefined): FlowTrigger {
  return { on, target: { kind: 'flow', ref }, ...(projects !== undefined ? { projects } : {}) } as FlowTrigger;
}

test('(RED) [forge-f9g] a scoped on:merged trigger fires when the event project is a declared member', async () => {
  const dispatched: string[] = [];
  const fired = await fireFlowTriggers(
    flow([scopedTrigger('merged', 'reflect', ['a'])]),
    'merged',
    { dispatch: (tr) => { dispatched.push(tr.target.ref); }, eventProject: 'a' },
  );
  assert.deepEqual(dispatched, ['reflect']);
  assert.equal(fired.length, 1);
});

test('(RED) [forge-f9g] a scoped on:merged trigger does NOT fire for an out-of-scope event project, and the skip is observable with a reason', async () => {
  const dispatched: string[] = [];
  const skips: Array<{ ref: string; reason: string }> = [];
  const fired = await fireFlowTriggers(
    flow([scopedTrigger('merged', 'reflect', ['a'])]),
    'merged',
    {
      dispatch: (tr) => { dispatched.push(tr.target.ref); },
      eventProject: 'b',
      onSkip: (tr, reason) => { skips.push({ ref: tr.target.ref, reason }); },
    },
  );
  assert.deepEqual(dispatched, [], 'out-of-scope trigger must not dispatch');
  assert.deepEqual(fired, [], 'out-of-scope trigger must not be pushed onto fired');
  assert.equal(skips.length, 1, 'the skip must be observable via onSkip');
  assert.equal(skips[0].ref, 'reflect');
  assert.ok(skips[0].reason.length > 0, 'the skip must carry a non-empty reason');
});

test('(RED) [forge-f9g] an unresolved event project against a declared scope fails closed (no dispatch)', async () => {
  const dispatched: string[] = [];
  const skips: string[] = [];
  await fireFlowTriggers(
    flow([scopedTrigger('merged', 'reflect', ['a'])]),
    'merged',
    {
      dispatch: (tr) => { dispatched.push(tr.target.ref); },
      eventProject: undefined,
      onSkip: (tr) => { skips.push(tr.target.ref); },
    },
  );
  assert.deepEqual(dispatched, [], 'an unresolved event project must never dispatch a declared scope');
  assert.deepEqual(skips, ['reflect']);
});

test('a caller that omits eventProject is still gated: a declared scope dispatches nothing and reports the skip', async () => {
  const dispatched: string[] = [];
  const skips: Array<{ ref: string; reason: string }> = [];
  // No `eventProject` key at all — not `eventProject: undefined`. The gate does
  // not depend on the caller mentioning the key.
  const fired = await fireFlowTriggers(
    flow([scopedTrigger('merged', 'reflect', ['a'])]),
    'merged',
    {
      dispatch: (tr) => { dispatched.push(tr.target.ref); },
      onSkip: (tr, reason) => { skips.push({ ref: tr.target.ref, reason }); },
    },
  );
  assert.deepEqual(dispatched, [], 'a declared scope must not dispatch when the caller names no event project');
  assert.deepEqual(fired, [], 'the skipped trigger must not be pushed onto fired');
  assert.deepEqual(skips, [
    { ref: 'reflect', reason: 'event project unresolved against declared scope [a]' },
  ]);
});

test('(RED) [forge-f9g] projects: [] never fires regardless of the event project', async () => {
  const dispatched: string[] = [];
  await fireFlowTriggers(
    flow([scopedTrigger('merged', 'reflect', [])]),
    'merged',
    { dispatch: (tr) => { dispatched.push(tr.target.ref); }, eventProject: 'a' },
  );
  assert.deepEqual(dispatched, [], 'projects: [] is a declared scope of nothing — must never dispatch');
});

test('(green-on-arrival) [forge-f9g] no projects: declared → dispatches regardless of eventProject (no-regression control)', async () => {
  const dispatched: string[] = [];
  await fireFlowTriggers(
    flow([scopedTrigger('merged', 'reflect', undefined)]),
    'merged',
    { dispatch: (tr) => { dispatched.push(tr.target.ref); }, eventProject: 'anything' },
  );
  assert.deepEqual(dispatched, ['reflect'], 'an unscoped trigger must dispatch regardless of the event project');
});
