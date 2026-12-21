/**
 * Closes the "[e2e..." test tasks a Playwright run left OPEN, so they stop showing in the public "Just posted"
 * strip on staging (12 Dec phone check: "[e2e] top up menu ..." stayed open when a run was cut short or a
 * cancel was refused, because the in-test cleanup (e2e/helpers.ts tidyE2eTasks) only runs when the run lives
 * to its afterAll and it ignored a refused cancel).
 *
 *   npm run e2e:close-tasks     (also runs by itself after every Playwright run, via e2e/global-teardown.ts)
 *
 * It goes through the app's own cancel_task function, acting as each task's poster, so every rule and refund of a
 * normal cancel still applies. Only OPEN tasks (nobody hired, no money held) older than 10 minutes are touched,
 * so a run going on in parallel is left alone. Needs DATABASE_URL; only the test project and localhost are
 * accepted (scripts/lib/db.mjs). Without it the script says so and stops without an error.
 */
import { describeTarget, withDb } from "./lib/db.mjs";
import { titlePatterns } from "./lib/e2eTitles.mjs";

const url = process.env.DATABASE_URL;
if (!url) {
  console.warn('WARNING: DATABASE_URL is not set, so the open test tasks ("[e2e]", "[flow-13x]", "CSP check test", "Cloudflare staging check") were NOT closed and stay public on staging. Run `npm run e2e:close-tasks` with it set.');
  process.exit(0);
}

const result = await withDb(url, async (db) => {
  const open = await db.query(
    "select id, poster_id from public.tasks where title like any($1::text[]) and status = 'OPEN' and created_at < now() - interval '10 minutes'",
    [titlePatterns()],
  );
  let closed = 0;
  let failed = 0;
  for (const t of open.rows) {
    try {
      await db.query("begin");
      await db.query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify({ sub: t.poster_id, role: "authenticated" })]);
      await db.query("select public.cancel_task($1, 'End-to-end test cleanup.')", [t.id]);
      await db.query("commit");
      closed++;
    } catch (e) {
      await db.query("rollback").catch(() => {});
      failed++;
      console.warn(`Could not close ${t.id}: ${e instanceof Error ? e.message : e}`);
    }
  }
  return { closed, failed };
});
console.log(`Closed ${result.closed} open test task(s) on ${describeTarget(url)}${result.failed ? `, ${result.failed} refused` : ""}.`);
