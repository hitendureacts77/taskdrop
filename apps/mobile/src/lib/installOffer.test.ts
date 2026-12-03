import { test } from 'node:test';
import assert from 'node:assert/strict';
import { showInstallOffer } from './installOffer.ts';

test('D15: Install shows only when the browser offers it, never on Android web or inside the installed app', () => {
  assert.equal(showInstallOffer({ promptReady: true, androidWeb: false, standalone: false }), true);
  assert.equal(showInstallOffer({ promptReady: false, androidWeb: false, standalone: false }), false, 'no beforeinstallprompt');
  assert.equal(showInstallOffer({ promptReady: true, androidWeb: true, standalone: false }), false, 'Android keeps Get the app');
  assert.equal(showInstallOffer({ promptReady: true, androidWeb: false, standalone: true }), false, 'already installed');
});
