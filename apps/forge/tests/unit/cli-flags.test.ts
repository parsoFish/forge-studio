/**
 * `flagValueStrict` guards the surviving CLI verbs (`forge cost`, `forge
 * preflight converge`): a flag given with no value must read as absent, never as the name of
 * the flag that follows it.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { flagValue, flagValueStrict } from '../../cli-flags.ts';

test('flagValueStrict: a value that begins with "--" is refused, not returned as the flag value', () => {
  const rest = ['--root', '--json', '--name', 'x'];
  assert.equal(flagValue(rest, 'root'), '--json', 'precondition: the plain lookup does return the next flag');
  assert.equal(flagValueStrict(rest, 'root'), undefined);
});

test('flagValueStrict: a real value is returned, a missing or trailing flag is undefined', () => {
  assert.equal(flagValueStrict(['--name', 'x'], 'name'), 'x');
  assert.equal(flagValueStrict(['--name'], 'name'), undefined);
  assert.equal(flagValueStrict([], 'name'), undefined);
});
