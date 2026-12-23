/**
 * Link previews for shared links: a task (/task/<id>) and a person's public profile (/profile/<id>). The page the
 * app serves, with that task's or person's own Open Graph words in its <head>, so WhatsApp, Telegram and X show
 * them instead of the generic TaskDrop card.
 *
 * Only what any visitor may already see is used, read through the same guest reads the website uses before
 * sign-in (supabase/functions/api/guest.ts):
 *   - a task: op getTask (open posts only, no address, no poster, no money columns): title, budget, rough area;
 *   - a person: op getProfile (guest_profile: the public card, place cut to the area) and op publicProfileStats
 *     (jobs done): name, what they work in, rating, jobs done, rough area. Never a phone, email, exact place or bio.
 * Everything is HTML-escaped (pageHtml does it). On any problem the plain index.html is returned unchanged, so a
 * person opening the link always gets the normal app.
 *
 * Plain .mjs with injected fetch, so it runs from Node tests. Served by the Vercel routes api/task-og.mjs and
 * api/profile-og.mjs, and on Cloudflare by cloudflare/link-preview-worker.mjs (the same words on both hosts).
 */
import { pageHtml } from '../apps/mobile/scripts/web-route-pages.mjs';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const isTaskId = (s) => typeof s === 'string' && UUID.test(s);
export const isId = isTaskId;

/** The link kinds that get a preview, and the address each one lives at. */
export const LINK_KINDS = { task: '/task/', profile: '/profile/' };

/**
 * The link-preview robots. vercel.json sends only these to the preview routes (a test keeps the two equal), and the
 * Cloudflare Worker checks the same list, so people always get the plain app page straight from the files.
 * No `.*` around it here: with one, a long User-Agent takes the Worker far too long to check (R17). Vercel matches the
 * whole header, so vercel.json keeps the `.*` at both ends.
 */
export const LINK_BOTS =
  /(WhatsApp|facebookexternalhit|Facebot|Twitterbot|TelegramBot|Slackbot|Discordbot|LinkedInBot|SkypeUriPreview|Pinterest|redditbot|Applebot|Googlebot|bingbot)/;

/** Same rules as apps/mobile/src/lib/place.ts roughPlace (a test keeps them equal). */
export function roughPlace(label) {
  if (!label) return null;
  if (/^remote$/i.test(label.trim())) return 'Remote';
  const parts = label
    .split(',')
    // A PIN code can sit inside a part ("Karnataka 560038"); it is never shown.
    .map((x) => x.replace(/\b\d{6}\b/g, '').replace(/\s+/g, ' ').trim())
    .filter(Boolean)
    // Country, PIN codes, bare numbers and coordinates say nothing to a person.
    .filter((x) => !/^india$/i.test(x))
    // A lone article ("The") is a cut-off building name, not a place (12 Dec phone check).
    .filter((x) => !/^(the|a|an)$/i.test(x))
    .filter((x) => !/^[\d\s./#-]+$/.test(x))
    // Door-level pieces: house, flat, plot, door, block numbers, "#45", "12/3".
    .filter((x) => !/^(flat|house|h\.?\s?no|door|plot|apt|apartment|block|shop|floor|wing|room|unit)\b|^#|\bfloor\b/i.test(x))
    // The same, later in the piece: "Green Valley flat 12", "Lake View Block B-4".
    .filter((x) => !/\b(flat|house|h\.?\s?no|door|plot|apt|apartment|block|shop|wing|room|unit)\b\.?\s*(no\b\.?|number\b)?\s*#?\s*[a-z]?\s*-?\s*\d/i.test(x))
    // "12/3", and a bare door code: "B-402", "402A", "H 12".
    .filter((x) => !/^\d+[a-z]?\s*[/-]|^[a-z]{0,3}\s*[-/]?\s*\d+\s*[-/]?\s*[a-z]?$/i.test(x))
    // A landmark points at the door as well as a number does.
    .filter((x) => !/^(near|opp|opposite|behind|beside|next to|in front of)\b/i.test(x))
    // "Ward 104 Kondapur" -> "Kondapur"; "5th Cross, ..." is a street, not an area.
    .map((x) => x.replace(/^ward\s*\d+\s*/i, '').trim())
    .filter((x) => x && !/^\d+(st|nd|rd|th)?\s+(cross|main|street|lane|road)\b/i.test(x))
    // "402 Sai Nagar" -> "Sai Nagar": a leading house number is not part of the name.
    .map((x) => x.replace(/^#?\d+[a-z]?(?:[/-]\d+[a-z]?)*\s+(?=[a-z])/i, '').trim())
    // A street, not an area: "Road No 36", "Jubilee Hills Road", "MG Road".
    .filter((x) => x && !/^(road|rd)\.?\s*(no\.?|number)?\s*\d*$/i.test(x) && !/\b(road|rd|street|st|lane|cross|main|avenue|ave|highway|marg|path)\.?$/i.test(x))
    // A building or society name followed by the area: keep the area.
    .filter((x) => !/\b(residency|residences|apartments?|towers?|enclave|society|heights|villas?|nivas|complex|building|plaza|arcade|chambers|bhavan|mansion|hostel)\b/i.test(x));
  // The state says nothing a neighbour needs: "Kondapur, Hyderabad, Telangana" is "Kondapur, Hyderabad".
  const noState = parts.filter((x) => !STATE.test(x));
  const shown = noState.length > 0 ? noState : parts;
  if (shown.length === 0) return null;
  return shown.slice(-2).join(', ');
}

const STATE = new RegExp(
  '^(andhra pradesh|arunachal pradesh|assam|bihar|chhattisgarh|goa|gujarat|haryana|himachal pradesh|jharkhand|karnataka|kerala|' +
    'madhya pradesh|maharashtra|manipur|meghalaya|mizoram|nagaland|odisha|punjab|rajasthan|sikkim|tamil nadu|telangana|tripura|' +
    'uttar pradesh|uttarakhand|west bengal|delhi|new delhi|chandigarh|puducherry|jammu and kashmir|ladakh)$',
  'i',
);

/** "₹1,500" from paise; null when there is no budget to show. */
export function budgetText(minor) {
  if (typeof minor !== 'number' || !Number.isFinite(minor) || minor <= 0) return null;
  return `₹${Math.round(minor / 100).toLocaleString('en-IN')}`;
}

const oneLine = (s, max) => {
  const raw = typeof s === 'string' ? s.replace(/\s+/g, ' ').trim() : '';
  return raw.length > max ? `${raw.slice(0, max - 1).trimEnd()}…` : raw;
};

/** The title and description of a task's preview. Null when there is no task to describe. */
export function taskPreview(task) {
  const title = task ? oneLine(task.title, 90) : '';
  if (!title) return null;
  const budget = budgetText(task.benchmark_minor);
  const area = roughPlace(typeof task.loc_label === 'string' ? task.loc_label : null);
  const facts = [budget ? `Budget ${budget}` : null, area].filter(Boolean).join(' · ');
  const description = facts ? `${facts}. Send an offer on TaskDrop.` : 'Send an offer on TaskDrop.';
  return { title, description };
}

/** "★ 4.8 (12 reviews)" when there are reviews to count. */
function ratingText(avg, count) {
  const n = Number(count);
  const a = Number(avg);
  if (!Number.isFinite(n) || n <= 0 || !Number.isFinite(a) || a <= 0) return null;
  return `★ ${(Math.round(a * 10) / 10).toFixed(1)} (${n} review${n === 1 ? '' : 's'})`;
}

/**
 * The title and description of a person's preview, from their public card (guest_profile) and, when it came back,
 * their public numbers (publicProfileStats). Null when there is nobody to describe.
 */
export function profilePreview(person, stats = null) {
  if (!person || typeof person !== 'object') return null;
  const name = oneLine(person.display_name, 60) || (typeof person.username === 'string' && /^[a-z0-9_.]{2,30}$/i.test(person.username) ? `@${person.username}` : '');
  if (!name) return null;
  const skills = Array.isArray(person.skills) ? person.skills.filter((s) => typeof s === 'string' && s.trim()).map((s) => oneLine(s, 30)) : [];
  const helper = skills.length > 0 || Boolean(person.worker_onboarded_at);
  const rating = helper
    ? ratingText(person.worker_rating_avg, person.worker_rating_count) ?? ratingText(person.poster_rating_avg, person.poster_rating_count)
    : ratingText(person.poster_rating_avg, person.poster_rating_count);
  const done = Number(stats?.jobsDone);
  const jobs = Number.isFinite(done) && done > 0 ? `${done} job${done === 1 ? '' : 's'} done` : null;
  const area = roughPlace(typeof person.loc_label === 'string' ? person.loc_label : null);
  const works = skills.length ? `Works in ${skills.slice(0, 3).join(', ')}${skills.length > 3 ? ' and more' : ''}` : null;
  const facts = [works, rating, jobs, area].filter(Boolean).join(' · ');
  const close = helper ? 'Hire them on TaskDrop.' : 'On TaskDrop.';
  return { title: name, description: facts ? `${facts}. ${close}` : close };
}

function withPreview(indexHtml, kind, id, words, origin) {
  if (!words || !isId(id) || !LINK_KINDS[kind]) return indexHtml;
  const page = { path: `${LINK_KINDS[kind]}${id}`, title: `${words.title} · TaskDrop`, description: words.description, heading: words.title };
  const html = pageHtml(indexHtml, page, { site: { origin, canonical: null, production: false } });
  // A task or a person is not a page for search engines; the preview does not need it to be.
  return /<meta\s+name="robots"/i.test(html) ? html : html.replace(/<\/head>/i, '<meta name="robots" content="noindex"></head>');
}

/** The app page with this task's preview words; the original page when there is nothing to say. */
export function previewHtml(indexHtml, task, taskId, origin) {
  return withPreview(indexHtml, 'task', taskId, taskPreview(task), origin);
}

/** The app page with this person's preview words; the original page when there is nothing to say. */
export function profileHtml(indexHtml, person, stats, userId, origin) {
  return withPreview(indexHtml, 'profile', userId, profilePreview(person, stats), origin);
}

/** One guest read (POST /functions/v1/api/<group>/<op>). Null when it fails, times out or says no. */
export async function guestRead(group, op, args, { fetchImpl = fetch, supabaseUrl, anonKey, timeoutMs = 3000 } = {}) {
  if (!supabaseUrl || !anonKey) return null;
  try {
    const res = await fetchImpl(`${supabaseUrl.replace(/\/+$/, '')}/functions/v1/api/${group}/${op}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', apikey: anonKey, authorization: `Bearer ${anonKey}` },
      body: JSON.stringify({ op, args }),
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) return null;
    const reply = await res.json();
    return reply && reply.ok && reply.data && typeof reply.data === 'object' ? reply.data : null;
  } catch {
    return null;
  }
}

/** Read one task as a guest. Null when it is not there, not open, or the read fails. */
export async function readTask(taskId, opts = {}) {
  if (!isId(taskId)) return null;
  return guestRead('tasks', 'getTask', { taskId }, opts);
}

/** Read one person's public card and numbers as a guest. Null when there is no card; stats may be null. */
export async function readProfile(userId, opts = {}) {
  if (!isId(userId)) return null;
  const [person, stats] = await Promise.all([
    guestRead('profile', 'getProfile', { userId }, opts),
    guestRead('reviews', 'publicProfileStats', { userId }, opts),
  ]);
  return person ? { person, stats } : null;
}

const keysOf = (env) => ({
  supabaseUrl: env.EXPO_PUBLIC_SUPABASE_URL || env.NEXT_PUBLIC_SUPABASE_URL,
  anonKey: env.EXPO_PUBLIC_SUPABASE_ANON_KEY || env.NEXT_PUBLIC_SUPABASE_ANON_KEY,
});

/**
 * The preview page for one link, built on the app page `index`: { body, cache }. `body` is `index` unchanged when
 * the id is bad, the kind unknown, the read fails or there is nothing to describe. Used by both hosts.
 */
export async function previewFor({ kind = 'task', id, origin, index }, env = {}, fetchImpl = fetch) {
  const plain = { body: index, cache: 'public, s-maxage=60, stale-while-revalidate=60' };
  if (!LINK_KINDS[kind] || !isId(id)) return plain;
  try {
    const opts = { fetchImpl, ...keysOf(env) };
    let body = index;
    if (kind === 'task') {
      const task = await readTask(id, opts);
      if (task) body = previewHtml(index, task, id, origin);
    } else {
      const found = await readProfile(id, opts);
      if (found) body = profileHtml(index, found.person, found.stats, id, origin);
    }
    return body === index ? plain : { body, cache: 'public, s-maxage=300, stale-while-revalidate=600' };
  } catch {
    return plain;
  }
}

// Only our own addresses: on Vercel the page is fetched from this host, so an unknown host would be a server-side
// fetch to somewhere else. taskdrop.in, www, the Vercel project addresses, the two Cloudflare Workers' workers.dev
// addresses, and localhost for tests.
const HOST =
  /^(?:(?:(?:www|staging)\.)?taskdrop\.in|taskdrop[a-z0-9-]*\.vercel\.app|taskdrop-(?:staging|production)\.hitendureacts\.workers\.dev|localhost(?::\d+)?|127\.0\.0\.1(?::\d+)?)$/i;
export const isOwnHost = (host) => HOST.test(String(host ?? ''));

/**
 * Answer one request on Vercel: { status, headers, body }. `host` and `proto` say where this deployment is served,
 * so the page is read from the same deployment (a static /index.html) and og:url points at the address that was
 * shared.
 */
export async function handle({ kind = 'task', id, host, proto = 'https' }, env = {}, fetchImpl = fetch) {
  const base = `${proto === 'http' ? 'http' : 'https'}://${host}`;
  const headers = { 'content-type': 'text/html; charset=utf-8' };
  if (!isOwnHost(host)) return { status: 404, headers, body: '' };
  let index;
  try {
    const r = await fetchImpl(`${base}/index.html`, { signal: AbortSignal.timeout(4000) });
    if (!r.ok) return { status: 502, headers: { 'cache-control': 'no-store' }, body: 'Try again in a moment.' };
    index = await r.text();
  } catch {
    return { status: 502, headers: { 'cache-control': 'no-store' }, body: 'Try again in a moment.' };
  }
  const { body, cache } = await previewFor({ kind, id, origin: base, index }, env, fetchImpl);
  return { status: 200, headers: { ...headers, 'cache-control': cache }, body };
}

/** A Vercel route for one link kind (api/task-og.mjs, api/profile-og.mjs). */
export function vercelRoute(kind) {
  return async function handler(req, res) {
    const host = String(req.headers['x-forwarded-host'] || req.headers.host || '').split(',')[0].trim();
    const proto = String(req.headers['x-forwarded-proto'] || 'https').split(',')[0].trim();
    const id = String(req.query?.id ?? '');
    const out = await handle({ kind, id, host, proto }, process.env);
    res.statusCode = out.status;
    for (const [k, v] of Object.entries(out.headers)) res.setHeader(k, v);
    res.end(out.body);
  };
}
