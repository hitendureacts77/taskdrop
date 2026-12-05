// The poster card rules from the owner's staging video (2 Dec 2026): review once, the buttons of every card state,
// one date-passed note, and a hired person who is never "Done". lib/myTasksBoard.ts.
import test from 'node:test';
import assert from 'node:assert/strict';
import { closedWho, datePassedNote, hiredPersonLine, posterActions, posterHint, posterNeeds, ratedLabel } from './myTasksBoard.ts';
import { ALREADY_REVIEWED, reviewPriceLine } from './reviewOnce.ts';

const NOW = new Date(2026, 11, 2, 10, 0).getTime();
const past = new Date(2026, 9, 17, 11, 0).toISOString();
const future = new Date(2026, 11, 9, 11, 0).toISOString();
const task = (status: string, extra: Record<string, unknown> = {}) => ({ id: status, status, title: 'Newsletter', ...extra });
const base = { offers: 0, now: NOW, canNotify: true, canNewDate: true, canTopUp: true };
const acts = (t: ReturnType<typeof task>, x: Partial<Parameters<typeof posterActions>[1]> = {}) =>
  posterActions(t, { ...base, ...x }).map((a) => `${a.kind}:${a.label}`);

test('finished, not reviewed: Leave a review is the main button, Notify helper second', () => {
  assert.deepEqual(acts(task('COMPLETED'), { myRating: null }), ['primary:Leave a review', 'outline:Notify worker']);
  assert.deepEqual(acts(task('AUTO_COMPLETED'), { myRating: null }), ['primary:Leave a review', 'outline:Notify worker']);
  // Not known yet (still loading): still offers the review; the server refuses a repeat.
  assert.deepEqual(acts(task('COMPLETED')), ['primary:Leave a review', 'outline:Notify worker']);
  // Nobody to notify (account gone): Post again instead.
  assert.deepEqual(acts(task('COMPLETED'), { myRating: null, canNotify: false }), ['primary:Leave a review', 'outline:Post again']);
});

test('finished and reviewed: the rating shows instead of the review button, Notify helper leads', () => {
  assert.deepEqual(acts(task('COMPLETED'), { myRating: 5 }), ['primary:Notify worker', 'quiet:You rated ★5']);
  assert.deepEqual(acts(task('COMPLETED'), { myRating: 3, canNotify: false }), ['primary:Post again', 'quiet:You rated ★3']);
  assert.equal(ratedLabel(4), 'You rated ★4');
  // No state ever offers a second review once rated.
  for (const r of [1, 2, 3, 4, 5]) assert.ok(!posterActions(task('COMPLETED'), { ...base, myRating: r }).some((a) => a.key === 'review'));
});

test('open posts: offers, no offers, date passed, top up', () => {
  assert.deepEqual(acts(task('OPEN', { due_at: future })), ['outline:Open task', 'quiet:Top up']);
  assert.deepEqual(acts(task('OPEN', { due_at: future }), { canTopUp: false }), ['outline:Open task']);
  assert.deepEqual(acts(task('OPEN', { due_at: future }), { offers: 2 }), ['primary:Choose an offer (2)', 'quiet:Top up']);
  assert.deepEqual(acts(task('OPEN', { due_lapsed_at: past }), { offers: 1 }), ['primary:Choose an offer (1)', 'quiet:Set a new date']);
  assert.deepEqual(acts(task('OPEN', { due_lapsed_at: past })), ['outline:Set a new date']);
  assert.deepEqual(acts(task('OPEN', { due_lapsed_at: past }), { canNewDate: false }), ['primary:Post again']);
  // No date at all is never "passed".
  assert.deepEqual(acts(task('OPEN')), ['outline:Open task', 'quiet:Top up']);
});

test('hired and running: pay, track, review the work, reported problem, closed', () => {
  assert.deepEqual(acts(task('LOCKED')), ['primary:Pay to start']);
  assert.deepEqual(acts(task('LOCKED', { funded_at: 'x' })), ['outline:Track work']);
  assert.deepEqual(acts(task('TASK_STARTED', { funded_at: 'x' })), ['outline:Track work']);
  assert.deepEqual(acts(task('OVERDUE', { funded_at: 'x' })), ['outline:Track work']);
  assert.deepEqual(acts(task('REVISION_REQUESTED', { funded_at: 'x' })), ['outline:Track work']);
  assert.deepEqual(acts(task('WORK_DONE', { funded_at: 'x' })), ['primary:Review the work']);
  assert.deepEqual(acts(task('DISPUTED', { funded_at: 'x' })), ['outline:See the report']);
  assert.deepEqual(acts(task('CANCELLED')), ['outline:Post again']);
  // A finished or closed task never offers Top up or a new date.
  for (const s of ['COMPLETED', 'CANCELLED', 'LOCKED']) {
    assert.ok(!posterActions(task(s, { due_lapsed_at: past }), base).some((a) => a.key === 'topUp' || a.key === 'newDate'), s);
  }
});

test('date passed: one note that names the date and agrees with "No fixed date"', () => {
  const lapsed = task('OPEN', { due_lapsed_at: past });
  assert.equal(datePassedNote(lapsed, 1), 'Your date (17 Oct) passed, so it is open with no fixed date. Each offer says when the worker can finish.');
  assert.equal(datePassedNote(lapsed, 0), 'Your date (17 Oct) passed, so it is open with no fixed date. Workers can still offer.');
  assert.equal(posterHint(lapsed, { offers: 1, name: null, now: NOW })!.text, datePassedNote(lapsed, 1));
  // A post that never had a date has no date note at all.
  assert.equal(posterHint(task('OPEN'), { offers: 1, name: null, now: NOW }), null);
  assert.equal(posterHint(task('OPEN'), { offers: 0, name: null, now: NOW }), null);
  const needs = posterNeeds([lapsed, { ...lapsed, id: 'b' }], { offersOf: (id) => (id === 'b' ? 0 : 2), nameOf: () => null, payText: () => '', now: NOW });
  assert.equal(needs[0]!.hint, 'No fixed date now (yours was 17 Oct) · each offer says when they can finish');
  assert.equal(needs[1]!.lead, 'Your date (17 Oct) passed: still open');
});

test('hired person: the name, never "Done"; a gone account says so', () => {
  const w = { display_name: 'Fatima Al Mansoori', worker_rating_avg: 4.84, worker_rating_count: 12 };
  assert.deepEqual(hiredPersonLine({ done: true, worker: w }), { name: 'Fatima Al Mansoori', sub: '★ 4.8 (12)', known: true });
  assert.deepEqual(hiredPersonLine({ done: false, worker: w, presence: 'Active now' }), { name: 'Fatima Al Mansoori', sub: '★ 4.8 (12) · Active now', known: true });
  assert.equal(hiredPersonLine({ done: true, worker: { ...w, worker_rating_count: 0 } }).sub, 'No ratings yet');
  assert.equal(hiredPersonLine({ done: true, worker: null, hired: true }).name, 'Worker account deleted');
  assert.equal(hiredPersonLine({ done: true, worker: null, hired: false }).name, 'Worker not found');
  const loading = hiredPersonLine({ done: true, worker: undefined });
  assert.equal(loading.name, 'Your worker');
  assert.equal(loading.sub, null);
  for (const done of [true, false]) {
    for (const worker of [undefined, null, w]) assert.notEqual(hiredPersonLine({ done, worker }).name, 'Done');
  }
});

test('closed post: says when it was closed', () => {
  assert.equal(closedWho({}), 'Closed before anyone was hired');
  assert.equal(closedWho({ locked_minor: 80000 }), 'Closed before you paid');
  assert.equal(closedWho({ locked_minor: 80000, funded_at: 'x' }), 'Closed after you paid');
  assert.equal(closedWho({ locked_minor: 80000, funded_at: 'x', started_at: 'y' }), 'Closed after the work started');
});

test('closed post: a worker who walked off after paying, then the customer closed it', () => {
  // cancel_task (worker walks away) clears funded_at and locked_minor and leaves a refunded hire on record.
  assert.equal(closedWho({}, true), 'Closed after your worker left');
  // A hire the customer dropped before paying keeps its locked price: the old words.
  assert.equal(closedWho({ locked_minor: 80000 }, true), 'Closed before you paid');
  // Nobody ever hired: the old words.
  assert.equal(closedWho({}, false), 'Closed before anyone was hired');
  assert.equal(closedWho({}, undefined), 'Closed before anyone was hired');
});

test('review screen money: the same "paid" figure as the card', () => {
  assert.equal(reviewPriceLine('₹824', 'hire'), '₹824 paid');
  assert.equal(reviewPriceLine('₹824 paid', 'hire'), '₹824 paid');
  assert.equal(reviewPriceLine('₹720', 'earn'), '₹720');
  // The exact words migration 284 raises; the screen matches on them.
  assert.equal(ALREADY_REVIEWED, 'You already reviewed this task');
});

test('the app matches the words the migration raises', async () => {
  const { readFileSync, readdirSync } = await import('node:fs');
  const dir = new URL('../../../../supabase/migrations/', import.meta.url);
  const file = readdirSync(dir).find((f) => f.endsWith('_284_review_once.sql'));
  assert.ok(file, 'migration 284 is present');
  assert.ok(readFileSync(new URL(file, dir), 'utf8').includes(`raise exception '${ALREADY_REVIEWED}'`));
});
