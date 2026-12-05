import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { copyCounter, failedTables, mustRestore } from './restore-test.mjs';

// A release's createdAt is the tagged commit's date, the same for every copy in the backups repository.
test('the backup jobs age copies by when they were published, never by createdAt', () => {
  for (const name of ['production-backup.yml', 'production-restore-test.yml']) {
    const text = readFileSync(new URL(`../.github/workflows/${name}`, import.meta.url), 'utf8');
    assert.ok(!/(--json [^\n]*|\.)createdAt/.test(text), name);
    assert.ok(text.includes('publishedAt'), name);
  }
});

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

test('names the failed tables from the entry numbers, which pg_restore gives without a schema', () => {
  const list = [
    ';     Dumped by pg_dump version: 17',
    '4021; 0 16490 TABLE DATA auth sessions supabase_auth_admin',
    '4100; 0 17001 TABLE DATA public tasks postgres',
  ].join('\n');
  const stderr = [
    'pg_restore: from TOC entry 4021; 0 16490 TABLE DATA sessions supabase_auth_admin',
    'pg_restore: error: COPY failed for table "sessions": ERROR:  something with data',
    'pg_restore: from TOC entry 4100; 0 17001 TABLE DATA tasks postgres',
    'pg_restore: from TOC entry 9; 0 1 TABLE DATA other postgres',
  ].join('\n');
  assert.deepEqual(failedTables(stderr, list), ['auth.sessions', 'entry 9', 'public.tasks']);
});

test('our tables and the accounts must restore; the services’ own bookkeeping only warns', () => {
  assert.ok(mustRestore('public.tasks'));
  assert.ok(mustRestore('private.cron_jobs'));
  assert.ok(mustRestore('auth.users'));
  assert.ok(!mustRestore('auth.schema_migrations'));
  assert.ok(!mustRestore('storage.migrations'));
});
