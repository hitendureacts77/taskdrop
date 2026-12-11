// node --experimental-strip-types --test apps/mobile/src/lib/taskLink.test.ts
// B148: a task link that does not exist says so, with a way back, instead of silently opening Home.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { TASK_LOAD_FAILED, TASK_UNAVAILABLE, readTaskLink, taskLinkTarget } from './taskLink.ts';

const rough = (l: string | null) => (l ? l.split(',').slice(-2).join(',').trim() : null);

test('B148 a missing task opens the "not available" page', () => {
  assert.deepEqual(taskLinkTarget(null, rough), { screen: 'taskDetail', params: { unavailable: true } });
  assert.deepEqual(taskLinkTarget(undefined, rough), { screen: 'taskDetail', params: { unavailable: true } });
});

test('B148 a real task still opens on its page, with only the rough area', () => {
  const to = taskLinkTarget({ id: 'a', title: 'Fix a tap', description: 'Leaks', loc_label: 'Flat 2, Kondapur, Hyderabad', benchmark_minor: 50000 }, rough);
  assert.equal(to.screen, 'taskDetail');
  assert.ok('row' in to.params);
  const row = (to.params as { row: Record<string, unknown> }).row;
  assert.equal(row.title, 'Fix a tap');
  assert.equal(row.meta, 'Kondapur, Hyderabad');
});

const TASK = { id: 'a', title: 'Fix a tap', description: 'Leaks', loc_label: 'Kondapur, Hyderabad', benchmark_minor: 50000 };

test('a task that is closed, removed or unknown (the read finds nothing) still says "not available"', async () => {
  assert.deepEqual(await readTaskLink('a', async () => null, rough), { screen: 'taskDetail', params: { unavailable: true } });
});

test('a read that fails (network, blocked, server error) says it could not load, never that the task is gone', async () => {
  for (const err of [new TypeError('Failed to fetch'), new Error('500 Internal Server Error'), 'blocked']) {
    const to = await readTaskLink('a', async () => Promise.reject(err), rough);
    assert.deepEqual(to, { screen: 'taskDetail', params: { loadFailed: true } });
  }
  assert.equal(TASK_LOAD_FAILED, 'Couldn’t load this task');
});

test('a read that works opens the task, also on Try again', async () => {
  const to = await readTaskLink('a', async (id) => ({ ...TASK, id }), rough);
  assert.ok('row' in to.params);
  assert.equal((to.params as { row: Record<string, unknown> }).row.id, 'a');
});

test('B148 the shared-link handlers and the task page use it', () => {
  // The web navigator opens /task/<id> and ?task=<id> links (providers/NavProvider.tsx); the Android widget opens a task too.
  const host = readFileSync(new URL('../providers/NavProvider.tsx', import.meta.url), 'utf8');
  const handler = host.slice(host.indexOf('async function taskEntry'), host.indexOf('export function NavProvider'));
  assert.match(handler, /readTaskLink\(taskId, getTask, roughPlace\)/);
  assert.doesNotMatch(handler, /task = null/);
  const widget = readFileSync(new URL('../widgets/HomeWidgets.android.tsx', import.meta.url), 'utf8');
  assert.match(widget, /readTaskLink\(taskId, getTask, roughPlace\)/);
  assert.doesNotMatch(widget, /\.catch\(\(\) => null\)/);
  const page = readFileSync(new URL('../screens/TaskDetailScreen.tsx', import.meta.url), 'utf8') + readFileSync(new URL('../screens/taskDetail/TaskLinkStates.tsx', import.meta.url), 'utf8');
  assert.match(page, /TASK_UNAVAILABLE/);
  assert.match(page, /params\.unavailable === true/);
  assert.match(page, /params\.loadFailed === true/);
  assert.match(page, /<LoadFailed title=\{TASK_LOAD_FAILED\}/);
  assert.equal(TASK_UNAVAILABLE, 'That task is not available');
});

test('a shared link to a service opens as a service, with its worker, delivery time and pin', () => {
  const to = taskLinkTarget(
    { id: 's1', title: 'I will tutor maths', description: '', loc_label: null, benchmark_minor: 45000, kind: 'service', poster_id: 'w1', time_limit_minutes: 2880, loc_lat: null, loc_lng: null },
    rough,
  );
  const row = (to.params as { row: Record<string, unknown> }).row;
  assert.equal(row.kind, 'service');
  assert.equal(row.posterId, 'w1');
  assert.equal(row.minutes, 2880);
  assert.equal(row.lat, null);
});
