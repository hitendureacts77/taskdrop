// node --test scripts/check-gateway-only.test.mjs
import assert from 'node:assert/strict';
import test from 'node:test';
import {
  APP_SRC, bypassesIn, functionBypassesIn, LOCKDOWN_MIGRATION, lockdownProblems, PAYOUT_UPI_MIGRATION, scanApp, scanFunctions,
  scanMigrations,
} from './check-gateway-only.mjs';

const whys = (path, text) => bypassesIn(path, text).map((b) => b.why);

test('the app today goes through the gateway only', () => {
  assert.deepEqual(scanApp(APP_SRC), []);
});

test('a direct table read, database function or Storage call is a bypass', () => {
  assert.equal(whys('data/x.ts', "await supabase.from('settings').select('*')").length, 1);
  assert.equal(whys('data/x.ts', "await supabase\n  .from('tasks')\n  .select('id')").length, 1);
  assert.ok(whys('data/x.ts', "await supabase.rpc('get_my_tasks')").length >= 1);
  assert.equal(whys('data/x.ts', "await supabase.storage.from('task-media').upload(p, f)").length, 1);
  assert.equal(bypassesIn('data/x.ts', "const a = 1;\nawait supabase.from('t')")[0].line, 2);
});

test('raw service addresses and table-change feeds are bypasses', () => {
  assert.equal(whys('lib/x.ts', 'fetch(`${base}/rest/v1/tasks`)').length, 1);
  assert.equal(whys('lib/x.ts', 'fetch(`${base}/storage/v1/object/x`)').length, 1);
  assert.ok(whys('lib/live.ts', "ch.on('postgres_changes', { table: 'messages' }, cb)").length === 1);
});

test('only the listed server functions may be called', () => {
  assert.deepEqual(whys('lib/x.ts', "supabase.functions.invoke('api', { body })"), []);
  assert.deepEqual(whys('lib/x.ts', 'fetch(`${base}/functions/v1/app-config?${q}`)'), []);
  assert.equal(whys('lib/x.ts', "supabase.functions.invoke('some-other-function', { body })").length, 1);
  assert.equal(whys('lib/x.ts', 'fetch(`${base}/functions/v1/inngest`)').length, 1);
});

test('one client file and one live file', () => {
  assert.deepEqual(whys('lib/supabase.ts', 'export const supabase = createClient(url, key)'), []);
  assert.equal(whys('screens/X.tsx', 'const c = createClient(url, key)').length, 1);
  assert.deepEqual(whys('lib/live.ts', "supabase.channel(`user:${uid}`, { config: { private: true } })"), []);
  assert.equal(whys('screens/X.tsx', "supabase.channel('room')").length, 1);
});

test('Array.from and friends are not database calls', () => {
  assert.deepEqual(whys('lib/x.ts', 'Array.from(set); Buffer.from(s); AsyncStorage.getItem(k)'), []);
});

// ---- the server side (migration 312) --------------------------------------------------------------------------

const fwhys = (text) => functionBypassesIn('x/index.ts', text).map((b) => b.why);

test('the Edge Functions today send the header or use the service key', () => {
  assert.deepEqual(scanFunctions(), []);
});

test('a public-key client that reads data without the header is refused by the lockdown', () => {
  assert.equal(fwhys('const db = createClient(url, anonKey, { global: { headers: { Authorization: a } } });\nawait db.from("tasks").select("id");').length, 1);
  assert.equal(fwhys('const db = createClient(url, Deno.env.get("SUPABASE_ANON_KEY")!, {});\nawait db\n  .rpc("x");').length, 1);
  assert.equal(fwhys('return createClient(url, anonKey);').length, 1);
});

test('the header, the service key or a sign-in-only client is fine', () => {
  assert.deepEqual(fwhys('const db = createClient(url, anonKey, { global: { headers: { Authorization: a, ...(await gatewayHeaders()) } } });\nawait db.from("t");'), []);
  assert.deepEqual(fwhys('const admin = createClient(url, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {});\nawait admin.from("t");'), []);
  assert.deepEqual(fwhys('const key = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");\nconst reader = createClient(url, key, {});\nawait reader.from("t");'), []);
  assert.deepEqual(fwhys('const asCaller = createClient(url, anonKey, { global: { headers: h } });\nawait asCaller.auth.getUser();'), []);
});

const LOCK_SQL = `alter role authenticator set pgrst.db_pre_request = 'private.require_gateway';
alter role authenticator set pgrst.openapi_mode = 'disabled';
execute format('alter publication supabase_realtime drop table %I.%I', s, t);`;
const base = () => [
  { name: '20261005100000_083_api_gateway.sql', text: 'create or replace function private.require_gateway() returns void as $$ $$;' },
  { name: LOCKDOWN_MIGRATION, text: LOCK_SQL },
  { name: PAYOUT_UPI_MIGRATION, text: 'revoke select on public.profiles from authenticated;' },
];
const later = (text) => [...base(), { name: '20261231000000_999_later.sql', text }];
const lwhys = (migs) => lockdownProblems(migs).map((p) => p.why);

test('the migrations today keep the lockdown', () => {
  assert.deepEqual(scanMigrations(), []);
  assert.deepEqual(lwhys(base()), []);
});

test('the lockdown migrations must exist and keep their statements', () => {
  assert.ok(lwhys(base().filter((m) => m.name !== LOCKDOWN_MIGRATION)).length >= 1);
  assert.ok(lwhys(base().filter((m) => m.name !== PAYOUT_UPI_MIGRATION)).length >= 1);
  const gutted = base().map((m) => (m.name === LOCKDOWN_MIGRATION ? { ...m, text: `-- ${LOCK_SQL.split('\n').join('\n-- ')}` } : m));
  assert.equal(lwhys(gutted).length, 3);
});

test('a later migration may not undo the lockdown or reopen payout_upi', () => {
  assert.equal(lwhys(later('alter role authenticator reset pgrst.db_pre_request;')).length, 1);
  assert.equal(lwhys(later("alter role authenticator set pgrst.db_pre_request = 'public.other';")).length, 1);
  assert.equal(lwhys(later("alter role authenticator set pgrst.openapi_mode = 'follow-privileges';")).length, 1);
  assert.equal(lwhys(later('alter role authenticator reset all;')).length, 1);
  assert.equal(lwhys(later('alter publication supabase_realtime add table public.messages;')).length, 1);
  assert.equal(lwhys(later('grant select (payout_upi) on public.profiles to authenticated;')).length, 1);
  assert.equal(lwhys(later('grant select on public.profiles to authenticated;')).length, 1);
  assert.equal(lwhys(later('grant all on all tables in schema public to anon, authenticated;')).length, 1);
  assert.equal(lwhys(later('create or replace function private.require_gateway() returns void as $$ $$;')).length, 1);
});

test('ordinary later migrations and quoted undo recipes pass', () => {
  assert.deepEqual(lwhys(later('grant select (earn_goal) on public.profiles to authenticated;\ngrant all on table public.profiles to service_role;')), []);
  assert.deepEqual(lwhys(later('-- to undo: alter role authenticator reset pgrst.db_pre_request;\nselect 1;')), []);
  assert.deepEqual(lwhys(later('grant select on public.tasks to authenticated;')), []);
});
