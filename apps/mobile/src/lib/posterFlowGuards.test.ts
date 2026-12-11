// Poster flow bug hunt: the screen-level fixes that have no pure function of their own, held by reading the source.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8');

test('Emergency: the post is taken on the tap, before the safety-card read can let a second tap through', () => {
  const src = read('../components/NowSheet.tsx');
  const post = src.slice(src.indexOf('const post = async'), src.indexOf('const postOnce = async'));
  assert.match(post, /postingRef\.current\) return;/);
  assert.match(post, /postingRef\.current = true;/);
  assert.match(post, /finally \{\s*postingRef\.current = false;/);
  // The storage read sits in postOnce, after the guard.
  assert.ok(src.indexOf('needsSafetyCard(userId)') > src.indexOf('const postOnce = async'));
});

test('Post a request (form): the date picked goes out as the due date, and Promote opens on the new post', () => {
  const src = read('../screens/PostDetailsScreen.tsx');
  assert.match(src, /dueAt: !worker && deadline \? deadline\.toISOString\(\) : null/);
  assert.match(src, /go\('promote', \{ taskId: task\.id \}\)/);
  assert.doesNotMatch(src, /go\(promoteOn \? 'promote' : 'orders'\)/);
});

test('AI post: the due date is worked out when Post is tapped, not when "when" was picked', () => {
  const src = read('../screens/aiPost/useAiPostSubmit.ts');
  assert.match(src, /const dueNow = opts\.hunt \? null : postingDue\(whenKey, customDue\);/);
  assert.match(src, /dueAt: dueNow === null \? null : dueNow\.toISOString\(\)/);
});

test('Compare offers: coming back to the screen drops the remembered pick, so an unpaid hire that fell through shows the offers again', () => {
  assert.match(read('../screens/CompareScreen.tsx'), /useEffect\(\(\) => setLockedBidId\(null\), \[focusTick\]\);/);
});

test('My regulars: a failed read shows a retry, not "No regulars yet"', () => {
  const src = read('../screens/RegularsScreen.tsx');
  assert.match(src, /loadMyRegulars\(\)/);
  assert.match(src, /list === null && failed \?/);
  assert.match(read('../data/api/crewRegulars.ts'), /export const loadMyRegulars = \(\) => ask<Regular\[\]>\('myRegulars'/);
});

test('Notify about a task: a failed read of the open tasks offers a retry instead of an empty list', () => {
  const src = read('../components/NotifyHelperSheet.tsx');
  assert.match(src, /setFailed\(true\)/);
  assert.match(src, /Couldn’t load your open tasks/);
});
