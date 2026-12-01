/**
 * Link preview for a shared task (/task/<id>): the page the app serves, with that task's own Open Graph words in
 * its <head>, so WhatsApp, Telegram and X show the task instead of the generic TaskDrop card.
 *
 * Only what any visitor may already see is used: the task's title, budget and rough area, read through the same
 * guest read the website uses before sign-in (op getTask, supabase/functions/api/guest.ts: open posts only, no
 * address, no poster, no money columns). Everything is HTML-escaped (pageHtml does it). On any problem the plain
 * index.html is returned unchanged, so a person opening the link always gets the normal app.
 *
 * Plain .mjs with injected fetch, so it runs from Node tests. The Vercel route is api/task-og.mjs.
 */
import { pageHtml } from '../apps/mobile/scripts/web-route-pages.mjs';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const isTaskId = (s) => typeof s === 'string' && UUID.test(s);

/** Same rules as apps/mobile/src/lib/place.ts roughPlace (a test keeps them equal). */
export function roughPlace(label) {
  if (!label) return null;
  if (/^remote$/i.test(label.trim())) return 'Remote';
  const parts = label
    .split(',')
    .map((x) => x.trim())
    .filter(Boolean)
    .filter((x) => !/^india$/i.test(x))
    .filter((x) => !/^[\d\s./#-]+$/.test(x))
    .filter((x) => !/^(flat|house|h\.?\s?no|door|plot|apt|apartment|block|shop|floor|#)\b/i.test(x))
    .filter((x) => !/^\d+[a-z]?\s*[/-]/i.test(x))
    .map((x) => x.replace(/^ward\s*\d+\s*/i, '').trim())
    .filter((x) => x && !/^\d+(st|nd|rd|th)?\s+(cross|main|street|lane|road)\b/i.test(x))
    .filter((x) => !/\b(residency|apartments?|towers?|enclave|society|heights|villa|nivas|complex)\b/i.test(x));
  if (parts.length === 0) return null;
  return parts.slice(-2).join(', ');
}

/** "₹1,500" from paise; null when there is no budget to show. */
export function budgetText(minor) {
  if (typeof minor !== 'number' || !Number.isFinite(minor) || minor <= 0) return null;
  return `₹${Math.round(minor / 100).toLocaleString('en-IN')}`;
}

/** The title and description of a task's preview. Null when there is no task to describe. */
export function taskPreview(task) {
  const raw = task && typeof task.title === 'string' ? task.title.replace(/\s+/g, ' ').trim() : '';
  if (!raw) return null;
  const title = raw.length > 90 ? `${raw.slice(0, 89).trimEnd()}…` : raw;
  const budget = budgetText(task.benchmark_minor);
  const area = roughPlace(typeof task.loc_label === 'string' ? task.loc_label : null);
  const facts = [budget ? `Budget ${budget}` : null, area].filter(Boolean).join(' · ');
  const description = facts ? `${facts}. Send an offer on TaskDrop.` : 'Send an offer on TaskDrop.';
  return { title, description };
}

/** The app page with this task's preview words; the original page when there is nothing to say. */
export function previewHtml(indexHtml, task, taskId, origin) {
  const p = taskPreview(task);
  if (!p || !isTaskId(taskId)) return indexHtml;
  const page = { path: `/task/${taskId}`, title: `${p.title} · TaskDrop`, description: p.description, heading: p.title };
  const html = pageHtml(indexHtml, page, { site: { origin, canonical: null, production: false } });
  // A task is not a page for search engines; the preview does not need it to be.
  return /<meta\s+name="robots"/i.test(html) ? html : html.replace(/<\/head>/i, '<meta name="robots" content="noindex"></head>');
}

/** Read one task as a guest. Null when it is not there, not open, or the read fails. */
export async function readTask(taskId, { fetchImpl = fetch, supabaseUrl, anonKey, timeoutMs = 3000 } = {}) {
  if (!supabaseUrl || !anonKey || !isTaskId(taskId)) return null;
  try {
    const res = await fetchImpl(`${supabaseUrl.replace(/\/+$/, '')}/functions/v1/api/tasks/getTask`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', apikey: anonKey, authorization: `Bearer ${anonKey}` },
      body: JSON.stringify({ op: 'getTask', args: { taskId } }),
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) return null;
    const reply = await res.json();
    return reply && reply.ok && reply.data && typeof reply.data === 'object' ? reply.data : null;
  } catch {
    return null;
  }
}

// Only our own addresses: the page is fetched from this host, so an unknown host would be a server-side fetch to
// somewhere else. taskdrop.in, www, the Vercel project addresses, and localhost for tests.
const HOST = /^(?:(?:www\.)?taskdrop\.in|taskdrop[a-z0-9-]*\.vercel\.app|localhost(?::\d+)?|127\.0\.0\.1(?::\d+)?)$/i;

/**
 * Answer one request: { status, headers, body }. `host` and `proto` say where this deployment is served, so the
 * page is read from the same deployment (a static /index.html) and og:url points at the address that was shared.
 */
export async function handle({ id, host, proto = 'https' }, env = {}, fetchImpl = fetch) {
  const base = `${proto === 'http' ? 'http' : 'https'}://${host}`;
  const headers = { 'content-type': 'text/html; charset=utf-8' };
  if (!HOST.test(String(host ?? ''))) return { status: 404, headers, body: '' };
  let index;
  try {
    const r = await fetchImpl(`${base}/index.html`, { signal: AbortSignal.timeout(4000) });
    if (!r.ok) return { status: 502, headers: { 'cache-control': 'no-store' }, body: 'Try again in a moment.' };
    index = await r.text();
  } catch {
    return { status: 502, headers: { 'cache-control': 'no-store' }, body: 'Try again in a moment.' };
  }
  let body = index;
  let cache = 'public, s-maxage=60, stale-while-revalidate=60';
  try {
    const task = await readTask(id, {
      fetchImpl,
      supabaseUrl: env.EXPO_PUBLIC_SUPABASE_URL || env.NEXT_PUBLIC_SUPABASE_URL,
      anonKey: env.EXPO_PUBLIC_SUPABASE_ANON_KEY || env.NEXT_PUBLIC_SUPABASE_ANON_KEY,
    });
    if (task) {
      body = previewHtml(index, task, id, base);
      cache = 'public, s-maxage=300, stale-while-revalidate=600';
    }
  } catch {
    body = index;
  }
  return { status: 200, headers: { ...headers, 'cache-control': cache }, body };
}
