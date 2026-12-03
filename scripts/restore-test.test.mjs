import assert from 'node:assert/strict';
import { test } from 'node:test';
import { copyCounter, failedTables, mustRestore } from './restore-test.mjs';

test('counts the rows of each COPY block, and nothing outside one', () => {
  const c = copyCounter();
  for (const line of [
    'SET statement_timeout = 0;',
    'COPY public.tasks (id, title) FROM stdin;',
    '1\tfix a tap',
    '2\tCOPY public.fake (x) FROM stdin;',
    '\\.',
    'COPY auth.users (id) FROM stdin;',
    '\\.',
    "SELECT pg_catalog.setval('public.x_seq', 3, true);",
  ]) c.line(line);
  assert.deepEqual([...c.rows], [['public.tasks', 2], ['auth.users', 0]]);
});

test('reads the failed tables from pg_restore messages, by name only', () => {
  const stderr = [
    'pg_restore: from TOC entry 4021; 0 16490 TABLE DATA auth sessions postgres',
    'pg_restore: error: COPY failed for table "sessions": ERROR:  something with data',
    'pg_restore: from TOC entry 4100; 0 17001 TABLE DATA public tasks postgres',
  ].join('\n');
  assert.deepEqual(failedTables(stderr), ['auth.sessions', 'public.tasks']);
});

test('our tables and the accounts must restore; the services’ own bookkeeping only warns', () => {
  assert.ok(mustRestore('public.tasks'));
  assert.ok(mustRestore('private.cron_jobs'));
  assert.ok(mustRestore('auth.users'));
  assert.ok(!mustRestore('auth.schema_migrations'));
  assert.ok(!mustRestore('storage.migrations'));
});
