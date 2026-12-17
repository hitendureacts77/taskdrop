/**
 * Every Edge Function must be able to start: fails when any of them, or a file they load, uses a name that is not there.
 *   node scripts/check-functions-load.mjs        (needs deno on the path, or DENO="npx --yes deno@2")
 * Why: `api` still has older type errors, so it is not in the full type-check, and a forgotten import there passed every
 * check and then answered 500 to every call (17 Dec 2026). Other type errors are left to `deno check` in ci.yml.
 */
import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync } from 'node:fs';

const MISSING = new Set(['TS2304', 'TS2305', 'TS2306', 'TS2307', 'TS2503', 'TS2552', 'TS2613', 'TS2614', 'TS2724', 'TS18004']);
const DENO = process.env.DENO ?? 'deno';
const root = 'supabase/functions';
const entries = readdirSync(root).map((d) => `${root}/${d}/index.ts`).filter((f) => existsSync(f));
let bad = 0;
for (const f of entries) {
  const r = spawnSync(`${DENO} check --node-modules-dir=none ${f}`, { shell: true, encoding: 'utf8', env: { ...process.env, NO_COLOR: '1' } });
  const out = `${r.stdout}${r.stderr}`;
  const codes = [...out.matchAll(/^(TS\d+) \[ERROR\]: (.*)$/gm)];
  const missing = codes.filter((m) => MISSING.has(m[1]));
  // Failed without a type error: deno is not there, or a file or package could not be loaded. Never a pass.
  if (missing.length || (r.status !== 0 && codes.length === 0)) {
    bad++;
    console.error(`${f}: ${missing.length ? missing.map((m) => `${m[1]} ${m[2]}`).join('; ') : out.trim().slice(0, 400)}`);
  }
}
if (!entries.length || bad) { console.error(`${bad} of ${entries.length} functions cannot start.`); process.exit(1); }
console.log(`${entries.length} functions: no missing names.`);
