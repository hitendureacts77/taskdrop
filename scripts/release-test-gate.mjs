#!/usr/bin/env node
/**
 * "Release to production" is refused while a test workflow is red (full app review, 30 Nov 2026, H2).
 *
 * For each workflow below, on redesigned-2.0:
 *   1. the newest run that passed or failed must have passed. Cancelled and skipped runs, and runs still
 *      going, say nothing either way;
 *   2. that run must have tested the code being released: the same commit, or one that differs from it only
 *      in files the workflow does not watch (its own `on.push.paths`). So newer app or server code whose
 *      run was cancelled, is unfinished or hit the time limit (GitHub calls that "cancelled") is refused too.
 *
 * The way out of a refusal is always the same: Actions -> the workflow -> Run workflow on redesigned-2.0,
 * wait for green, then release again.
 *
 *   node scripts/release-test-gate.mjs     needs GH_TOKEN, GITHUB_REPOSITORY, GITHUB_SHA and a full clone
 */
import { execFileSync, spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const BRANCH = 'redesigned-2.0';
export const TEST_WORKFLOWS = [
  { file: 'e2e.yml', name: 'End-to-end (test project)' },
  { file: 'two-person.yml', name: 'Two-person test' },
];

const RED = new Set(['failure', 'timed_out', 'startup_failure', 'action_required']);
// A pull request from a fork can carry its own copy of a workflow, under any branch name. Never count one.
const TRUSTED_EVENTS = new Set(['push', 'workflow_dispatch', 'schedule']);

/** The `on.push.paths` list of a workflow file, in the plain list form the test workflows use. */
export function watchedPaths(yaml) {
  const lines = yaml.split(/\r?\n/);
  const start = lines.findIndex((l) => /^\s+paths:\s*(#.*)?$/.test(l));
  if (start < 0) throw new Error('The workflow has no `paths:` list.');
  const indent = lines[start].search(/\S/);
  const out = [];
  for (const line of lines.slice(start + 1)) {
    if (!line.trim() || line.trim().startsWith('#')) continue;
    const item = line.match(/^(\s*)-\s+(['"]?)(.+?)\2\s*(?:#.*)?$/);
    if (!item || item[1].length <= indent) break;
    out.push(item[3]);
  }
  if (!out.length) throw new Error('The workflow has an empty `paths:` list.');
  // A "!" line would need GitHub's ordered include and exclude rules, which are not copied here.
  if (out.some((p) => p.startsWith('!'))) throw new Error('Negated `paths:` entries are not supported.');
  return out;
}

/** The newest run that passed or failed, whatever order the runs came in. */
export function latestVerdict(runs) {
  const answered = runs.filter(
    (r) => TRUSTED_EVENTS.has(r.event) && r.status === 'completed' && (r.conclusion === 'success' || RED.has(r.conclusion)),
  );
  return answered.sort((a, b) => b.created_at.localeCompare(a.created_at))[0] ?? null;
}

/**
 * Why the release must stop because of one workflow, or null when it may go on.
 * `changedSince(sha)` lists the watched files that differ between that commit and the release, or answers
 * null when that commit is not part of the release's history.
 */
export function refusal(name, runs, changedSince) {
  const run = latestVerdict(runs);
  if (!run) return `"${name}" has no passed run on ${BRANCH}. Run it on ${BRANCH} and wait for green.`;
  const at = `${run.head_sha.slice(0, 8)} ${run.html_url ?? ''}`.trim();
  if (run.conclusion !== 'success') return `"${name}" is red: its newest finished run is "${run.conclusion}" (${at}).`;
  const changed = changedSince(run.head_sha);
  if (changed === null) return `"${name}" last passed on a commit that is not in this release's history (${at}). Run it on ${BRANCH}.`;
  if (changed.length) {
    const some = changed.slice(0, 5).join(', ') + (changed.length > 5 ? `, and ${changed.length - 5} more` : '');
    return `"${name}" has not passed on this code: ${changed.length} file(s) it watches changed since its last green run (${at}): ${some}. Wait for its run, or start it on ${BRANCH}.`;
  }
  return null;
}

function main() {
  const repo = process.env.GITHUB_REPOSITORY;
  const sha = process.env.GITHUB_SHA;
  if (!repo || !sha) throw new Error('GITHUB_REPOSITORY and GITHUB_SHA must be set.');
  const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
  let failed = false;
  for (const { file, name } of TEST_WORKFLOWS) {
    const watched = watchedPaths(readFileSync(resolve(root, '.github/workflows', file), 'utf8'));
    // No status filter: GitHub's lags behind (release-production.yml, 28 Nov 2026), so the filtering is here.
    const answer = execFileSync('gh', ['api', `repos/${repo}/actions/workflows/${file}/runs?branch=${BRANCH}&per_page=100`], {
      encoding: 'utf8',
      maxBuffer: 32 * 1024 * 1024,
    });
    const changedSince = (from) => {
      if (from === sha) return [];
      if (spawnSync('git', ['merge-base', '--is-ancestor', from, sha], { cwd: root }).status !== 0) return null;
      const diff = execFileSync('git', ['diff', '--name-only', from, sha, '--', ...watched.map((p) => `:(glob)${p}`)], {
        cwd: root,
        encoding: 'utf8',
      });
      return diff.split('\n').filter(Boolean);
    };
    const why = refusal(name, JSON.parse(answer).workflow_runs, changedSince);
    if (why) failed = true;
    console.log(why ? `::error::${why}` : `${name}: green for this release.`);
  }
  process.exit(failed ? 1 : 0);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
