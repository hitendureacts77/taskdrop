// node --test scripts/release-test-gate.test.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { TEST_WORKFLOWS, latestVerdict, refusal, watchedPaths } from './release-test-gate.mjs';

const workflow = (file) => readFileSync(new URL(`../.github/workflows/${file}`, import.meta.url), 'utf8');
const run = (conclusion, minute, sha = 'a'.repeat(40), status = 'completed', event = 'push') => ({
  event,
  status,
  conclusion,
  head_sha: sha,
  created_at: `2026-11-30T10:${String(minute).padStart(2, '0')}:00Z`,
});
const unchanged = () => [];

test('reads the paths each test workflow watches', () => {
  const e2e = watchedPaths(workflow('e2e.yml'));
  for (const p of ['apps/mobile/**', 'supabase/**', 'e2e/**']) assert.ok(e2e.includes(p), p);
  const two = watchedPaths(workflow('two-person.yml'));
  for (const p of ['supabase/functions/api/**', 'supabase/migrations/**', 'scripts/lib/staging-session.mjs']) assert.ok(two.includes(p), p);
});

test('refuses a paths list it cannot read', () => {
  assert.throws(() => watchedPaths('on:\n  push:\n    branches: [x]\n'), /no `paths:`/);
  assert.throws(() => watchedPaths("on:\n  push:\n    paths:\n      - '!docs/**'\n"), /Negated/);
});

test('the newest passed or failed run decides, not a cancelled or unfinished one', () => {
  const runs = [run('success', 1), run('failure', 2), run('cancelled', 3), run(null, 4, undefined, 'in_progress')];
  assert.equal(latestVerdict(runs).conclusion, 'failure');
  assert.equal(latestVerdict([run('cancelled', 1), run('skipped', 2)]), null);
});

test('lets a release through only on a green run of this code', () => {
  assert.equal(refusal('E2E', [run('failure', 1), run('success', 2)], unchanged), null);
  assert.match(refusal('E2E', [run('success', 1), run('failure', 2)], unchanged), /is red/);
  assert.match(refusal('E2E', [run('success', 1), run('timed_out', 2)], unchanged), /is red/);
  assert.match(refusal('E2E', [], unchanged), /no passed run/);
  assert.match(refusal('E2E', [run('success', 1)], () => null), /not in this release's history/);
});

test('a pull request run never counts, whatever its branch is called', () => {
  const fork = run('success', 2, undefined, 'completed', 'pull_request');
  assert.match(refusal('E2E', [run('failure', 1), fork], unchanged), /is red/);
  assert.equal(latestVerdict([fork]), null);
});

test('refuses newer code whose run was only cancelled', () => {
  const runs = [run('success', 1, 'a'.repeat(40)), run('cancelled', 2, 'b'.repeat(40))];
  assert.match(refusal('E2E', runs, () => ['apps/mobile/App.tsx']), /has not passed on this code/);
});

test('the release workflow runs the gate, and the two test workflows queue instead of cancelling each other', () => {
  assert.match(workflow('release-production.yml'), /run: node scripts\/release-test-gate\.mjs/);
  for (const { file, name } of TEST_WORKFLOWS) {
    const yaml = workflow(file);
    assert.ok(yaml.includes(`name: ${name}`), name);
    // One shared group (the seed accounts). Without `queue: max` GitHub keeps one waiting run and cancels the rest.
    assert.match(yaml, /concurrency:\s*\n\s*group: e2e-test-project\s*\n\s*cancel-in-progress: false\s*\n\s*queue: max/);
  }
});
