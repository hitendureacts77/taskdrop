import test from 'node:test';
import assert from 'node:assert/strict';
import { crewSummary, groupPosts, mergeCrewNeeds, slotStateLabel, unitTab, unitTasks } from './crewCards.ts';
import type { Need } from './myTasksBoard';

const slot = (n: number, status: string, extra: Record<string, unknown> = {}) => ({
  id: `c${n}`,
  status,
  title: 'Move a 3BHK',
  crew_id: 'crew-1',
  crew_size: 4,
  crew_slot: n,
  funded_at: '2026-12-01T10:00:00Z',
  ...extra,
});
const solo = (id: string, status = 'OPEN') => ({ id, status, title: 'Fix a tap', crew_id: null });

test('crew: the slots of one crew become one card, solo posts stay as they are, order is kept', () => {
  const units = groupPosts([solo('a'), slot(3, 'OPEN'), solo('b'), slot(1, 'TASK_STARTED'), slot(2, 'WORK_DONE')]);
  assert.deepEqual(units.map((u) => u.key), ['a', 'crew-crew-1', 'b']);
  const crew = units[1]!;
  assert.equal(crew.kind, 'crew');
  if (crew.kind !== 'crew') return;
  assert.deepEqual(crew.tasks.map((x) => x.crew_slot), [1, 2, 3], 'slots in slot order');
  assert.equal(crew.lead.id, 'c1');
  assert.deepEqual(unitTasks(crew).map((x) => x.id), ['c1', 'c2', 'c3']);
});

test('crew: a list with no crews is unchanged', () => {
  const list = [solo('a'), solo('b', 'COMPLETED')];
  assert.deepEqual(groupPosts(list).map((u) => (u.kind === 'solo' ? u.task : null)), list);
});

test('crew: "3 of 4 hired" and the most pressing state across helpers', () => {
  const s = crewSummary([slot(1, 'WORK_DONE'), slot(2, 'LOCKED', { funded_at: null }), slot(3, 'TASK_STARTED'), slot(4, 'OPEN')]);
  assert.equal(s.label, 'Crew · 3 of 4 hired');
  assert.equal(s.needYou, 2);
  assert.equal(s.state, '2 need you');
  assert.equal(s.tone, 'you');
  assert.equal(s.detail, '1 to review · 1 to pay');
  assert.equal(s.tab, 1);
});

test('crew: offers to choose from count as needing you; one slot says "needs"', () => {
  const s = crewSummary([slot(1, 'OPEN'), slot(2, 'OPEN')], (id) => (id === 'c2' ? 3 : 0));
  assert.equal(s.state, '1 needs you');
  assert.equal(s.detail, '1 with offers to choose from');
  assert.equal(s.label, 'Crew · 0 of 4 hired');
  assert.equal(s.tab, 0);
});

test('crew: the state when nothing waits on the poster', () => {
  assert.equal(crewSummary([slot(1, 'TASK_STARTED'), slot(2, 'OPEN')]).state, 'Working');
  assert.equal(crewSummary([slot(1, 'DISPUTED'), slot(2, 'TASK_STARTED')]).tone, 'problem');
  assert.equal(crewSummary([slot(1, 'OPEN'), slot(2, 'OPEN')]).state, 'Waiting for offers');
  const done = crewSummary([slot(1, 'COMPLETED'), slot(2, 'AUTO_COMPLETED'), slot(3, 'CANCELLED')]);
  assert.equal(done.state, 'Completed');
  assert.equal(done.tab, 2);
  assert.equal(done.detail, null);
  const closed = crewSummary([slot(1, 'CANCELLED'), slot(2, 'CANCELLED')]);
  assert.equal(closed.state, 'Closed');
  assert.equal(closed.tab, 3);
});

test('crew: the card sits in the tab of its most live slot', () => {
  const [unit] = groupPosts([slot(1, 'COMPLETED'), slot(2, 'TASK_STARTED')]);
  assert.equal(unitTab(unit!), 1);
  assert.equal(unitTab({ kind: 'solo', key: 'x', task: solo('x', 'COMPLETED') }), 2);
});

const need = (taskId: string, kind: Need['kind'], lead: string): Need => ({
  key: `${kind}-${taskId}`,
  kind,
  taskId,
  lead,
  rest: 'Move a 3BHK',
  hint: '',
  tone: 'gold',
  action: 'Review the work',
  primary: true,
});

test('crew: two helpers needing the poster become one "Needs you now" row', () => {
  const crewOf = (id: string) => (id.startsWith('c') ? 'crew-1' : null);
  const out = mergeCrewNeeds([need('c1', 'review', 'Review the work'), need('a', 'choose', '2 offers'), need('c2', 'pay', 'Pay ₹500')], crewOf);
  assert.deepEqual(out.map((n) => n.key), ['crew-crew-1', 'choose-a']);
  assert.equal(out[0]!.lead, '2 crew workers need you');
  assert.equal(out[0]!.hint, 'Crew · 1 to review · 1 to pay');
  assert.equal(out[0]!.crewId, 'crew-1');
  assert.equal(out[1]!.crewId, undefined);
});

test('crew: one helper needing the poster keeps its own words, with the crew id', () => {
  const out = mergeCrewNeeds([need('c1', 'review', 'Review the work')], () => 'crew-1');
  assert.equal(out[0]!.lead, 'Review the work');
  assert.equal(out[0]!.crewId, 'crew-1');
});

test('crew: each helper line on the crew page says where their part stands', () => {
  assert.equal(slotStateLabel('WORK_DONE'), 'Work sent: review it');
  assert.equal(slotStateLabel('AUTO_COMPLETED'), 'Done');
  assert.equal(slotStateLabel('CANCELLED'), 'Closed');
});

test('crew: finished slots the customer moved to Closed move the crew card to Closed; a solo post moves alone', () => {
  const at = '2026-12-05T10:00:00Z';
  const done = [slot(1, 'COMPLETED'), slot(2, 'COMPLETED')];
  assert.equal(crewSummary(done).tab, 2);
  const moved = done.map((x) => ({ ...x, poster_closed_at: at }));
  const s = crewSummary(moved);
  assert.equal(s.tab, 3);
  // The words still say what happened: the work was completed.
  assert.equal(s.state, 'Completed');
  assert.equal(crewSummary([moved[0]!, done[1]!]).tab, 2);
  const units = groupPosts([{ ...solo('a', 'COMPLETED'), poster_closed_at: at }, solo('b', 'COMPLETED')]);
  assert.deepEqual(units.map((u) => unitTab(u)), [3, 2]);
});
