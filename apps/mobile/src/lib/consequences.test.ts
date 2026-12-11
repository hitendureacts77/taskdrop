import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import * as c from './consequences.ts';

const money = (m: number) => `₹${m / 100}`;
const said = (w: c.AlertWords) => w.points.map((p) => p.text).join(' ');
const del = { title: 'Fix a tap', fineMinor: 0, finePct: 5, money };

const leave = [
  c.leaveJobWords({ paid: false }),
  c.leaveJobWords({ paid: true }),
  c.leaveJobWords({ paid: true, started: true }),
  c.leaveJobWords({ paid: true, started: true, late: true }),
  c.leaveJobWords({ paid: false, hunt: true }),
];
const all: c.AlertWords[] = [
  ...leave,
  c.sendWorkWords({ pastDue: false }),
  c.sendWorkWords({ pastDue: true }),
  c.sendOfferWords({ message: 'm', net: '₹90', commission: 0.1, auto: false }),
  c.sendOfferWords({ message: 'm', net: '₹90', commission: 0.1, auto: true, counter: true }),
  c.withdrawOfferWords('Asha'),
  c.acceptInviteWords('₹90'),
  c.declineInviteWords(),
  c.takeDownServiceWords(),
  c.declineOfferWords('Ravi'),
  c.dropHireWords({ name: 'Ravi', hunt: false, label: 'Pick someone else', keepLabel: 'Keep Ravi' }),
  c.dropHireWords({ name: 'Ravi', hunt: true, label: 'Pick another find', keepLabel: 'Keep Ravi' }),
  c.cancelInviteWords({ name: 'Ravi', last: false, paid: true }),
  c.cancelInviteWords({ name: 'Ravi', last: true, paid: true }),
  c.cancelInviteWords({ last: true, paid: false }),
  c.releaseWords({ held: '₹103', hunt: false, canAskChanges: true, repeats: true }),
  c.releaseWords({ held: '₹103', hunt: true, canAskChanges: false }),
  c.askChangesWords(),
  c.deleteTaskWords({ ...del, status: 'OPEN', funded: false, promotionRunning: true, repeats: true }),
  c.deleteTaskWords({ ...del, status: 'LOCKED', funded: true }),
  c.deleteTaskWords({ ...del, status: 'TASK_STARTED', funded: true, fineMinor: 500, promotionRunning: true, repeats: true }),
  c.repeatOnWords(),
  c.acceptFindWords({ total: '₹103', posterFee: 0.03 }),
];

test('every alert has two to four short lines, each said once', () => {
  for (const w of all) {
    assert.ok(w.points.length >= 2 && w.points.length <= 4, `${w.title}: ${w.points.length} lines`);
    assert.equal(new Set(w.points.map((p) => p.text)).size, w.points.length, w.title);
    for (const p of w.points) assert.ok(p.text.length <= 170, `${w.title}: ${p.text}`);
  }
});

test('TaskDrop holds the money; no wallet, no payment company', () => {
  for (const w of all) assert.doesNotMatch(`${w.title} ${w.message ?? ''} ${said(w)}`, /razorpay|wallet|escrow/i, w.title);
});

test('leaving: the words follow the money and the work', () => {
  const [unpaid, paid, started, late, hunt] = leave.map(said) as [string, string, string, string, string];
  assert.match(unpaid, /has not paid yet/);
  assert.doesNotMatch(unpaid, /money back/);
  assert.match(paid, /You are not paid\. The customer gets all their money back/);
  assert.match(started, /even for work you have already done/);
  assert.doesNotMatch(started, /more time/);
  assert.match(late, /They can give you more time/);
  assert.match(hunt, /Your find stays/);
  for (const s of [unpaid, paid, started, late, hunt]) assert.match(s, /no fine, and your rating does not change/);
  for (const s of [started, late]) assert.match(s, /Your profile will show that you left a task after starting/);
  for (const s of [unpaid, paid, hunt]) assert.doesNotMatch(s, /profile/);
});

test('deleting: free, the fine, and a late worker', () => {
  const s = (x: Partial<c.DeleteTaskInput>) => said(c.deleteTaskWords({ ...del, status: 'OPEN', funded: false, ...x }));
  assert.match(s({}), /Nothing is charged/);
  assert.match(s({ status: 'LOCKED' }), /The worker you picked/);
  assert.match(s({ status: 'LOCKED', funded: true }), /Everything you paid, service fee included, goes back to the card or UPI/);
  assert.match(s({ status: 'TASK_STARTED', funded: true, fineMinor: 500 }), /₹5 \(5% of the price\) goes to them/);
  assert.match(s({ status: 'OVERDUE', funded: true }), /They are late, so they get nothing/);
  assert.doesNotMatch(s({ status: 'LOCKED', funded: true }), /late/);
  assert.match(s({ repeats: true }), /stops repeating/);
});

test('rates come from the caller, so a changed fee changes the words', () => {
  assert.match(c.startPoints(0.07).map((p) => p.text).join(' '), /7% of the price/);
  assert.match(c.cancelCostLine(0.05), /5% of the price, unless they are late/);
  assert.match(c.sendFindNote('₹90', 0.1), /you get ₹90 after the 10% TaskDrop fee/);
  assert.match(c.moreTimeNote('OVERDUE', 0.05), /cancelling costs 5%/);
  assert.doesNotMatch(c.moreTimeNote('LOCKED', 0.05), /cancelling/);
});

test('posting: each kind of post says what it sets going', () => {
  const s = (x: Partial<Parameters<typeof c.postPoints>[0]>) => c.postPoints({ auto: false, hunt: false, repeats: false, cancelRate: 0.05, ...x }).map((p) => p.text).join(' ');
  assert.match(s({ auto: true }), /hired without asking you/);
  assert.match(s({ repeats: true }), /posted by itself/);
  assert.match(s({ hunt: true }), /cannot be changed/);
  assert.doesNotMatch(s({ hunt: true }), /5%/);
  assert.doesNotMatch(s({}), /Auto-hire/);
});

test('every alert written here is used on a screen', () => {
  const dirs = ['../screens/', '../screens/aiPost/', '../screens/taskDetail/', '../screens/taskManage/', '../screens/active/', '../screens/myTasks/', '../components/', './'];
  const src = dirs
    .flatMap((d) => readdirSync(new URL(d, import.meta.url)).filter((f) => /\.tsx?$/.test(f) && !/\.test\.ts$/.test(f) && f !== 'consequences.ts').map((f) => readFileSync(new URL(d + f, import.meta.url), 'utf8')))
    .join('\n');
  for (const name of Object.keys(c)) assert.ok(src.includes(name), `${name} is not used`);
});
