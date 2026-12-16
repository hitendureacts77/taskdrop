import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer } from 'node:net';
import test from 'node:test';
import { takeStagingSlot } from './staging-slot.mjs';

// Use a private test port. These tests never contact GitHub or the database.
async function testPort() {
  const server = createServer().listen(0, '127.0.0.1');
  await once(server, 'listening');
  const { port } = server.address();
  server.close();
  return port;
}
const response = (status) => Response.json({ workflow_runs: [{ id: 42, status }] });
const free = async () => response('completed');

test('GitHub Actions does not wait on its own test job', async () => {
  const release = await takeStagingSlot({ actions: true, request: assert.fail });
  release();
});

test('only one local suite runs, with the slot reusable after release', async () => {
  const port = await testPort();
  const options = { port, actions: false, request: free };
  const release = await takeStagingSlot(options);
  try {
    await assert.rejects(takeStagingSlot({ ...options, request: assert.fail }), /slot .* busy/);
  } finally {
    release();
  }
  (await takeStagingSlot(options))();
});

test('both cloud suites block local starts while queued or running, then free the slot', async () => {
  const port = await testPort();
  for (const file of ['e2e.yml', 'two-person.yml']) {
    for (const status of ['queued', 'pending', 'in_progress']) {
      const request = async (url) => url.includes('/' + file + '/') ? response(status) : free();
      await assert.rejects(takeStagingSlot({ port, actions: false, request }), /GitHub run 42/);
    }
  }
  (await takeStagingSlot({ port, actions: false, request: free }))();
});

test('an unavailable GitHub check never starts a suite or leaks the local slot', async () => {
  const port = await testPort();
  const request = async () => new Response(null, { status: 503 });
  await assert.rejects(takeStagingSlot({ port, actions: false, request }), /HTTP 503/);
  (await takeStagingSlot({ port, actions: false, request: free }))();
});

test('when the public API is rate limited the CLI check still blocks a busy suite', async () => {
  const port = await testPort();
  for (const status of [403, 429]) {
    const request = async () => new Response(null, { status });
    const lookup = (path) => path.includes('/two-person.yml/') ? [{ id: 55, status: 'queued' }] : [];
    await assert.rejects(takeStagingSlot({ port, actions: false, request, lookup }), /GitHub run 55/);
  }
});
