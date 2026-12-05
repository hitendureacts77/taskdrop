import test from 'node:test';
import assert from 'node:assert/strict';
import { ownSide, pickSide, sideOptions } from './mapSides.ts';

test('Hire mode: the switch shows Workers first and Tasks locked (task 1.29)', () => {
  const o = sideOptions(true);
  assert.deepEqual(
    o.map((x) => [x.label, !!x.locked]),
    [
      ['Workers', false],
      ['Tasks', true],
    ],
  );
  assert.equal(ownSide(true), 'people');
});

test('Earn mode: the switch is unchanged, Tasks first and Workers locked', () => {
  const o = sideOptions(false);
  assert.deepEqual(
    o.map((x) => [x.label, !!x.locked]),
    [
      ['Tasks', false],
      ['Workers', true],
    ],
  );
  assert.equal(ownSide(false), 'jobs');
});

test('a locked side opens the switch sheet for the other mode; your own side just shows', () => {
  assert.deepEqual(pickSide(true, 'jobs'), { lock: 'jobs' });
  assert.deepEqual(pickSide(true, 'people'), { show: 'people' });
  assert.deepEqual(pickSide(false, 'people'), { lock: 'helpers' });
  assert.deepEqual(pickSide(false, 'jobs'), { show: 'jobs' });
});

test('every locked option says what a tap does, for screen readers', () => {
  for (const poster of [true, false]) {
    for (const o of sideOptions(poster)) if (o.locked) assert.match(o.lockedHint ?? '', /Opens a switch to (Earn|Hire) mode/);
  }
});
