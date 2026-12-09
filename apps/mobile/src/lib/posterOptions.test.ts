import test from 'node:test';
import assert from 'node:assert/strict';
import { CREW_MAX, MAX_SUGGESTIONS, canSwitchRepeat, crewShareMinor, crewSizeFrom, looksLikePlaceQuestion, optionAllowed, suggestOptions, withoutSwitchedOff } from './posterOptions.ts';

const base = { text: '', whenNow: false, remote: false };

test('a find task gets the Hunt suggestion', () => {
  assert.deepEqual(suggestOptions({ ...base, text: 'Find Lantus pens in stock near Kondapur' }).map((x) => x.key), ['hunt']);
});

test('the Repeat switch shows only while it can still change something', () => {
  for (const status of ['OPEN', 'LOCKED', 'TASK_STARTED', 'WORK_DONE']) assert.equal(canSwitchRepeat({ status, crew_id: null }), true, status);
  for (const status of ['COMPLETED', 'AUTO_COMPLETED', 'CANCELLED']) assert.equal(canSwitchRepeat({ status, crew_id: null }), false, status);
  assert.equal(canSwitchRepeat({ status: 'OPEN', crew_id: 'c1' }), false);
});

test('shifting a flat and cleaning the old one: crew, with the words used', () => {
  const s = suggestOptions({ ...base, text: 'Shift my 2BHK to Kondapur on Saturday and clean the old flat' });
  assert.deepEqual(s.map((x) => x.key), ['crew']);
  assert.ok(s[0]!.reason.length > 0);
});

test('W2-10: a flat size alone is not a crew; asking for several people is', () => {
  assert.deepEqual(suggestOptions({ ...base, text: 'Clean my 2BHK flat this weekend' }).map((x) => x.key), []);
  assert.deepEqual(suggestOptions({ ...base, text: 'Clean my 3 BHK flat' }).map((x) => x.key), []);
  const s = suggestOptions({ ...base, text: 'Need 3 people to clean my 2BHK' });
  assert.deepEqual(s.map((x) => x.key), ['crew']);
  assert.ok(s[0]!.reason.length > 0);
  assert.deepEqual(suggestOptions({ ...base, text: 'Need 1 person to fix a tap' }).map((x) => x.key), []);
});

test('only one suggestion: the poster\'s words win over the When step', () => {
  assert.equal(MAX_SUGGESTIONS, 1);
  const s = suggestOptions({ ...base, text: 'Shift my flat and clean it every week', whenNow: true });
  assert.deepEqual(s.map((x) => x.key), ['crew']);
  const now = suggestOptions({ ...base, text: 'Need 4 water cans brought up', whenNow: true });
  assert.deepEqual(now.map((x) => x.key), ['flash']);
});

test('nothing tied to a place for remote work', () => {
  const remote = suggestOptions({ ...base, text: 'Fix my website and move it to a new host', whenNow: true, remote: true });
  assert.deepEqual(remote.map((x) => x.key), []);
});

test('repeat, offer-first and photos are never suggested (owner, 2026-11-02)', () => {
  const keys = ['Ironing for the family', 'Need 4 water cans', 'Paint and clean the kitchen'].flatMap((text) =>
    suggestOptions({ ...base, text, whenNow: true }).map((x) => x.key),
  );
  assert.ok(!keys.some((k) => k === 'repeat' || k === 'regular' || k === 'photos'));
});

test('a question about a place right now looks like a Live answer', () => {
  assert.equal(looksLikePlaceQuestion('Is the queue at Passport Seva Kendra long right now?'), true);
  assert.equal(looksLikePlaceQuestion('Is Ratnadeep in Madhapur open'), true);
  assert.equal(looksLikePlaceQuestion('Clean my kitchen'), false);
  assert.equal(looksLikePlaceQuestion('What is a good logo for my shop?'), false);
});

test('a crew budget splits like the server: rounded down', () => {
  assert.equal(crewShareMinor(360000, 3), 120000);
  assert.equal(crewShareMinor(100000, 3), 33333);
});

test('a crew starts with the number of helpers the poster wrote, else 2, within 2 to 10', () => {
  assert.equal(crewSizeFrom('need 3 people to help shift my house on Saturday'), 3);
  assert.equal(crewSizeFrom('Four helpers for a wedding'), 4);
  assert.equal(crewSizeFrom('shift my 2BHK on Sunday'), 2);
  assert.equal(crewSizeFrom('1 person to move a sofa'), 2);
  assert.equal(crewSizeFrom('25 workers for an event'), CREW_MAX);
});

const keysFor = (text: string, extra: Partial<typeof base> = {}) => suggestOptions({ ...base, text, ...extra }).map((x) => x.key);

test('owner 2026-12-01: looking for a person to do work is a normal hire, never a Hunt', () => {
  assert.deepEqual(keysFor('yeah I was looking for someone who can help me with my bike which is punctured now so please someone help me'), []);
  assert.deepEqual(keysFor('Looking for a mechanic to fix my bike'), []);
  assert.deepEqual(keysFor('Find me a good plumber for a leaking tap'), []);
  assert.deepEqual(keysFor('looking for an electrician'), []);
  assert.deepEqual(keysFor('Searching for someone to teach my son maths'), []);
});

test('finding a thing is a Hunt, and the reason does not echo the poster\'s words', () => {
  const s = suggestOptions({ ...base, text: 'find my lost wallet near Ameerpet' });
  assert.deepEqual(s.map((x) => x.key), ['hunt']);
  assert.ok(!/you said/i.test(s[0]!.reason));
  assert.deepEqual(keysFor('Looking for a size 9 Bata school shoe'), ['hunt']);
  assert.deepEqual(keysFor('Where can I get a mirror for a 2016 Activa'), ['hunt']);
});

test('the crew rule needs several people, not one lift or a stray word', () => {
  assert.deepEqual(keysFor('Move my sofa to the next room'), []);
  assert.deepEqual(keysFor('Fix the function in my script'), []);
  assert.deepEqual(keysFor('Packers and movers for my house'), ['crew']);
  assert.deepEqual(keysFor('Help at my sister\'s wedding on Sunday'), ['crew']);
});

test('Live answer only for a question about a place right now', () => {
  assert.deepEqual(keysFor('Is the queue at Passport Seva Kendra long right now?'), ['liveAnswer']);
  assert.deepEqual(keysFor('Is the queue at Passport Seva Kendra long right now?', { remote: true }), []);
  assert.deepEqual(keysFor('Clean my kitchen'), []);
});

test('Flash Drop only for help at a place picked as Now, not a question or a find job', () => {
  assert.deepEqual(keysFor('Fix a flat tyre on my bike', { whenNow: true }), ['flash']);
  assert.deepEqual(keysFor('Fix a flat tyre on my bike'), []);
  assert.deepEqual(keysFor('Find my lost wallet', { whenNow: true }), ['hunt']);
});

test('a switched-off feature is not offered and is dropped from a half-filled post', () => {
  const on = { hunt: true, crew: true, repeatTasks: true };
  const off = { hunt: false, crew: false, repeatTasks: false };
  for (const k of ['hunt', 'crew', 'repeat'] as const) {
    assert.equal(optionAllowed(k, on), true, k);
    assert.equal(optionAllowed(k, off), false, k);
  }
  assert.equal(optionAllowed('flash', off), true);
  const post = { flash: true, hunt: { window: '2h' }, crewSize: 3, repeat: 'week' };
  assert.equal(withoutSwitchedOff(post, on), post);
  assert.deepEqual(withoutSwitchedOff(post, off), { flash: true, hunt: null, crewSize: 0, repeat: null });
  assert.deepEqual(withoutSwitchedOff(post, { ...on, crew: false }), { flash: true, hunt: { window: '2h' }, crewSize: 0, repeat: 'week' });
});
