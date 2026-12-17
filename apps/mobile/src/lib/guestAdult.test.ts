import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { GUEST_ADULT_KEY, SHARED_LINK_SCREENS, createGuestAdult, guestDoor, sharedLinkDoor } from './guestAdult.ts';
import { OPEN_TO_ALL, PUBLIC_PAGES } from '../navigation/webAddress.ts';

const src = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8');

test('H68: a guest is asked once, and an under-18 lock on the device always wins', () => {
  assert.equal(guestDoor({ locked: false, confirmed: false }), 'ask');
  assert.equal(guestDoor({ locked: false, confirmed: true }), 'in');
  assert.equal(guestDoor({ locked: true, confirmed: true }), 'refused');
  assert.equal(guestDoor({ locked: true, confirmed: false }), 'refused');
});

test('H68: the answer is kept on the device, and only that it was given', async () => {
  const kept = new Map<string, string>();
  const adult = createGuestAdult({
    getItem: async (k) => kept.get(k) ?? null,
    setItem: async (k, v) => void kept.set(k, v),
  });
  assert.equal(await adult.confirmed(), false);
  await adult.confirm();
  assert.equal(await adult.confirmed(), true);
  assert.deepEqual([...kept], [[GUEST_ADULT_KEY, '1']]);
});

test('H68: storage that cannot be used means asking again, never a crash or a way past', async () => {
  const broken = createGuestAdult({
    getItem: async () => { throw new Error('blocked'); },
    setItem: async () => { throw new Error('blocked'); },
  });
  await broken.confirm();
  assert.equal(await broken.confirmed(), false);
});

test('H68: every way into guest mode goes through the question', () => {
  // Starting again as a guest needs both the choice and the answer, so a guest from before is asked once too.
  const guest = src('./guest.ts');
  const load = guest.slice(guest.indexOf('export async function loadGuestChoice'), guest.indexOf('export async function saveGuestChoice'));
  assert.match(load, /guestAdult\.confirmed\(\)/);
  // The sign-in page is the only screen that starts guest mode, and only from enterAsGuest.
  const access = src('../screens/AccessScreen.tsx');
  assert.equal(access.match(/continueAsGuest\(\)/g)?.length, 1);
  assert.match(access, /guestDoor\(\{ locked: ageLocked, confirmed: await guestAdult\.confirmed\(\) \}\)/);
  assert.doesNotMatch(src('../screens/IntroScreen.tsx'), /continueAsGuest/);
});

test('H68: which pages ask a signed-out visitor who opened a shared link', () => {
  const base = { signedIn: false, guest: false, locked: false, confirmed: false };
  for (const screen of ['taskDetail', 'publicProfile', 'ideas']) {
    assert.equal(sharedLinkDoor({ ...base, screen }), 'ask', screen);
    assert.equal(sharedLinkDoor({ ...base, screen, confirmed: true }), 'in', `${screen} answered`);
    assert.equal(sharedLinkDoor({ ...base, screen, locked: true, confirmed: true }), 'refused', `${screen} locked`);
    assert.equal(sharedLinkDoor({ ...base, screen, signedIn: true }), 'in', `${screen} signed in`);
    assert.equal(sharedLinkDoor({ ...base, screen, guest: true }), 'in', `${screen} guest`);
  }
  // Legal and help pages, sign-in, download, payment returns and everything else never ask.
  for (const screen of ['terms', 'privacy', 'support', 'refunds', 'shipping', 'contact-us', 'copyright', 'welcome', 'splash', 'signup', 'home', 'escrow']) {
    assert.equal(sharedLinkDoor({ ...base, screen }), 'in', screen);
    assert.equal(sharedLinkDoor({ ...base, screen, locked: true }), 'in', `${screen} locked`);
  }
});

test('H68: the shared-link pages are all open to a signed-out visitor, and no legal page is among them', () => {
  for (const s of SHARED_LINK_SCREENS) assert.ok(OPEN_TO_ALL.includes(s), s);
  for (const p of PUBLIC_PAGES) assert.ok(!SHARED_LINK_SCREENS.includes(p), p);
  assert.match(src('../components/GuestAgeGate.tsx'), /sharedLinkDoor/);
  assert.match(src('../AppProviders.tsx'), /<GuestAgeGate \/>/);
});
