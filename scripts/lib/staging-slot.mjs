// Round 11 L2-2: the browser and admin suites plus a manual walk saturated
// the staging database. GitHub serializes its two full suites. Before a local
// run, exclude other local runs and check the same two workflows on GitHub.
import { createServer } from 'node:net';
import { once } from 'node:events';
import { execFileSync } from 'node:child_process';
import { TEST_WORKFLOWS } from '../release-test-gate.mjs';

const runs = 'repos/hitendureacts77/taskdrop/actions/workflows';

// A shared office IP can exhaust the public request quota. Let the GitHub
// CLI handle its own credentials. Never read or print a token here.
function viaCli(path) {
  try {
    return JSON.parse(execFileSync('gh', [
      'api', '--hostname', 'github.com', path,
      '--jq', '[.workflow_runs[] | select(.status != "completed") | {id,status}]',
    ], { encoding: 'utf8', timeout: 15000, stdio: ['ignore', 'pipe', 'ignore'] }));
  } catch {
    throw new Error('GitHub rate limit or access error. Sign in with gh or retry later.');
  }
}

export async function takeStagingSlot({
  actions = process.env.GITHUB_ACTIONS === 'true',
  request = fetch,
  lookup = viaCli,
  port = 48179,
} = {}) {
  // GitHub already queues e2e and two-person. Never wait on our own run.
  if (actions) return () => {};

  // The OS releases the loopback port even after a crash or Ctrl+C. There
  // is no protocol and no data to read or write. Worktrees share the slot.
  const slot = createServer((client) => client.destroy());
  try {
    slot.listen({ host: '127.0.0.1', port, exclusive: true });
    await once(slot, 'listening');
  } catch (error) {
    if (error.code !== 'EADDRINUSE') throw error;
    throw new Error(`Staging tests cannot start. Local slot ${port} is busy. Retry after the other suite finishes.`);
  }
  slot.unref();
  try {
    for (const { file, name } of TEST_WORKFLOWS) {
      // Query the public repository without a token. GitHub's status filter
      // can lag behind, so inspect the runs directly, across all branches.
      const path = `${runs}/${file}/runs?per_page=100`;
      const response = await request(`https://api.github.com/${path}`, { signal: AbortSignal.timeout(10000) });
      const limited = response.status === 403 || response.status === 429;
      if (!response.ok && !limited) throw new Error(`Unable to check ${name} on GitHub (HTTP ${response.status}). Retry later.`);
      const jobs = limited ? lookup(path) : (await response.json()).workflow_runs;
      const busy = jobs.find((run) => run.status !== 'completed');
      if (busy) throw new Error(`${name} is ${busy.status} (GitHub run ${busy.id}). Retry when the staging queue is clear.`);
    }
    return () => slot.close();
  } catch (error) {
    slot.close();
    throw error;
  }
}
