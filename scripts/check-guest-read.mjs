#!/usr/bin/env node
/**
 * A signed-out read must be answered 200 with the public key this build carries (found 16 Dec 2026).
 *
 * The browser tests run signed out. The server treats only its own public key as a guest. The repository variable
 * EXPO_PUBLIC_SUPABASE_ANON_KEY once held the other (legacy JWT) form of the project's public key, so every guest read
 * in those runs was refused 401 and nobody saw it. This asks the live project one public read the way the signed-out app
 * does (the key in `apikey`, no Authorization) and fails with a plain message unless it answers 200.
 *
 *   EXPO_PUBLIC_SUPABASE_URL=... EXPO_PUBLIC_SUPABASE_ANON_KEY=... node scripts/check-guest-read.mjs
 */
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';

/** @returns {Promise<{ ok: boolean, why: string }>} Never includes the key. */
export async function guestReadProblem(url, key, doFetch = fetch) {
  if (!url || !key) return { ok: false, why: 'EXPO_PUBLIC_SUPABASE_URL and EXPO_PUBLIC_SUPABASE_ANON_KEY must both be set.' };
  let res;
  try {
    res = await doFetch(`${url.replace(/\/$/, '')}/functions/v1/api`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', apikey: key },
      body: JSON.stringify({ op: 'liveCounts', args: {} }),
    });
  } catch {
    return { ok: false, why: 'The project could not be reached.' };
  }
  if (res.status === 200) return { ok: true, why: 'A signed-out read was answered 200.' };
  return {
    ok: false,
    why: `A signed-out read was answered ${res.status}, not 200. The key in EXPO_PUBLIC_SUPABASE_ANON_KEY is not the public key the server accepts as a guest (use the publishable key, sb_publishable_..., not the legacy anon JWT), so every browser test would run as a refused guest.`,
  };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const r = await guestReadProblem(process.env.EXPO_PUBLIC_SUPABASE_URL, process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY);
  console.log(r.ok ? r.why : `::error::${r.why}`);
  process.exit(r.ok ? 0 : 1);
}
