#!/usr/bin/env node
/**
 * Moves phone accounts made earlier to the current form of their sign-in address (migration 411,
 * private.move_phone_addresses; supabase/functions/_shared/phoneAddress.ts).
 *
 * It runs AFTER the Edge Functions (and, in production, after the admin): they read both forms, so a phone sign-in
 * works before, during and after the move. Staging runs it in scripts/deploy-staging-backend.mjs. Running it again changes nothing. Prints counts only, never an address.
 *
 *   DATABASE_URL=postgresql://... node scripts/move-phone-addresses.mjs                 the test project or localhost
 *   PRODUCTION_DEPLOY=1 PROD_SUPABASE_DB_PASSWORD=... node scripts/move-phone-addresses.mjs --production
 *        run only by the last job of .github/workflows/release-production.yml (the same gate as deploy-migrations.mjs)
 */
import { productionUrl, withDb } from "./lib/db.mjs";

const production = process.argv.includes("--production");
const url = production && process.env.PROD_SUPABASE_DB_PASSWORD
  ? productionUrl(process.env.PROD_SUPABASE_DB_PASSWORD, process.env.PROD_SUPABASE_POOLER_HOST)
  : process.env.DATABASE_URL;
if (!url) {
  console.error("Set DATABASE_URL (the test project's connection string).");
  process.exit(2);
}

const moved = await withDb(
  url,
  async (c) => (await c.query("select private.move_phone_addresses() as r")).rows[0].r,
  { production: production ? "only" : false },
);
console.log(`ok  - phone sign-in addresses: ${moved.users} account(s) and ${moved.identities} identity(ies) moved, ${moved.left} left`);
if (moved.left > 0) {
  console.error("Some numbers have an account on both forms. Look at them by hand (private.move_phone_addresses, migration 411).");
  process.exit(1);
}
