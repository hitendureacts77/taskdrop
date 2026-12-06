import test from 'node:test';
import assert from 'node:assert/strict';
import { taskCardLocation, taskCardRows, taskCardTitle, type TaskCardInput } from './taskCardRows.ts';

const base: TaskCardInput = {
  viewer: 'worker',
  descFacts: [],
  budget: '₹500',
  offers: '3',
  acceptedOffer: '₹450',
  payment: 'Held',
  assignment: 'See offers',
  closes: 'No fixed date · open task',
  category: 'Cleaning',
  difficulty: 'easy',
  location: 'Koramangala',
  distance: '2 km',
  skills: ['Mop'],
};
const labels = (i: TaskCardInput) => taskCardRows(i).map((r) => r.label);

test('worker never gets the poster-only rows', () => {
  const l = labels(base);
  for (const bad of ['Offers', 'Accepted offer', 'Your payment', 'Assignment']) assert.ok(!l.includes(bad), bad);
  assert.deepEqual(l, ['Budget', 'Closes by', 'Category', 'Difficulty', 'Location', 'Distance', 'Skills required']);
});

test('poster keeps today\'s rows and no distance', () => {
  assert.deepEqual(labels({ ...base, viewer: 'poster' }), [
    'Offers', 'Budget', 'Accepted offer', 'Your payment', 'Closes by', 'Category', 'Difficulty', 'Assignment', 'Location', 'Skills required',
  ]);
});

test('a fact the description already says is not repeated', () => {
  const rows = taskCardRows({ ...base, descFacts: [{ label: 'Location', value: 'Koramangala' }] });
  assert.ok(!rows.some((r) => r.label === 'Location' || r.label === 'Address'));
  const diff = taskCardRows({ ...base, descFacts: [{ label: 'Location', value: 'Elsewhere' }] });
  assert.ok(diff.some((r) => r.label === 'Address'));
});

test('titles and missing parts', () => {
  assert.equal(taskCardTitle('poster'), 'Your task');
  assert.equal(taskCardTitle('worker'), 'The task');
  assert.ok(!labels({ ...base, difficulty: null, skills: [], distance: null, closes: null }).some((l) => ['Difficulty', 'Skills required', 'Distance', 'Closes by'].includes(l)));
});

test('worker location: typed address, rough area, or remote', () => {
  const rough = (l: string | null | undefined) => (l ? l.split(',')[0]! : null);
  assert.equal(taskCardLocation('worker', { address: 'Flat 4, MG Rd', locLabel: 'MG Rd, Pune', hasPin: true, rough }), 'Flat 4, MG Rd');
  assert.equal(taskCardLocation('worker', { locLabel: 'Baner, Pune', hasPin: true, rough }), 'Baner');
  assert.equal(taskCardLocation('worker', { locLabel: null, hasPin: false, rough }), 'Remote / online');
  assert.equal(taskCardLocation('poster', { locLabel: 'Baner, Pune', hasPin: true, rough }), 'Baner, Pune');
});
