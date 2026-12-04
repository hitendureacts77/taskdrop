import test from 'node:test';
import assert from 'node:assert/strict';
import { clockBig, clockBits, clockLine, clockSentence, jobClock, jobDeadline, shortSpan, spanText, whenText } from './jobClock.ts';

const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
// Sun 6 Dec 2026, 9:03 am, in the machine's own time zone (the formatter uses the device's zone too).
const DUE = new Date(2026, 11, 6, 9, 3).getTime();

test('whenText reads like "Sun, 6 Dec, 9:03 am", with noon and midnight as 12', () => {
  assert.equal(whenText(DUE), 'Sun, 6 Dec, 9:03 am');
  assert.equal(whenText(new Date(2026, 11, 6, 12, 0).getTime()), 'Sun, 6 Dec, 12:00 pm');
  assert.equal(whenText(new Date(2026, 11, 7, 0, 5).getTime()), 'Mon, 7 Dec, 12:05 am');
  assert.equal(whenText(new Date(2026, 10, 25, 17, 25).getTime()), 'Wed, 25 Nov, 5:25 pm');
});

test('spanText is days, hours and minutes; seconds only under an hour and only when asked', () => {
  assert.equal(spanText(15 * DAY + 23 * HOUR + 47 * MIN + 14_000), '15d 23h 47m');
  assert.equal(spanText(2 * DAY + 5 * MIN), '2d 0h 5m');
  assert.equal(spanText(4 * HOUR + 5 * MIN + 59_000), '4h 5m');
  assert.equal(spanText(12 * MIN + 30_000), '12m');
  assert.equal(spanText(12 * MIN + 30_000, true), '12m 30s');
  assert.equal(spanText(40_000, true), '40s');
  assert.equal(spanText(4 * HOUR, true), '4h 0m');
  // Never the old "407:46:14".
  assert.doesNotMatch(spanText(407 * HOUR + 46 * MIN + 14_000, true), /:/);
  assert.equal(spanText(407 * HOUR + 46 * MIN + 14_000, true), '16d 23h 46m');
  assert.equal(spanText(-3 * HOUR), '3h 0m');
});

test('shortSpan keeps the two biggest units and never says 0m', () => {
  assert.equal(shortSpan(DAY + 23 * HOUR + 59 * MIN), '1d 23h');
  assert.equal(shortSpan(3 * DAY + 10 * MIN), '3d');
  assert.equal(shortSpan(4 * HOUR + 5 * MIN), '4h 5m');
  assert.equal(shortSpan(5 * HOUR), '5h');
  assert.equal(shortSpan(12 * MIN), '12m');
  assert.equal(shortSpan(10_000), '1m');
});

test('jobDeadline: the date, else start plus the agreed time, else none', () => {
  const iso = new Date(DUE).toISOString();
  assert.equal(jobDeadline({ due_at: iso, started_at: null, time_limit_minutes: 60 }), DUE);
  const start = new Date(2026, 11, 1, 10, 0);
  assert.equal(jobDeadline({ due_at: null, started_at: start.toISOString(), time_limit_minutes: 90 }), start.getTime() + 90 * MIN);
  assert.equal(jobDeadline({ due_at: null, started_at: start.toISOString(), time_limit_minutes: 0 }), null);
  assert.equal(jobDeadline({ due_at: null, started_at: null, time_limit_minutes: 60 }), null);
  assert.equal(jobDeadline(null), null);
});

test('the job page: time left with the submit-by date, overdue with the old date, or time worked', () => {
  const left = jobClock({ deadline: DUE, startedAt: DUE - 3 * DAY, now: DUE - (DAY + 23 * HOUR + 4 * MIN) });
  assert.equal(left.kind, 'left');
  assert.equal(clockBig(left), '1d 23h 4m');
  assert.equal(clockLine(left), 'Submit by Sun, 6 Dec, 9:03 am');
  assert.equal(clockSentence(left), '1d 23h 4m left · submit by Sun, 6 Dec, 9:03 am');

  const lastHour = jobClock({ deadline: DUE, startedAt: null, now: DUE - (45 * MIN + 12_000) });
  assert.equal(clockBig(lastHour), '45m 12s');

  const late = jobClock({ deadline: DUE, startedAt: DUE - DAY, now: DUE + 15 * DAY + 23 * HOUR + 47 * MIN });
  assert.equal(late.kind, 'overdue');
  assert.equal(clockBig(late), '15d 23h 47m');
  assert.equal(clockLine(late), 'Overdue by 15d 23h 47m · was due Sun, 6 Dec, 9:03 am');

  const open = jobClock({ deadline: null, startedAt: DUE, now: DUE + 2 * DAY + 4 * HOUR + 10 * MIN });
  assert.equal(open.kind, 'working');
  assert.equal(clockLine(open), 'Working for 2d 4h');

  assert.equal(jobClock({ deadline: null, startedAt: null, now: DUE }).kind, 'none');
  assert.equal(clockLine({ kind: 'none' }), '');
});

test('the clock stops when the work is sent', () => {
  const c = jobClock({ deadline: DUE, startedAt: null, now: DUE + 10 * DAY, doneAt: DUE - 2 * HOUR });
  assert.equal(c.kind, 'left');
  assert.equal(clockBig(c), '2h 0m');
});

test('the card and the page say the same thing for the same task (they used to say 407h and 383h)', () => {
  const started = DUE - 24 * HOUR;
  const now = DUE + 383 * HOUR + 47 * MIN;
  const task = { due_at: new Date(DUE).toISOString(), started_at: new Date(started).toISOString(), time_limit_minutes: 120 };
  const c = jobClock({ deadline: jobDeadline(task), startedAt: started, now });
  assert.equal(clockLine(c), 'Overdue by 15d 23h 47m · was due Sun, 6 Dec, 9:03 am');
  const bits = clockBits(c);
  assert.equal(bits.map((b) => b.t).join(''), 'Overdue by 15d 23h · was due Sun, 6 Dec, 9:03 am');
  // No piece starts with a stray dot.
  assert.doesNotMatch(bits[0].t, /^\s*·/);
  const ahead = clockBits(jobClock({ deadline: DUE, startedAt: started, now: DUE - (DAY + 23 * HOUR + 30 * MIN) }));
  assert.equal(ahead.map((b) => b.t).join(''), 'Submit by Sun, 6 Dec, 9:03 am · 1d 23h left');
  assert.deepEqual(clockBits({ kind: 'none' }), []);
});
