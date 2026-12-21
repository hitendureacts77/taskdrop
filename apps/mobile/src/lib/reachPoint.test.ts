import assert from 'node:assert/strict';
import test from 'node:test';
import { getReachPoint, measureFrom, setReachPoint } from './reachPoint.ts';

test('measures from the shared point, else the saved home', () => {
  setReachPoint(null);
  assert.deepEqual(measureFrom({ lat: 1, lng: 2 }), { lat: 1, lng: 2 });
  assert.equal(measureFrom(null), null);
  setReachPoint({ lat: 12.9, lng: 77.6 });
  assert.deepEqual(measureFrom({ lat: 1, lng: 2 }), { lat: 12.9, lng: 77.6 });
  setReachPoint({ lat: NaN, lng: 3 });
  assert.equal(getReachPoint(), null);
});
