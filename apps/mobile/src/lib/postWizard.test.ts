import test from 'node:test';
import assert from 'node:assert/strict';
import {
  RESUME_WINDOW_MS,
  STALE_AFTER_MS,
  adopt,
  isStale,
  normalize,
  PROMPT_MAX,
  placeMissing,
  promptTooLong,
  ownerMatches,
  resumable,
  validateSnapshot,
  type WizardSnapshot,
} from './postWizard.ts';

const NOW = Date.parse('2026-11-04T10:00:00Z');

function snap(over: Partial<WizardSnapshot> = {}): WizardSnapshot {
  return {
    v: 1,
    owner: 'guest',
    savedAt: NOW,
    phase: 'review',
    reached: 7,
    prompt: 'Fix the side stand of my scooter',
    questions: [{ question: 'Which scooter?', options: ['Activa', 'Jupiter'] }],
    askedFor: 'Fix the side stand of my scooter',
    answers: [{ question: 'Which scooter?', answer: 'Activa' }],
    brief: {
      title: 'Fix scooter side stand',
      summary: 'Side stand is loose',
      bullets: ['Activa'],
      category: 'Repairs',
      pillar: 'local',
      skills: ['mechanic'],
      difficulty: 'easy',
      budgetMinInr: 200,
    } as unknown as WizardSnapshot['brief'],
    writtenFrom: '["Fix the side stand of my scooter",[],"professional"]',
    title: 'Fix scooter side stand',
    description: 'The side stand on my Activa is loose and needs fixing.',
    category: 'Repairs',
    style: 'professional' as WizardSnapshot['style'],
    media: { kind: 'image', path: 'u1/abc.jpg' },
    whenKey: 'custom',
    customDue: '2026-11-06T12:00:00.000Z',
    budget: 450,
    priceUnit: 'task',
    priceQty: null,
    topUpStop: 1,
    split: 2,
    mode: 'bids',
    place: { label: 'Indiranagar, Bengaluru', lat: 12.97, lng: 77.64 },
    placeSource: 'home',
    remote: false,
    opts: { flash: false, liveAnswer: false, crewSize: 0, repeat: 'week', preferWorker: null, wantPhotos: true, photosPublic: false, hunt: null },
    draftId: null,
    aiUsed: false,
    submitAfterAuth: true,
    ...over,
  };
}

test('a snapshot survives a JSON round trip unchanged', () => {
  const s = snap();
  assert.deepEqual(validateSnapshot(JSON.parse(JSON.stringify(s))), s);
  assert.deepEqual(validateSnapshot(JSON.stringify(s)), s);
});

test('a Hunt choice survives the round trip, and an older snapshot without one reads as off', () => {
  const hunted = snap({ opts: { ...snap().opts, repeat: null, hunt: { window: 'today', needs: ['photo', 'place'] } } });
  assert.deepEqual(validateSnapshot(JSON.stringify(hunted)), hunted);
  const { hunt: _hunt, ...older } = snap().opts;
  assert.equal(validateSnapshot({ ...snap(), opts: older })?.opts.hunt, null);
});

test('the price unit survives the round trip; an older snapshot reads as a whole-task price', () => {
  const hourly = snap({ budget: 200, priceUnit: 'hour', priceQty: 3 });
  assert.deepEqual(validateSnapshot(JSON.stringify(hourly)), hourly);
  const { priceUnit: _u, priceQty: _q, ...older } = snap();
  const read = validateSnapshot(JSON.stringify(older));
  assert.equal(read?.priceUnit, 'task');
  assert.equal(read?.priceQty, null);
  assert.equal(validateSnapshot(JSON.stringify({ ...snap(), priceUnit: 'week' })), null);
  assert.equal(validateSnapshot(JSON.stringify({ ...snap(), priceUnit: 'hour', priceQty: 0 })), null);
  assert.equal(validateSnapshot(JSON.stringify({ ...snap(), priceUnit: 'hour', priceQty: 2.5 })), null);
  // A count left behind on a whole-task price is dropped.
  assert.equal(validateSnapshot(JSON.stringify({ ...snap(), priceQty: 4 }))?.priceQty, null);
});

test('the one AI rewrite stays used through the round trip, and an older snapshot reads as not used', () => {
  assert.equal(validateSnapshot(JSON.stringify(snap({ aiUsed: true })))?.aiUsed, true);
  const { aiUsed: _, ...older } = snap();
  assert.equal(validateSnapshot(JSON.stringify(older))?.aiUsed, false);
  assert.equal(validateSnapshot({ ...snap(), aiUsed: 'yes' }), null);
});

test('answers saved before the rewording still match their questions', () => {
  const old = snap({
    questions: [{ question: 'How big is the job?', label: 'Job size', options: ['Medium, a few hours'] }],
    answers: [{ question: 'How big is the job?', answer: 'Medium, a few hours' }],
    writtenFrom: JSON.stringify(['paint', [{ question: 'Who buys the paint?', answer: 'Painter buys it (add to the quote)' }]]),
  });
  const read = validateSnapshot(JSON.stringify(old));
  assert.equal(read?.questions[0].question, 'How big is the task?');
  assert.equal(read?.answers[0].question, 'How big is the task?');
  assert.match(read?.writtenFrom ?? '', /\(add to the price\)/);
});

test('a wrong version or a bad shape is refused', () => {
  assert.equal(validateSnapshot({ ...snap(), v: 2 }), null);
  assert.equal(validateSnapshot(null), null);
  assert.equal(validateSnapshot('not json'), null);
  assert.equal(validateSnapshot([]), null);
  assert.equal(validateSnapshot({ ...snap(), phase: 'nowhere' }), null);
  assert.equal(validateSnapshot({ ...snap(), reached: 99 }), null);
  assert.equal(validateSnapshot({ ...snap(), answers: [{ question: 1 }] }), null);
  assert.equal(validateSnapshot({ ...snap(), split: 7 }), null);
  assert.equal(validateSnapshot({ ...snap(), owner: '' }), null);
  assert.equal(validateSnapshot({ ...snap(), customDue: 'soon' }), null);
  // Media is a bucket path only, never a link.
  assert.equal(validateSnapshot({ ...snap(), media: { kind: 'image', path: 'https://x.test/a.jpg' } }), null);
  assert.equal(validateSnapshot({ ...snap(), opts: { ...snap().opts, repeat: 'daily' } }), null);
  assert.equal(validateSnapshot({ ...snap(), opts: { ...snap().opts, hunt: { window: '1w', needs: ['photo'] } } }), null);
  assert.equal(validateSnapshot({ ...snap(), opts: { ...snap().opts, hunt: { window: '2h', needs: [] } } }), null);
});

test('older than a week is stale', () => {
  assert.equal(isStale(snap(), NOW), false);
  assert.equal(isStale(snap({ savedAt: NOW - STALE_AFTER_MS + 1000 }), NOW), false);
  assert.equal(isStale(snap({ savedAt: NOW - STALE_AFTER_MS - 1000 }), NOW), true);
});

test('post-when-back only within two hours of the press', () => {
  assert.equal(resumable(snap(), NOW + 60_000), true);
  assert.equal(resumable(snap(), NOW + RESUME_WINDOW_MS + 1000), false);
  assert.equal(resumable(snap({ submitAfterAuth: false }), NOW), false);
  assert.equal(resumable(null, NOW), false);
});

test('a picked date already gone becomes No fixed date (the default)', () => {
  const past = normalize(snap({ customDue: '2026-11-03T12:00:00.000Z' }), NOW);
  assert.equal(past.whenKey, 'open');
  assert.equal(past.customDue, null);
  const future = normalize(snap(), NOW);
  assert.equal(future.whenKey, 'custom');
  assert.equal(future.customDue, '2026-11-06T12:00:00.000Z');
  assert.equal(normalize(snap({ customDue: null }), NOW).whenKey, 'open');
  assert.equal(normalize(snap({ whenKey: 'open', customDue: null }), NOW).whenKey, 'open');
  // A preset choice keeps no picked date.
  assert.equal(normalize(snap({ whenKey: 'week' }), NOW).customDue, null);
  // Reached is never behind the step shown.
  assert.equal(normalize(snap({ phase: 'budget', reached: 1 }), NOW).reached, 4);
});

test('owner rules: guest snapshots may be adopted, one account never sees another', () => {
  const guest = snap();
  const a = snap({ owner: 'user-a' });
  assert.equal(ownerMatches(guest, 'guest'), true);
  assert.equal(ownerMatches(guest, 'user-a'), true);
  assert.equal(ownerMatches(a, 'user-a'), true);
  assert.equal(ownerMatches(a, 'user-b'), false);
  assert.equal(ownerMatches(a, 'guest'), false);
  assert.equal(ownerMatches(guest, null), false);
  assert.equal(adopt(guest, 'user-a').owner, 'user-a');
  assert.equal(adopt(a, 'user-b').owner, 'user-a');
});

test('B91: an At a place request needs a pinned place; remote needs none', () => {
  assert.equal(placeMissing(true, null), false);
  assert.equal(placeMissing(false, null), true);
  assert.equal(placeMissing(false, { lat: null, lng: null }), true);
  assert.equal(placeMissing(false, { lat: 17.45, lng: null }), true);
  assert.equal(placeMissing(false, { lat: 17.45, lng: 78.39 }), false);
});

test('B92: a request over 1500 characters is too long, exactly 1500 is fine', () => {
  assert.equal(promptTooLong('a'.repeat(PROMPT_MAX)), false);
  assert.equal(promptTooLong('a'.repeat(PROMPT_MAX + 1)), true);
  assert.equal(promptTooLong('a'.repeat(1687)), true);
  assert.equal(PROMPT_MAX, 1500);
});
