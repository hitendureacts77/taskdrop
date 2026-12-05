import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  permissionsSheetBlocksWalkthrough,
  permissionsToAsk,
  shouldShowPermissionsSheet,
} from './permissionsAsk.ts';

test('only undecided permissions are asked, in order', () => {
  assert.deepEqual(permissionsToAsk({ location: 'ask', microphone: 'ask', notifications: 'ask' }), ['location', 'microphone', 'notifications']);
  assert.deepEqual(permissionsToAsk({ location: 'granted', microphone: 'ask', notifications: 'ask' }), ['microphone', 'notifications']);
});

test('granted, blocked and unsupported are skipped', () => {
  assert.deepEqual(permissionsToAsk({ location: 'denied', microphone: 'unsupported', notifications: 'granted' }), []);
  assert.deepEqual(permissionsToAsk({}), []);
});

test('the sheet shows once, for a guest or a signed-in person, only with something to ask', () => {
  assert.equal(shouldShowPermissionsSheet({ entered: true, asked: false, toAsk: ['location'] }), true);
  assert.equal(shouldShowPermissionsSheet({ entered: false, asked: false, toAsk: ['location'] }), false);
  assert.equal(shouldShowPermissionsSheet({ entered: true, asked: true, toAsk: ['location'] }), false);
  assert.equal(shouldShowPermissionsSheet({ entered: true, asked: null, toAsk: ['location'] }), false);
  assert.equal(shouldShowPermissionsSheet({ entered: true, asked: false, toAsk: [] }), false);
});

test('the walkthrough waits only while the sheet may show', () => {
  assert.equal(permissionsSheetBlocksWalkthrough({ asked: null, toAsk: null }), true);
  assert.equal(permissionsSheetBlocksWalkthrough({ asked: false, toAsk: ['microphone'] }), true);
  assert.equal(permissionsSheetBlocksWalkthrough({ asked: true, toAsk: ['microphone'] }), false);
  assert.equal(permissionsSheetBlocksWalkthrough({ asked: false, toAsk: [] }), false);
});
