/**
 * Cloudflare Worker for the user web app (wrangler.staging.jsonc, wrangler.production.jsonc): link previews for a
 * shared task or profile, the same as the Vercel routes api/task-og.mjs and api/profile-og.mjs give.
 *
 * It runs only for /task/* and /profile/* (assets.run_worker_first); every other address is served straight from
 * the static files. Here the request first gets the normal answer from the files (env.ASSETS: _redirects turns the
 * address into the app page, _headers adds the security headers). Only a link-preview robot (LINK_BOTS) asking for
 * /task/<uuid> or /profile/<uuid> on one of our own addresses gets that page back with the task's or person's own
 * words in its head (previewFor in api/_taskOg.mjs: guest reads only, everything escaped). Anything else, or any
 * problem, returns the normal answer unchanged.
 *
 * EXPO_PUBLIC_SUPABASE_URL and EXPO_PUBLIC_SUPABASE_ANON_KEY (the public key already in the web bundle) come from
 * `wrangler deploy --var` in .github/workflows/web-deploy.yml; without them every link gets the plain page.
 */
import { LINK_BOTS, LINK_KINDS, isId, isOwnHost, previewFor } from '../api/_taskOg.mjs';

/** { kind, id } for /task/<id> or /profile/<id> (one trailing slash allowed); null for anything else. */
export function linkOf(pathname) {
  for (const [kind, prefix] of Object.entries(LINK_KINDS)) {
    if (!pathname.startsWith(prefix)) continue;
    const id = pathname.slice(prefix.length).replace(/\/$/, '');
    return isId(id) ? { kind, id: id.toLowerCase() } : null;
  }
  return null;
}

/** The Worker's answer to one request. `fetchImpl` is injected by tests. */
export async function respond(request, env, fetchImpl = fetch) {
  const plain = await env.ASSETS.fetch(request);
  try {
    if (request.method !== 'GET') return plain;
    const url = new URL(request.url);
    const link = linkOf(url.pathname);
    if (!link || !LINK_BOTS.test(request.headers.get('user-agent') ?? '') || !isOwnHost(url.host)) return plain;
    if (!plain.ok || !/text\/html/i.test(plain.headers.get('content-type') ?? '')) return plain;
    const index = await plain.clone().text();
    const { body, cache } = await previewFor({ ...link, origin: url.origin, index }, env, fetchImpl);
    if (body === index) return plain;
    const headers = new Headers(plain.headers);
    for (const h of ['content-length', 'content-encoding', 'etag', 'last-modified']) headers.delete(h);
    headers.set('content-type', 'text/html; charset=utf-8');
    headers.set('cache-control', cache);
    return new Response(body, { status: 200, headers });
  } catch {
    return plain;
  }
}

export default {
  fetch: (request, env) => respond(request, env),
};
