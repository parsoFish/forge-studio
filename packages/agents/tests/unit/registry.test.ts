/**
 * Registry gate: an id nothing is registered under is not available. The
 * registered set itself is pinned in `packages/agents/tests/contract/conformance.test.ts`.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { isSdkAvailable } from '../../_adapters/registry.ts';

test('an unregistered id is not available (boolean gate, no throw)', () => {
  for (const id of ['no-such-sdk', 'gemini', 'aider', 'example']) {
    assert.equal(isSdkAvailable(id), false, id);
  }
});
