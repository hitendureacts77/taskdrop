// Account deletion (3 Dec owner decision): City Hunt finds go with the account, and the screen says so.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8');

test('migration 311 deletes a deleted person\'s hunt finds, by trigger and for earlier deletions', () => {
  const sql = read('../../../../supabase/migrations/20261204050300_311_deletion_removes_hunt_finds.sql');
  assert.match(sql, /after update of deleted_at on public\.profiles/);
  assert.match(sql, /delete from public\.hunt_finds where finder_id = new\.id/);
  assert.match(sql, /drop trigger if exists hunt_finds_erase/);
  assert.match(sql, /delete from public\.hunt_finds f\s+using public\.profiles p[\s\S]*p\.deleted_at is not null/);
});

test('the delete-account screen warns about City Hunt finds in the card and the confirm dialog', () => {
  const src = read('../screens/AccountScreen.tsx').replace(/\s+/g, ' ');
  const warn = /Deleting your account removes everything: your profile, posts, chats, City Hunt finds, goals and saved items\./g;
  assert.equal((src.match(warn) ?? []).length, 2);
  assert.match(src, /Payment records are kept as the law requires/);
  assert.match(src, /can’t be undone/);
});
