import assert from 'node:assert/strict';
import test from 'node:test';
import { shareAppCheckLookup } from './shareAppCheckLookup.ts';

test('concurrent web requests share one lookup but completed tokens are never cached', async () => {
  let calls = 0;
  const lookup = shareAppCheckLookup(async () => ++calls);
  assert.deepEqual(await Promise.all([lookup(), lookup(), lookup()]), [1, 1, 1]);
  assert.equal(await lookup(), 2);
});

for (const code of ['appCheck/initial-throttle', 'appCheck/throttled']) {
  test(code + ' keeps the first failure visible and limits calls during a 403', async () => {
    let now = 100;
    let calls = 0;
    const lookup = shareAppCheckLookup(async () => {
      if (++calls === 1) throw { code, customData: { httpStatus: 403 } };
      return 'fresh';
    }, () => now);
    await assert.rejects(lookup(), { code });
    now += 59_999;
    assert.equal(await lookup(), null);
    assert.equal(calls, 1);
    now++;
    assert.equal(await lookup(), 'fresh');
  });
}

test('other errors leave the SDK in control of the next attempt', async () => {
  let calls = 0;
  const lookup = shareAppCheckLookup(async () => {
    if (++calls === 1) throw { code: 'appCheck/throttled', customData: { httpStatus: 500 } };
    return 'fresh';
  });
  await assert.rejects(lookup());
  assert.equal(await lookup(), 'fresh');
});
