import test from 'node:test';
import assert from 'node:assert/strict';
import { appBannerShown, installCardHidden, setAppBannerShown } from './installBannerState.ts';

test('the install card waits on a phone while the app bar is up, never on a wide screen', () => {
  assert.equal(installCardHidden(true, true), true);
  assert.equal(installCardHidden(true, false), false);
  assert.equal(installCardHidden(false, true), false);
});

test('the bar state is set and read', () => {
  setAppBannerShown(true);
  assert.equal(appBannerShown(), true);
  setAppBannerShown(false);
  assert.equal(appBannerShown(), false);
});
