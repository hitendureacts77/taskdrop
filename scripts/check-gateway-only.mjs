#!/usr/bin/env node
/**
 * Gateway-only check: the app may reach its data through our own server and nothing else.
 *
 * The app's one door to the database is the `api` Edge Function (supabase/functions/api), plus a
 * short list of other server functions that each do one job (payments, place search, sign-in,
 * app config). Sign-in itself goes to Supabase Auth, and live updates arrive as private pings
 * (lib/live.ts) that carry no row. Anything else -- a table read with `supabase.from(...)`, a
 * database function called with `.rpc(...)`, a Storage bucket opened from the app, a raw
 * `/rest/v1` address, a table-change subscription -- would go round the gateway: its checks, its
 * rate limits, the admin switches, and the lockdown (migration 312, the same statements as
 * supabase/lockdown/gateway_only.sql) that refuses such requests outright.
 *
 * It also checks the server side of the door: every Edge Function client made with the public key
 * that reads data must send the gateway header, and no migration after 312 may switch the lockdown
 * off, send raw table changes again, or hand profiles.payout_upi back (H3, H13).
 *
 * `npm test` runs all three scans (see check-gateway-only.test.mjs), so a new direct path or an
 * undone lockdown fails CI before it ships.
 *
 *   node scripts/check-gateway-only.mjs        prints every problem, exit 1 if there is one
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

/** Server functions the app may call by name. Each one checks the caller itself. */
export const ALLOWED_FUNCTIONS = ['api', 'app-config', 'app-download', 'app-media', 'places-search', 'ai-helper', 'razorpay', 'money', 'password-auth', 'phone-auth'];

/** The one file that makes the Supabase client (sign-in and function calls only). */
const CLIENT_FILE = 'lib/supabase.ts';
/** The one file that subscribes to the private per-person ping channel. */
const LIVE_FILE = 'lib/live.ts';

const RULES = [
  { re: /\bsupabase\s*\.\s*(from|rpc|schema)\s*\(/g, why: (m) => `reads the database directly (supabase.${m[1]})` },
  { re: /\.rpc\s*\(/g, why: () => 'calls a database function directly (.rpc)' },
  { re: /\bsupabase\s*\.\s*storage\b/g, why: () => 'opens Storage directly; ask the api for a signed upload or link' },
  { re: /\/(rest|storage|graphql)\/v1\b/g, why: (m) => `calls the database service address /${m[1]}/v1` },
  { re: /postgres_changes/g, why: () => 'subscribes to raw table changes; use the private pings in lib/live.ts' },
];

/**
 * Every place in one file that goes round the gateway.
 * @param {string} path the file's path under apps/mobile/src, with forward slashes
 * @param {string} text the file's source
 * @returns {{ path: string, line: number, why: string }[]}
 */
export function bypassesIn(path, text) {
  const out = [];
  const at = (index) => text.slice(0, index).split('\n').length;
  for (const rule of RULES) {
    for (const m of text.matchAll(rule.re)) out.push({ path, line: at(m.index), why: rule.why(m) });
  }
  for (const m of text.matchAll(/functions\s*\.\s*invoke\s*\(\s*['"`]([^'"`]+)['"`]/g)) {
    if (!ALLOWED_FUNCTIONS.includes(m[1])) out.push({ path, line: at(m.index), why: `calls the function "${m[1]}", which is not on the list` });
  }
  for (const m of text.matchAll(/\/functions\/v1\/([A-Za-z0-9_-]+)/g)) {
    if (!ALLOWED_FUNCTIONS.includes(m[1])) out.push({ path, line: at(m.index), why: `calls the function "${m[1]}", which is not on the list` });
  }
  if (path !== CLIENT_FILE) {
    for (const m of text.matchAll(/\bcreateClient\s*\(/g)) out.push({ path, line: at(m.index), why: `makes its own Supabase client; use ${CLIENT_FILE}` });
  }
  if (path !== LIVE_FILE) {
    for (const m of text.matchAll(/\.channel\s*\(/g)) out.push({ path, line: at(m.index), why: `opens a live channel; only ${LIVE_FILE} may` });
  }
  return out.sort((a, b) => a.line - b.line);
}

/** Every bypass in the app's source, tests left out. */
export function scanApp(root) {
  const files = [];
  const walk = (d) => {
    for (const f of readdirSync(d)) {
      const p = join(d, f);
      if (statSync(p).isDirectory()) walk(p);
      else if (/\.(ts|tsx|js|jsx)$/.test(f) && !/\.test\.[jt]sx?$/.test(f)) files.push(p);
    }
  };
  walk(root);
  return files.flatMap((p) => bypassesIn(relative(root, p).split('\\').join('/'), readFileSync(p, 'utf8')));
}

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..');
export const APP_SRC = join(REPO, 'apps/mobile/src');
export const FUNCTIONS_SRC = join(REPO, 'supabase/functions');
export const MIGRATIONS_DIR = join(REPO, 'supabase/migrations');

// ------------------------------------------------------------------------------------------------------------
// The server side of the same door. Since migration 312 the database refuses every data request that has
// neither the service role nor the x-taskdrop-gateway header. Two things would break that quietly:
//   - an Edge Function client made with the public key that reads data without the header (it would fail for
//     every caller the moment it ships), and
//   - a later migration that switches the lockdown off again, sends raw table changes, or hands
//     profiles.payout_upi back to signed-in people (H3, H13).
// ------------------------------------------------------------------------------------------------------------

/** The migration that switches the lockdown on for staging and production alike. */
export const LOCKDOWN_MIGRATION = '20261204060300_312_gateway_lockdown.sql';
/** The migration that hides payout_upi (H13). */
export const PAYOUT_UPI_MIGRATION = '20261204060310_312b_payout_upi_hidden.sql';

/** The text of `name(` ... `)` starting at `open` (the index of the opening parenthesis), strings skipped roughly. */
function callArgs(text, open) {
  let depth = 0;
  let quote = '';
  for (let i = open; i < text.length; i++) {
    const c = text[i];
    if (quote) {
      if (c === '\\') i++;
      else if (c === quote) quote = '';
      continue;
    }
    if (c === '"' || c === "'" || c === '`') quote = c;
    else if (c === '(') depth++;
    else if (c === ')' && --depth === 0) return text.slice(open + 1, i);
  }
  return text.slice(open + 1);
}

/** The second top-level argument of an argument list. */
function secondArg(args) {
  let depth = 0;
  let start = -1;
  for (let i = 0; i < args.length; i++) {
    const c = args[i];
    if ('([{'.includes(c)) depth++;
    else if (')]}'.includes(c)) depth--;
    else if (c === ',' && depth === 0) {
      if (start < 0) start = i + 1;
      else return args.slice(start, i).trim();
    }
  }
  return start < 0 ? '' : args.slice(start).trim();
}

/**
 * Every Edge Function client that would be refused by the lockdown: made with a key that is not the service
 * role, without the gateway header, and then used for a table, a database function or Storage.
 * @param {string} path the file's path under supabase/functions
 * @param {string} text the file's source
 */
export function functionBypassesIn(path, text) {
  const out = [];
  const at = (index) => text.slice(0, index).split('\n').length;
  for (const m of text.matchAll(/\b(?:(?:const|let)\s+([A-Za-z_$][\w$]*)\s*=\s*)?createClient\s*(?:<[^>]*>)?\s*\(/g)) {
    const args = callArgs(text, m.index + m[0].length - 1);
    const key = secondArg(args);
    const isService =
      /SERVICE_ROLE|serviceKey|serviceRole|SECRET_KEY/.test(key) ||
      (/^[A-Za-z_$][\w$]*$/.test(key) && new RegExp(`\\b${key}\\s*=\\s*[^;\\n]*SERVICE_ROLE`).test(text));
    if (isService || /gatewayHeaders\s*\(/.test(args)) continue;
    const name = m[1];
    const used = name
      ? new RegExp(`\\b${name.replace(/\$/g, '\\$')}\\s*\\.\\s*(from|rpc|schema|storage)\\b`).test(text)
      : true; // a client returned or passed on unnamed cannot be followed: it must carry the header or the service key
    if (used) out.push({ path, line: at(m.index), why: `a ${name ? `"${name}" ` : ''}client without the service key or gatewayHeaders() reads data: the lockdown (migration 312) refuses it` });
  }
  return out;
}

/** Every such client in the Edge Functions, tests left out. */
export function scanFunctions(root = FUNCTIONS_SRC) {
  return sourceFiles(root).flatMap((p) => functionBypassesIn(relative(root, p).split('\\').join('/'), readFileSync(p, 'utf8')));
}

/** Statements in a later migration that would undo the lockdown or hand payout_upi back. */
const UNDO_RULES = [
  { re: /\breset\s+pgrst\.db_pre_request\b/gi, why: 'switches the gateway check off (H3)' },
  { re: /\bpgrst\.db_pre_request\s*(?:=|\bto\b)\s*'(?!private\.require_gateway')[^']*'/gi, why: 'points the gateway check somewhere else (H3)' },
  { re: /\breset\s+pgrst\.openapi_mode\b|\bpgrst\.openapi_mode\s*(?:=|\bto\b)\s*'(?!disabled')[^']*'/gi, why: 'serves the schema description again' },
  { re: /\balter\s+role\s+authenticator\s+reset\s+all\b/gi, why: 'resets every PostgREST setting, the gateway check with them (H3)' },
  { re: /\b(?:drop|create\s+or\s+replace)\s+function\s+(?:if\s+exists\s+)?private\.require_gateway\b/gi, why: 'changes the gateway check itself; review it, then move LOCKDOWN_MIGRATION in scripts/check-gateway-only.mjs' },
  { re: /\balter\s+publication\s+supabase_realtime\s+(?:add|set)\b[^;]*\bpublic\b/gi, why: 'sends raw table changes out (use the private pings)' },
  { re: /\bgrant\s+[^;]*\bpayout_upi\b[^;]*\bto\b/gi, why: 'hands payout_upi back (H13)' },
  { re: /\bgrant\s+(?:select|all)(?:\s+privileges)?\s*(?:,[^;(]*)?\s+on\s+(?:table\s+)?(?:public\.)?profiles\s+to\b[^;]*\b(?:authenticated|anon|public)\b/gi, why: 'grants every column of profiles, payout_upi with them (H13); grant named columns instead' },
  { re: /\bgrant\s+(?:select|all)(?:\s+privileges)?\s+on\s+all\s+tables\s+in\s+schema\s+public\s+to\s+[^;]*\b(?:authenticated|anon|public)\b/gi, why: 'grants every table and column to callers, payout_upi with them (H13)' },
];

/** Drops `-- ...` comments so a quoted undo recipe is not mistaken for a statement. */
const stripSqlComments = (sql) => sql.replace(/--[^\n]*/g, (c) => ' '.repeat(c.length));

/**
 * Lockdown problems in the migrations: the lockdown migration missing or changed, or a later migration undoing it.
 * @param {{ name: string, text: string }[]} migrations every migration file, any order
 */
export function lockdownProblems(migrations) {
  const out = [];
  const sorted = [...migrations].sort((a, b) => a.name.localeCompare(b.name));
  const lock = sorted.find((m) => m.name === LOCKDOWN_MIGRATION);
  if (!lock) out.push({ path: LOCKDOWN_MIGRATION, line: 0, why: 'the lockdown migration is missing' });
  else {
    const sql = stripSqlComments(lock.text);
    if (!/alter\s+role\s+authenticator\s+set\s+pgrst\.db_pre_request\s*=\s*'private\.require_gateway'/i.test(sql)) out.push({ path: lock.name, line: 0, why: 'no longer switches the gateway check on' });
    if (!/alter\s+role\s+authenticator\s+set\s+pgrst\.openapi_mode\s*=\s*'disabled'/i.test(sql)) out.push({ path: lock.name, line: 0, why: 'no longer turns the schema description off' });
    if (!/alter\s+publication\s+supabase_realtime\s+drop\s+table/i.test(sql)) out.push({ path: lock.name, line: 0, why: 'no longer empties the realtime publication' });
  }
  if (!sorted.some((m) => m.name === PAYOUT_UPI_MIGRATION)) out.push({ path: PAYOUT_UPI_MIGRATION, line: 0, why: 'the migration that hides payout_upi is missing (H13)' });
  for (const m of sorted) {
    if (m.name <= PAYOUT_UPI_MIGRATION) continue;
    const sql = stripSqlComments(m.text);
    const at = (index) => sql.slice(0, index).split('\n').length;
    for (const rule of UNDO_RULES) {
      for (const hit of sql.matchAll(rule.re)) out.push({ path: m.name, line: at(hit.index), why: rule.why });
    }
  }
  return out.sort((a, b) => a.path.localeCompare(b.path) || a.line - b.line);
}

/** Lockdown problems in supabase/migrations. */
export function scanMigrations(dir = MIGRATIONS_DIR) {
  const migrations = readdirSync(dir)
    .filter((f) => f.endsWith('.sql'))
    .map((name) => ({ name, text: readFileSync(join(dir, name), 'utf8') }));
  return lockdownProblems(migrations).map((p) => ({ ...p, path: `supabase/migrations/${p.path}` }));
}

function sourceFiles(root) {
  const files = [];
  const walk = (d) => {
    for (const f of readdirSync(d)) {
      const p = join(d, f);
      if (statSync(p).isDirectory()) walk(p);
      else if (/\.(ts|tsx|js|jsx|mjs)$/.test(f) && !/\.test\.[cm]?[jt]sx?$/.test(f)) files.push(p);
    }
  };
  walk(root);
  return files;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const found = [
    ...scanApp(APP_SRC).map((b) => ({ ...b, path: `apps/mobile/src/${b.path}` })),
    ...scanFunctions(FUNCTIONS_SRC).map((b) => ({ ...b, path: `supabase/functions/${b.path}` })),
    ...scanMigrations(MIGRATIONS_DIR),
  ];
  for (const b of found) console.log(`${b.path}:${b.line}  ${b.why}`);
  console.log(found.length ? `\n${found.length} problem(s): a request path goes round the gateway or the lockdown is undone.` : 'Every request goes through the gateway, and the lockdown is in place.');
  process.exit(found.length ? 1 : 0);
}
