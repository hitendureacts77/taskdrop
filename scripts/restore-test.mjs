#!/usr/bin/env node
/**
 * Restore test of the nightly production copy (review H9; docs/RELEASE.md sections 7 and 8).
 * Run by .github/workflows/production-restore-test.yml against the runner's throwaway database, never anything else.
 *
 * It rehearses section 7: tables built from the code (`supabase db start` has applied the migrations), then the
 * copy's data only. Then it checks that every table holds as many rows as the copy does, and a few facts that must
 * be true of a sound copy.
 *
 * THE LOG IS PUBLIC and the data is real people's: only table names, check names and pass/fail are ever printed.
 * No row, value or row count leaves this script, and pg_restore's own messages are never echoed (a failed COPY
 * quotes the line it choked on).
 *
 *   DATABASE_URL=postgresql://supabase_admin:postgres@127.0.0.1:54322/postgres \
 *     node scripts/restore-test.mjs <db.dump>
 */
import { spawn, spawnSync } from 'node:child_process';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';

/** The restore must work for these; a problem anywhere else (the services' own bookkeeping) is a warning. */
export const mustRestore = (table) => /^(public|private)\./.test(table) || table === 'auth.users' || table === 'auth.identities';

/** Reads `pg_restore -f -` output line by line and counts the rows of each table's COPY block. Pure. */
export function copyCounter() {
  const rows = new Map();
  let table = null;
  return {
    rows,
    line(text) {
      if (table) {
        if (text === '\\.') table = null;
        else rows.set(table, rows.get(table) + 1);
        return;
      }
      const m = /^COPY (\S+) (?:\(.*\) )?FROM stdin;$/.exec(text);
      if (m) {
        table = m[1].replaceAll('"', '');
        if (!rows.has(table)) rows.set(table, 0);
      }
    },
  };
}

/**
 * The tables pg_restore says it failed on. Names only. Its error gives the entry's number but not the schema
 * ("from TOC entry 4021; ... TABLE DATA sessions owner"), so `pg_restore --list` gives the full name.
 */
export function failedTables(stderr, list) {
  const names = new Map();
  for (const m of list.matchAll(/^(\d+); \d+ \d+ TABLE DATA (\S+) (\S+)/gm)) names.set(m[1], `${m[2]}.${m[3]}`);
  const failed = new Set();
  for (const m of stderr.matchAll(/from TOC entry (\d+); \d+ \d+ TABLE DATA/g)) failed.add(names.get(m[1]) ?? `entry ${m[1]}`);
  return [...failed].sort();
}

const quoted = (table) => table.split('.').map((p) => `"${p.replaceAll('"', '""')}"`).join('.');

async function countCopyRows(dump) {
  const child = spawn('pg_restore', ['--data-only', '--file=-', dump], { stdio: ['ignore', 'pipe', 'ignore'] });
  const counter = copyCounter();
  const done = new Promise((resolve, reject) => {
    child.on('error', reject);
    child.on('close', resolve);
  });
  for await (const text of createInterface({ input: child.stdout, crlfDelay: Infinity })) counter.line(text);
  if ((await done) !== 0) throw new Error('pg_restore could not read the copy');
  return counter.rows;
}

/** Facts a sound copy must satisfy. Each query answers one boolean; a table that is not there is skipped. */
const SANITY = [
  ['there is at least one sign-in account', ['auth.users'], 'select exists (select 1 from auth.users)'],
  ['every profile belongs to a sign-in account', ['public.profiles', 'auth.users'], 'select not exists (select 1 from public.profiles p left join auth.users u on u.id = p.id where u.id is null)'],
  ['the app settings are there', ['public.settings'], 'select exists (select 1 from public.settings)'],
  ['the migration history is there', ['supabase_migrations.schema_migrations'], 'select exists (select 1 from supabase_migrations.schema_migrations)'],
];

async function main() {
  const dump = process.argv[2];
  const url = process.env.DATABASE_URL ?? '';
  if (!dump || !url) throw new Error('usage: DATABASE_URL=<throwaway database> node scripts/restore-test.mjs <db.dump>');
  // Never anywhere but the runner's own throwaway database: this empties every table first.
  if (!['127.0.0.1', 'localhost'].includes(new URL(url).hostname)) throw new Error('refusing: DATABASE_URL is not a database on this computer');

  const { default: pg } = await import('pg');
  const wanted = await countCopyRows(dump);
  console.log(`the copy holds data for ${wanted.size} tables`);

  const db = new pg.Client({ connectionString: url });
  await db.connect();
  const problems = [];
  const warnings = [];
  try {
    const have = new Set(
      (await db.query("select schemaname || '.' || tablename as t from pg_tables")).rows.map((r) => r.t),
    );
    const missing = [...wanted.keys()].filter((t) => !have.has(t));
    for (const t of missing) (mustRestore(t) && wanted.get(t) > 0 ? problems : warnings).push(`${t}: in the copy, not built by the code`);

    // Real people's rows are about to be loaded into a database built with the app's timed jobs and its web calls
    // (push notifications): switch both off first, so nothing can run on the data or reach anyone. The workflow also
    // cuts the database off from the network.
    if ((await db.query("select to_regclass('cron.job') is not null as yes")).rows[0].yes) {
      await db.query('select cron.unschedule(jobid) from cron.job');
      if ((await db.query('select count(*) as n from cron.job')).rows[0].n !== '0') throw new Error('the timed jobs could not be removed');
    }
    await db.query('drop extension if exists pg_net cascade');

    // The migrations put their own seed rows in; the copy's rows replace them.
    const targets = [...wanted.keys()].filter((t) => have.has(t));
    await db.query("set session_replication_role = 'replica'");
    await db.query(`truncate ${targets.map(quoted).join(', ')} cascade`);

    const list = spawnSync('pg_restore', ['--list', dump], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
    // Only table data and sequence positions of the tables that exist here.
    const run = spawnSync('pg_restore', ['--data-only', '--no-owner', '--disable-triggers', `--dbname=${url}`, dump], {
      encoding: 'utf8',
      maxBuffer: 256 * 1024 * 1024,
    });
    if (list.status !== 0 || run.error) throw new Error('pg_restore did not run');
    for (const t of failedTables(run.stderr ?? '', list.stdout)) {
      // An entry the list cannot name counts as a failure: better to look than to pass.
      const serious = t.startsWith('entry ') || (mustRestore(t) && !missing.includes(t));
      (serious ? problems : warnings).push(`${t}: pg_restore reported an error`);
    }

    for (const t of targets) {
      const got = Number((await db.query(`select count(*) as n from ${quoted(t)}`)).rows[0].n);
      if (got !== wanted.get(t)) (mustRestore(t) ? problems : warnings).push(`${t}: row count differs from the copy`);
    }
    console.log(`${targets.length} tables compared with the copy`);

    for (const [name, needs, sql] of SANITY) {
      if (!needs.every((t) => have.has(t))) {
        console.log(`skip  ${name} (table not in this database)`);
        continue;
      }
      const ok = Object.values((await db.query(sql)).rows[0])[0] === true;
      console.log(`${ok ? 'ok    ' : 'FAIL  '}${name}`);
      if (!ok) problems.push(`check failed: ${name}`);
    }
  } finally {
    await db.end();
  }

  for (const w of warnings) console.log(`warning  ${w}`);
  for (const p of problems) console.log(`FAIL     ${p}`);
  console.log(problems.length ? `RESTORE FAILED: ${problems.length} problem(s)` : `RESTORE OK (${warnings.length} warning(s))`);
  process.exit(problems.length ? 1 : 0);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  // An error's message can quote data, so only its kind and Postgres code are printed.
  main().catch((e) => {
    console.error(`RESTORE FAILED: ${e?.code ? `database error ${e.code}` : String(e?.message ?? e).split('\n')[0]}`);
    process.exit(1);
  });
}
