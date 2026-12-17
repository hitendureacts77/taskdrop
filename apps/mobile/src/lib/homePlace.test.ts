import test from 'node:test';
import assert from 'node:assert/strict';
import { HOME_FEED_RADIUS_KM, HOME_FEED_REMOTE_MAX, nearThenRemote, pickDefaultPlace } from './homePlace.ts';

const home = (label: string, lat: number | null = 12.9, lng: number | null = 77.6) => ({ label, lat, lng, details: { tag: 'home' as const } });
const work = (label: string) => ({ label, lat: 12.8, lng: 77.5, details: { tag: 'work' as const } });
const profile = { loc_label: 'Indiranagar', loc_lat: 12.97, loc_lng: 77.64 };

test('a saved home beats the profile location', () => {
  const r = pickDefaultPlace([work('Office'), home('Flat 4')], profile);
  assert.deepEqual(r, { label: 'Flat 4', area: '', lat: 12.9, lng: 77.6, source: 'home' });
});

test('the most recent home wins', () => {
  const r = pickDefaultPlace([home('New flat', 13, 78), home('Old flat')], profile);
  assert.equal(r?.label, 'New flat');
  assert.equal(r?.source, 'home');
});

test('without a home the profile location is used', () => {
  const r = pickDefaultPlace([work('Office')], profile);
  assert.deepEqual(r, { label: 'Indiranagar', lat: 12.97, lng: 77.64, source: 'profile' });
});

test('entries without coordinates are ignored', () => {
  assert.equal(pickDefaultPlace([home('No pin', null, null)], profile)?.source, 'profile');
  assert.equal(pickDefaultPlace([home('Half pin', 12.9, null), home('Real')], null)?.label, 'Real');
  assert.equal(pickDefaultPlace([], { loc_label: 'X', loc_lat: null, loc_lng: null }), null);
  assert.equal(pickDefaultPlace([], { loc_label: 'X', loc_lat: 1, loc_lng: null }), null);
});

test('a profile pin without a name still gives a default', () => {
  const r = pickDefaultPlace([], { loc_label: null, loc_lat: 12.97, loc_lng: 77.59 });
  assert.deepEqual(r, { label: 'Your saved location', lat: 12.97, lng: 77.59, source: 'profile' });
  assert.equal(pickDefaultPlace([], { loc_label: '  ', loc_lat: 1, loc_lng: 2 })?.label, 'Your saved location');
});

test('nothing saved gives null', () => {
  assert.equal(pickDefaultPlace([], null), null);
  assert.equal(pickDefaultPlace(undefined, undefined), null);
  assert.equal(pickDefaultPlace([work('Office')], {}), null);
});

test('B35: Home lists nearby services nearest first, then remote ones, never far pinned ones', () => {
  const at = { lat: 17.44, lng: 78.35 };
  const near = [
    { id: 'kompally', loc_lat: 17.54, loc_lng: 78.48 },
    { id: 'kondapur', loc_lat: 17.46, loc_lng: 78.36 },
  ];
  const wide = [
    { id: 'berlin', loc_lat: 52.52, loc_lng: 13.4 },
    { id: 'remote-new', loc_lat: null, loc_lng: null },
    { id: 'kondapur', loc_lat: 17.46, loc_lng: 78.36 },
    { id: 'remote-old', loc_lat: null, loc_lng: null },
  ];
  assert.deepEqual(nearThenRemote(near, wide, at).map((t) => t.id), ['kondapur', 'kompally', 'remote-new', 'remote-old']);
  const many = Array.from({ length: HOME_FEED_REMOTE_MAX + 5 }, (_, i) => ({ id: `r${i}`, loc_lat: null, loc_lng: null }));
  assert.equal(nearThenRemote([], many, at).length, HOME_FEED_REMOTE_MAX);
  assert.equal(HOME_FEED_RADIUS_KM, 25);
});

test('B87: a guest with no profile starts the post from the area saved on the device', () => {
  const guestArea = { label: 'Madhapur', lat: 17.45, lng: 78.39 };
  assert.deepEqual(pickDefaultPlace([], null, guestArea), { label: 'Madhapur', lat: 17.45, lng: 78.39, source: 'profile' });
  // A saved Home address and a profile pin still come first.
  assert.equal(pickDefaultPlace([home('Flat 4')], null, guestArea)?.label, 'Flat 4');
  assert.equal(pickDefaultPlace([], profile, guestArea)?.label, 'Indiranagar');
  assert.equal(pickDefaultPlace([], null, null), null);
});
