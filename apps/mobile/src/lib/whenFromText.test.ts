import test from 'node:test';
import assert from 'node:assert/strict';
import { clockFromText, dueAtClock, whenFromText } from './whenFromText.ts';
import { askBrief, dueFor } from './taskBrief.ts';

test('picks the choice the request names', () => {
  assert.equal(whenFromText('Fix my leaking tap this weekend'), 'weekend');
  assert.equal(whenFromText('Need a cook on Saturday'), 'weekend');
  assert.equal(whenFromText('Clean my flat tomorrow'), 'tomorrow');
  assert.equal(whenFromText('Deliver a parcel today'), 'today');
  assert.equal(whenFromText('aaj tap theek karna hai'), 'today');
  assert.equal(whenFromText('repu painter kavali'), 'tomorrow');
});
test('earliest day word wins; none means null', () => {
  assert.equal(whenFromText('today or tomorrow is fine'), 'today');
  assert.equal(whenFromText('Fix my leaking tap'), null);
  assert.equal(whenFromText('sundaresan needs help'), null);
});
test('this weekend closes on a Sunday', () => {
  const d = dueFor('weekend', new Date(2026, 10, 25, 10)); // Wed
  assert.equal(d.getDay(), 0);
  assert.equal(d.getHours(), 21);
});
test('job size sets difficulty', () => {
  const d = (a: string) => askBrief('Fix my leaking tap', [{ question: 'How big is the task?', answer: a }], 'professional').difficulty;
  assert.equal(d('Small, under an hour'), 'easy');
  assert.equal(d('Medium, a few hours'), 'medium');
  assert.equal(d('Large, most of a day or more'), 'hard');
});
test('tomorrow closes on the next calendar day, also just after midnight', () => {
  for (const h of [0, 2, 11, 23]) {
    const d = dueFor('tomorrow', new Date(2026, 11, 12, h, 11)); // Sat 12 Dec
    assert.equal(d.getDate(), 13, `at ${h}:11`);
    assert.equal(d.getHours(), 21);
  }
  const eve = dueFor('tomorrow', new Date(2026, 11, 31, 23, 59));
  assert.equal(eve.getMonth(), 0);
  assert.equal(eve.getDate(), 1);
});

test('clock times in the request', () => {
  assert.deepEqual(clockFromText('fix a tap tomorrow at 6 pm in Kondapur'), { hour: 18, minute: 0 });
  assert.deepEqual(clockFromText('come at 6:30pm'), { hour: 18, minute: 30 });
  assert.deepEqual(clockFromText('at 6.30 PM please'), { hour: 18, minute: 30 });
  assert.deepEqual(clockFromText('around 18:00'), { hour: 18, minute: 0 });
  assert.deepEqual(clockFromText('12 am sharp'), { hour: 0, minute: 0 });
  assert.deepEqual(clockFromText('12 pm lunch'), { hour: 12, minute: 0 });
  assert.deepEqual(clockFromText('7am'), { hour: 7, minute: 0 });
});
test('no clock time when none is named', () => {
  assert.equal(clockFromText('clean my 2 BHK flat'), null);
  assert.equal(clockFromText('need help for 3 hours'), null);
  assert.equal(clockFromText('budget 450 rupees'), null);
  assert.equal(clockFromText('call 9876543210'), null);
  assert.equal(clockFromText('at 6 there'), null);
  assert.equal(clockFromText('25:00'), null);
});
test('the due time is never in the past', () => {
  const now = new Date(2026, 11, 21, 15, 0); // Mon 21 Dec, 3 pm
  const six = { hour: 18, minute: 0 };
  assert.equal(dueAtClock('tomorrow', six, now).getDate(), 22);
  assert.equal(dueAtClock('tomorrow', six, now).getHours(), 18);
  assert.equal(dueAtClock('today', six, now).getDate(), 21);
  assert.equal(dueAtClock(null, six, now).getDate(), 21);
  // 9 am has gone today: the next 9 am.
  const nine = dueAtClock(null, { hour: 9, minute: 0 }, now);
  assert.equal(nine.getDate(), 22);
  assert.ok(nine.getTime() > now.getTime());
  // 3:02 pm is under 5 minutes away: counts as gone.
  assert.equal(dueAtClock('today', { hour: 15, minute: 2 }, now).getDate(), 22);
  for (const key of [null, 'today', 'tomorrow', 'weekend'] as const)
    for (let h = 0; h < 24; h += 5) assert.ok(dueAtClock(key, { hour: h, minute: 30 }, now).getTime() > now.getTime(), `${key} ${h}`);
});
