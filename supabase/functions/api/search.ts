/**
 * Smart search (plan 1.19 row D): understand what someone is looking for, not only the words they typed.
 *
 * Three layers, ranked together by public.search_posts (migration 223):
 *   1. Words: the searcher's own words plus the words they stand for ("nal" -> tap, plumber), from CONCEPTS below,
 *      which carries everyday Indian English and Hinglish.
 *   2. Spelling slips: "plumbr" is read as "plumber" (fixWords here) and the database also matches close titles.
 *   3. Meaning: a 384-number fingerprint of the search and of each post from Supabase's built-in gte-small model,
 *      which runs inside this Edge Function at no cost. If the model is slow or missing, search runs on 1 and 2.
 *
 * Everything here except embed() and the two small caches (the model's fingerprints, and ranked ids) is pure and
 * tested in Node/Deno (search.test.ts).
 */

import { SmallCache, cacheKey } from "../_shared/smallCache.ts";

/** One kind of work people ask for, how they say it, and the words posts about it use. */
export type Concept = {
  id: string;
  /** The chip under the search box ("Searching for Plumbing"). */
  label: string;
  /** Words and phrases that point to it, English and Hinglish, lower case. */
  says: string[];
  /** Words a post about it tends to hold; added to the word search and the meaning fingerprint. */
  terms: string[];
  /** Close kinds of work, offered when nothing is found. */
  near?: string[];
};

export const CONCEPTS: Concept[] = [
  { id: "plumbing", label: "Plumbing", says: ["tap", "taps", "nal", "nalka", "plumber", "plumbing", "leak", "leaking", "leakage", "pipe", "pipes", "faucet", "sink", "drain", "blocked drain", "clogged", "toilet", "flush", "commode", "washbasin", "water tank", "tanki", "motor pump", "paani"], terms: ["plumber", "plumbing", "leak", "leaking", "pipe", "tap", "sink", "drain", "faucet", "bathroom", "washer"], near: ["handyman", "electrical"] },
  { id: "electrical", label: "Electrician", says: ["bijli", "electrician", "electric", "electrical", "wiring", "wire", "switch", "socket", "plug", "mcb", "fuse", "light", "tubelight", "fan", "ceiling fan", "regulator", "inverter", "geyser", "short circuit", "trips", "power cut"], terms: ["electrician", "electrical", "wiring", "switch", "socket", "fan", "light", "geyser", "inverter"], near: ["appliance", "handyman"] },
  { id: "ac", label: "AC repair", says: ["ac", "a/c", "aircon", "air conditioner", "air conditioning", "thanda", "cooling", "not cooling", "gas refill", "gas top up", "split ac", "window ac", "ac service"], terms: ["ac", "air conditioner", "cooling", "service", "gas", "refill", "split", "repair"], near: ["appliance", "electrical"] },
  { id: "appliance", label: "Appliance repair", says: ["fridge", "refrigerator", "washing machine", "microwave", "oven", "mixer", "grinder", "ro", "water purifier", "chimney", "dishwasher", "appliance"], terms: ["appliance", "repair", "fridge", "washing machine", "microwave", "service"], near: ["ac", "electrical"] },
  { id: "computer", label: "Computer repair", says: ["laptop", "computer", "pc", "desktop", "slow", "hang", "hanging", "virus", "windows", "format", "ssd", "ram", "macbook", "booting", "not starting", "blue screen"], terms: ["laptop", "computer", "pc", "repair", "slow", "virus", "windows", "ssd", "speed"], near: ["techhelp", "phone"] },
  { id: "phone", label: "Phone repair", says: ["mobile", "phone", "screen broken", "cracked screen", "battery", "charging port", "iphone", "android"], terms: ["phone", "mobile", "screen", "repair", "battery"], near: ["computer"] },
  { id: "techhelp", label: "Tech setup", says: ["wifi", "wi-fi", "router", "internet", "printer", "tv setup", "smart tv", "cctv", "camera install", "set up", "setup", "install app"], terms: ["setup", "install", "wifi", "router", "printer", "tv", "cctv"], near: ["computer"] },
  { id: "delivery", label: "Pickup and drop", says: ["parcel", "courier", "deliver", "delivery", "drop", "pick up", "pickup", "package", "send", "saman", "documents", "cake"], terms: ["delivery", "deliver", "parcel", "courier", "pickup", "drop", "package", "errand"], near: ["errands", "driver"] },
  { id: "errands", label: "Errands", says: ["errand", "queue", "line", "rto", "bank", "medicine", "medicines", "dawai", "pharmacy", "chemist", "grocery", "groceries", "sabzi", "kirana", "bill payment", "post office"], terms: ["errand", "queue", "medicine", "pharmacy", "grocery", "collect", "pickup"], near: ["delivery"] },
  { id: "cleaning", label: "Cleaning", says: ["clean", "cleaning", "cleaner", "maid", "bai", "kaamwali", "kaam wali", "safai", "jhadu", "pocha", "deep clean", "sofa cleaning", "bathroom cleaning", "dusting", "housekeeping"], terms: ["cleaning", "clean", "maid", "house", "deep", "dusting", "mopping"], near: ["pest", "cook"] },
  { id: "cook", label: "Cooking", says: ["cook", "cooking", "khana", "chef", "tiffin", "rasoi", "maharaj", "meal", "food"], terms: ["cook", "cooking", "meal", "food", "chef", "tiffin"], near: ["cleaning", "event"] },
  { id: "carpenter", label: "Carpentry", says: ["carpenter", "furniture", "almirah", "wardrobe", "cupboard", "bed", "door", "hinge", "assemble", "assembly", "ikea", "table", "chair", "shelf", "curtain rod", "badhai"], terms: ["carpenter", "furniture", "assemble", "wood", "door", "repair", "install"], near: ["handyman", "painter"] },
  { id: "handyman", label: "Handyman", says: ["handyman", "drill", "mount", "wall mount", "tv mount", "hang", "fix", "repair", "lock", "jammed"], terms: ["handyman", "drill", "mount", "install", "fix", "repair"], near: ["carpenter", "electrical"] },
  { id: "painter", label: "Painting", says: ["paint", "painting", "painter", "wall", "putty", "whitewash", "polish", "texture"], terms: ["paint", "painting", "painter", "wall", "colour"], near: ["carpenter"] },
  { id: "pest", label: "Pest control", says: ["pest", "cockroach", "cockroaches", "termite", "deemak", "keede", "rats", "mosquito", "bed bugs", "lizard"], terms: ["pest", "control", "cockroach", "termite", "spray"], near: ["cleaning"] },
  { id: "moving", label: "Shifting help", says: ["shifting", "shift", "packers", "movers", "moving", "relocate", "relocation", "tempo", "loading"], terms: ["shifting", "moving", "packers", "movers", "loading", "packing"], near: ["delivery", "driver"] },
  { id: "driver", label: "Driver", says: ["driver", "drive", "gaadi", "car", "chauffeur", "airport drop", "service centre"], terms: ["driver", "drive", "car", "pickup", "drop"], near: ["delivery"] },
  { id: "tutor", label: "Tutoring", says: ["tutor", "tuition", "teacher", "padhai", "homework", "maths", "math", "science", "english", "coaching", "exam", "class"], terms: ["tutor", "tuition", "teaching", "lessons", "homework", "class"], near: ["writing"] },
  { id: "design", label: "Design", says: ["logo", "design", "designer", "poster", "banner", "flyer", "canva", "photoshop", "illustration", "invitation card", "visiting card"], terms: ["design", "logo", "poster", "graphic", "banner"], near: ["video", "writing"] },
  { id: "video", label: "Video editing", says: ["video", "reel", "reels", "edit", "editing", "youtube", "shorts", "subtitles", "premiere"], terms: ["video", "editing", "edit", "reel", "youtube"], near: ["design", "photo"] },
  { id: "photo", label: "Photography", says: ["photo", "photos", "photographer", "photography", "shoot", "photoshoot", "pre wedding"], terms: ["photographer", "photography", "photo", "shoot"], near: ["video", "event"] },
  { id: "writing", label: "Writing", says: ["write", "writing", "content", "article", "blog", "resume", "cv", "cover letter", "translate", "translation", "proofread", "typing"], terms: ["writing", "content", "resume", "translation", "write"], near: ["dataentry", "design"] },
  { id: "dataentry", label: "Data entry", says: ["data entry", "excel", "spreadsheet", "google sheets", "typing", "copy paste", "pdf to excel"], terms: ["data", "entry", "excel", "spreadsheet", "typing"], near: ["writing"] },
  { id: "beauty", label: "Beauty", says: ["mehndi", "mehendi", "henna", "makeup", "make up", "parlour", "parlor", "facial", "haircut", "salon", "waxing", "threading", "bridal"], terms: ["makeup", "mehndi", "henna", "beauty", "bridal", "salon"], near: ["event", "photo"] },
  { id: "event", label: "Event help", says: ["wedding", "shaadi", "party", "birthday", "decoration", "decor", "event", "function", "catering", "puja", "pooja"], terms: ["event", "party", "decoration", "wedding", "birthday"], near: ["photo", "cook", "beauty"] },
  { id: "pet", label: "Pet care", says: ["pet", "dog", "kutta", "cat", "dog walk", "dog walking", "pet sitting", "grooming"], terms: ["pet", "dog", "walking", "sitting", "grooming"], near: ["errands"] },
  { id: "tailor", label: "Tailoring", says: ["tailor", "darzi", "stitch", "stitching", "alteration", "blouse", "kurta", "hem"], terms: ["tailor", "stitching", "alteration"], near: ["beauty"] },
  { id: "garden", label: "Gardening", says: ["garden", "gardener", "mali", "plants", "lawn", "grass", "pots", "terrace garden"], terms: ["garden", "gardening", "plants", "lawn"], near: ["cleaning"] },
  { id: "care", label: "Care at home", says: ["nurse", "caretaker", "attendant", "elderly", "old age", "babysitter", "nanny", "aaya", "patient care"], terms: ["care", "caretaker", "nurse", "elderly", "babysitting"], near: ["cook", "cleaning"] },
  { id: "fitness", label: "Fitness", says: ["yoga", "gym", "trainer", "fitness", "workout", "zumba", "personal trainer"], terms: ["yoga", "fitness", "trainer", "workout"], near: ["tutor"] },
];

const BY_ID = new Map(CONCEPTS.map((c) => [c.id, c]));

/**
 * Words that say nothing about the kind of work. Left out of the word search so "fix my tap" is about the tap, not
 * every post that says "fix". Kept when they are all there is.
 */
const FILLER = new Set([
  "a", "an", "the", "my", "me", "i", "im", "we", "our", "your", "you", "is", "are", "am", "be", "to", "for", "of", "in", "on",
  "at", "and", "or", "with", "from", "it", "this", "that", "some", "someone", "somebody", "anyone", "need", "needed", "needs",
  "want", "wanted", "looking", "help", "please", "pls", "plz", "urgent", "urgently", "today", "now", "asap", "get", "got",
  "do", "done", "doing", "can", "could", "who", "will", "would", "should", "near", "nearby", "home", "house", "fix", "fixed",
  "repair", "repairs", "work", "job", "jobs", "task", "tasks", "kaam", "ka", "ki", "ke", "ko", "hai", "nahi", "nahin", "kar",
  "raha", "rahi", "karna", "karo", "chahiye", "mera", "meri", "mujhe", "koi", "bhi", "aur", "se", "very", "not", "good",
]);

/** Every word the understanding knows, for spelling fixes. */
const VOCAB: string[] = [...new Set(CONCEPTS.flatMap((c) => [...c.says, ...c.terms]).flatMap((p) => p.split(/\s+/)).filter((w) => w.length >= 4))];
const KNOWN = new Set([...VOCAB, ...FILLER]);

export function normalize(q: string): string {
  return q.toLowerCase().replace(/a\/c/g, "ac").replace(/[^a-z0-9\s-]/g, " ").replace(/-/g, " ").replace(/\s+/g, " ").trim();
}

/** Edit distance, stopping early once it passes `max`. */
export function distance(a: string, b: string, max = 2): number {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    let best = i;
    for (let j = 1; j <= b.length; j++) {
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      best = Math.min(best, cur[j]);
    }
    if (best > max) return max + 1;
    prev = cur;
  }
  return prev[b.length];
}

/** "plumbr" -> "plumber". Only unknown words of 5+ letters, to the closest known word (1 slip, or 2 for 8+ letters). */
export function fixWord(w: string): string {
  if (w.length < 5 || KNOWN.has(w) || /\d/.test(w)) return w;
  const max = w.length >= 8 ? 2 : 1;
  let best: string | null = null;
  let bestD = max + 1;
  for (const v of VOCAB) {
    const d = distance(w, v, max);
    if (d < bestD) {
      best = v;
      bestD = d;
    }
  }
  return best ?? w;
}

export type Understanding = {
  /** What was typed, cleaned. */
  query: string;
  /** The query with spelling fixed, or null when nothing was fixed. */
  corrected: string | null;
  /** The searcher's own words that say something (no filler), spelling fixed. */
  words: string[];
  /** The words the matched kinds of work stand for. */
  expanded: string[];
  /** The kinds of work understood, as chips. */
  chips: { id: string; label: string }[];
  /** The text the meaning fingerprint is made from. */
  embedText: string;
};

const hasPhrase = (padded: string, phrase: string) => padded.includes(` ${phrase} `);

/** Every way a kind of work is said: the built-in words plus the catalog phrases staff keep (see catalogSynonyms). */
const saysOf = (c: Concept): string[] => {
  const extra = catalogSays.get(c.id);
  return extra ? [...c.says, ...extra] : c.says;
};

/**
 * The kinds of work some words point to, in CONCEPTS order. A kind met only through a vague word ("fix", "drop")
 * gives way to one met through a specific word.
 */
function conceptsIn(words: readonly string[], drop: ReadonlySet<string> = new Set()): Concept[] {
  const padded = ` ${words.join(" ")} `;
  const matched: Concept[] = [];
  for (const c of CONCEPTS) {
    if (drop.has(c.id)) continue;
    // Plural and "-ing" forms count: "pipes", "leaking".
    if (saysOf(c).some((s) => hasPhrase(padded, s) || (!s.includes(" ") && words.some((w) => w === `${s}s` || w === `${s}ing`)))) matched.push(c);
  }
  const specific = matched.filter((c) => saysOf(c).some((s) => hasPhrase(padded, s) && !FILLER.has(s)));
  return specific.length ? specific : matched;
}

// ---- catalog phrases (plan 1.19 row T): the other words staff keep for a skill or category ----

/** Catalog phrases learnt so far, by kind of work. Filled by refreshCatalogSynonyms; empty until then. */
let catalogSays = new Map<string, string[]>();

/** Catalog terms whose name alone does not say which kind of work they are (keys as termKey makes them). */
const TERM_CONCEPT: Record<string, string> = {
  "content writing": "writing",
  "event planning": "event",
  "graphic design": "design",
  "admin data entry": "dataentry",
  "design creative": "design",
  "tutoring education": "tutor",
  "writing content": "writing",
};

/** The same key the database uses for a term (private.catalog_norm): lower case, a-z 0-9, no "and", no plural s. */
export function termKey(label: string): string {
  return label.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim().split(" ")
    .filter((w) => w && w !== "and")
    .map((w) => (w.length > 3 && /[^s]s$/.test(w) ? w.slice(0, -1) : w))
    .join(" ");
}

/** The one kind of work a catalog term stands for, or null when it is broad ("Repairs & Maintenance") or unknown. */
export function conceptOfTerm(label: string): string | null {
  const key = termKey(label);
  if (!key) return null;
  if (TERM_CONCEPT[key]) return TERM_CONCEPT[key];
  for (const c of CONCEPTS) {
    if (termKey(c.label) === key || c.says.some((s) => termKey(s) === key)) return c.id;
  }
  return null;
}

export type CatalogPhrase = { phrase: string; label: string; status?: string | null };

/**
 * Catalog phrases as extra words for the kinds of work: "mistri" (a phrase of the skill Repairs) then finds
 * Handyman. A phrase the built-in words already place is left alone, so a broad term's phrases ("mobile repair"
 * under Repairs) never pull a search away from the specific kind (Phone repair). Pure; tested in search.test.ts.
 */
export function catalogSynonyms(rows: readonly CatalogPhrase[]): Map<string, string[]> {
  const out = new Map<string, string[]>();
  for (const r of rows) {
    if (!r || typeof r.phrase !== "string" || typeof r.label !== "string") continue;
    if (r.status != null && r.status !== "live") continue;
    const id = conceptOfTerm(r.label);
    const phrase = normalize(r.phrase).slice(0, 60);
    if (!id || phrase.length < 2) continue;
    if (staticConceptsIn(phrase.split(" ")).length) continue;
    const list = out.get(id) ?? [];
    if (!list.includes(phrase)) list.push(phrase);
    out.set(id, list);
  }
  return out;
}

/** conceptsIn with the built-in words only. */
function staticConceptsIn(words: readonly string[]): Concept[] {
  const saved = catalogSays;
  catalogSays = new Map();
  try {
    return conceptsIn(words);
  } finally {
    catalogSays = saved;
  }
}

/** Use these catalog phrases from now on (tests pass [] to reset). */
export function setCatalogPhrases(rows: readonly CatalogPhrase[]) {
  catalogSays = catalogSynonyms(rows);
}

const SYNONYMS_TTL_MS = 10 * 60 * 1000;
let synonymLoader: (() => Promise<CatalogPhrase[]>) | null = null;
let synonymsAt = 0;
let synonymsLoading: Promise<void> | null = null;

/** The api hands over how to read catalog phrases (service role). Absent in tests and without the service key. */
export function setCatalogLoader(loader: (() => Promise<CatalogPhrase[]>) | null) {
  synonymLoader = loader;
  synonymsAt = 0;
}

/**
 * Re-read catalog phrases when they are older than 10 minutes. Only an instance that has none yet waits, at most
 * `ms`; after that the read runs beside the search, which uses the phrases it already has (F9). A failed read is
 * tried again a minute later.
 */
export async function refreshCatalogSynonyms(ms = 600): Promise<void> {
  if (!synonymLoader || Date.now() - synonymsAt < SYNONYMS_TTL_MS) return;
  const loader = synonymLoader;
  synonymsLoading ??= loader()
    .then((rows) => {
      setCatalogPhrases(rows);
      synonymsAt = Date.now();
    })
    .catch(() => {
      synonymsAt = Date.now() - SYNONYMS_TTL_MS + 60_000;
    })
    .finally(() => {
      synonymsLoading = null;
    });
  if (synonymsAt) return;
  let timer: ReturnType<typeof setTimeout> | undefined;
  await Promise.race([synonymsLoading, new Promise<void>((resolve) => (timer = setTimeout(resolve, ms)))]);
  clearTimeout(timer);
}

/**
 * Read a search. `drop` removes chips the searcher took off; `exact` keeps their spelling as typed.
 */
export function understand(raw: string, opts: { drop?: readonly string[]; exact?: boolean } = {}): Understanding {
  const query = normalize(raw).slice(0, 200);
  const typed = query ? query.split(" ") : [];
  const fixed = opts.exact ? typed : typed.map(fixWord);
  const corrected = !opts.exact && fixed.join(" ") !== typed.join(" ") ? fixed.join(" ") : null;
  const text = fixed.join(" ");
  const chosen = conceptsIn(fixed, new Set(opts.drop ?? [])).slice(0, 3);

  const meaningful = fixed.filter((w) => !FILLER.has(w) && w.length >= 2);
  const words = meaningful.length ? meaningful : fixed.filter((w) => w.length >= 2);
  const expanded = [...new Set(chosen.flatMap((c) => c.terms))].filter((t) => !words.includes(t));
  const embedText = [text, ...chosen.map((c) => c.label.toLowerCase()), ...expanded.slice(0, 8)].join(" ").trim();
  return { query, corrected, words, expanded, chips: chosen.map((c) => ({ id: c.id, label: c.label })), embedText };
}

/** Kinds of work a partly typed search points to, for "Looks like you mean". */
export function suggestConcepts(raw: string, max = 3): Concept[] {
  const q = normalize(raw);
  if (q.length < 2) return [];
  const u = understand(q);
  const out = u.chips.map((c) => BY_ID.get(c.id)!).filter(Boolean);
  // Still typing: the last word may be the start of one ("plum" -> Plumbing).
  const last = q.split(" ").pop() ?? "";
  if (last.length >= 3) {
    for (const c of CONCEPTS) {
      if (out.length >= max) break;
      if (!out.includes(c) && (c.label.toLowerCase().startsWith(last) || saysOf(c).some((s) => s.startsWith(last)))) out.push(c);
    }
  }
  return out.slice(0, max);
}

/** Close kinds of work to offer when a search finds nothing. */
export function nearConcepts(chips: readonly { id: string }[], max = 2): Concept[] {
  const have = new Set(chips.map((c) => c.id));
  const out: Concept[] = [];
  for (const c of chips) {
    for (const id of BY_ID.get(c.id)?.near ?? []) {
      const n = BY_ID.get(id);
      if (n && !have.has(id) && !out.includes(n)) out.push(n);
    }
  }
  return out.slice(0, max);
}

export function conceptById(id: string): Concept | undefined {
  return BY_ID.get(id);
}

const wordIn = (text: string, w: string) => new RegExp(`(^|[^a-z0-9])${w.replace(/[^a-z0-9 ]/g, "")}(s|es|ing|ed)?([^a-z0-9]|$)`).test(text);

/**
 * How close in meaning a post must be when it matches on nothing else. The database default is 0.80 (settings
 * search_semantic_min), which let nonsense like "qzxwv nonsense" pull in a dozen tasks; this asks for more.
 * Passed to search_posts as p_semantic_min, so it needs no migration.
 */
export const SEMANTIC_MIN = 0.88;

/** True when every word of the search (or its spelling fix) is a word of the post's title: those come first. */
export function titleHasAll(row: { title?: unknown }, u: Understanding): boolean {
  if (!u.words.length) return false;
  const title = normalize(String(row.title ?? ""));
  return u.words.every((w) => wordIn(title, w));
}

/** How much of a description the line below reads. */
export const WHY_READS = 2_000;

/** The short grey line on a result card: why it came up. */
export function whyLine(row: { title?: unknown; description?: unknown; category?: unknown }, u: Understanding): string | null {
  if (!u.query) return null;
  const text = normalize(`${row.title ?? ""} ${row.category ?? ""} ${String(row.description ?? "").slice(0, WHY_READS)}`);
  const own = u.words.filter((w) => wordIn(text, w));
  const same = u.expanded.filter((w) => wordIn(text, w));
  if (same.length) return `Same need: ${same.slice(0, 2).join(", ")}`;
  if (own.length) return `Has your words: ${own.slice(0, 2).join(", ")}`;
  if (u.chips.length) return `Related: ${u.chips[0].label.toLowerCase()}`;
  return "Close in meaning to your search";
}

type PostText = { title?: unknown; description?: unknown; category?: unknown };

/** The kinds of work a post is about: read from its title and category, else from its description. */
export function postConcepts(row: PostText): string[] {
  const head = normalize(`${row.title ?? ""} ${row.category ?? ""}`);
  let found = head ? conceptsIn(head.split(" ")) : [];
  if (!found.length) {
    const body = normalize(String(row.description ?? "")).slice(0, 600);
    if (body) found = conceptsIn(body.split(" "));
  }
  return found.map((c) => c.id);
}

/**
 * How a post fits a search that was understood as some kinds of work (plan 1.19 row T: "fix my tap" showed a
 * cleaner, because "bathroom" is a plumbing word too):
 *   match  the post is about one of them;
 *   near   it is about a close kind (Plumbing -> Handyman, Electrician), shown after the matches and labelled;
 *   off    it is plainly about something else (Cleaning): left out, whatever its words or meaning scored;
 *   open   the search or the post names no kind of work, so words and meaning decide alone.
 */
export type Fit = "match" | "near" | "off" | "open";

export function fitOf(row: PostText, u: Understanding): Fit {
  if (!u.chips.length) return "open";
  const mine = postConcepts(row);
  if (!mine.length) return "open";
  const want = new Set(u.chips.map((c) => c.id));
  if (mine.some((id) => want.has(id))) return "match";
  const close = new Set(u.chips.flatMap((c) => BY_ID.get(c.id)?.near ?? []));
  return mine.some((id) => close.has(id)) ? "near" : "off";
}

/** The why line for a "near" post: says plainly it is not what was asked for. */
export function nearLine(row: PostText, u: Understanding): string {
  const close = new Set(u.chips.flatMap((c) => BY_ID.get(c.id)?.near ?? []));
  const its = postConcepts(row).map((id) => BY_ID.get(id)).find((c) => c && close.has(c.id));
  const asked = u.chips[0]?.label.toLowerCase() ?? "this";
  return its ? `Not ${asked}, but close: ${its.label.toLowerCase()}` : `Not ${asked}, but close`;
}

/** Leaves out the posts that are plainly about another kind of work (fitOf "off"). */
export function relevantOnly<T extends PostText>(list: T[], u: Understanding): T[] {
  return u.chips.length ? list.filter((t) => fitOf(t, u) !== "off") : list;
}

// ---- meaning fingerprints (gte-small, built into Supabase Edge Functions) ----

export type Embed = (text: string) => Promise<number[] | null>;

type AiSession = { run: (input: string, opts: { mean_pool: boolean; normalize: boolean }) => Promise<unknown> };
let session: AiSession | null | undefined;
let override: Embed | null = null;

/** Tests swap the model for a stand-in. */
export function setEmbedder(e: Embed | null) {
  override = e;
}

function aiSession(): AiSession | null {
  if (session !== undefined) return session;
  // deno-lint-ignore no-explicit-any -- Supabase.ai is a global of the Edge Runtime, absent in tests and Node.
  const ai = (globalThis as any).Supabase?.ai;
  session = ai?.Session ? (new ai.Session("gte-small") as AiSession) : null;
  return session;
}

/** Fingerprints of searched words, kept 10 minutes in this instance (F9). Keys are hashes of the words. */
const vectors = new SmallCache<number[]>(300, 10 * 60 * 1000);

/**
 * A fingerprint of `text`, or null when the model is missing, fails, or takes longer than `ms`. `keep: false` is
 * for a post's text: it is made once, so it does not take a place from the searched words.
 */
export async function embed(text: string, ms = 1500, keep = true): Promise<number[] | null> {
  const input = text.slice(0, 500);
  if (!input) return null;
  const key = await cacheKey([input]);
  const hit = vectors.get(key);
  if (hit) return hit;
  const run = override ? override(input) : (async () => {
    const s = aiSession();
    if (!s) return null;
    const out = await s.run(input, { mean_pool: true, normalize: true });
    return Array.isArray(out) && out.length === 384 ? (out as number[]) : null;
  })();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<null>((resolve) => {
    timer = setTimeout(() => resolve(null), ms);
  });
  try {
    const v = await Promise.race([run.catch(() => null), late]);
    if (v && keep) vectors.set(key, v);
    return v;
  } finally {
    clearTimeout(timer);
  }
}

/** The text a post's fingerprint is made from (title, category, description). */
export const postText = (p: { title?: string | null; category?: string | null; description?: string | null }) =>
  [p.title, p.category, p.description].filter(Boolean).join(". ").slice(0, 1500);

export const vectorText = (v: number[]) => `[${v.map((x) => Number(x.toFixed(6))).join(",")}]`;

// ---- the ranked read ----

/** What the api's search reads pass in; `box` narrows to an area before ranking. */
export type RankArgs = {
  kind: "request" | "service";
  text: string;
  drop?: string[];
  exact?: boolean;
  viewer?: string | null;
  pillar?: string | null;
  minMinor?: number | null;
  maxMinor?: number | null;
  box?: { minLat: number; maxLat: number; minLng: number | null; maxLng: number | null } | null;
  limit: number;
};

type RpcDb = {
  rpc(fn: string, args: Record<string, unknown>): PromiseLike<{ data: unknown; error: { code?: string; message?: string } | null }>;
  from(table: string): unknown;
};

type RankedIds = { id: string; score: number }[];

/** How long a search's ranked ids are reused: a new post shows in a repeated search at most this much later. */
export const RESULTS_KEEP_MS = 30_000;
let results: SmallCache<RankedIds> | null = null;

/** The api turns the reuse of ranked ids on (F9); off in tests unless one asks for it. Calling again empties it. */
export function setResultCache(on: boolean, now?: () => number) {
  results = on ? new SmallCache<RankedIds>(200, RESULTS_KEEP_MS, now) : null;
}

/**
 * Everything search_posts' answer depends on, as one hash. The searcher is part of it (the database leaves out their
 * own and blocked people's posts), so one person's answer is never another's; guests share one.
 */
const resultKey = (u: Understanding, a: RankArgs) =>
  cacheKey([
    a.viewer ?? null, a.kind, u.words, u.expanded, u.corrected ?? u.query, u.embedText,
    a.pillar ?? null, a.minMinor ?? null, a.maxMinor ?? null,
    a.box?.minLat ?? null, a.box?.maxLat ?? null, a.box?.minLng ?? null, a.box?.maxLng ?? null, a.limit,
  ]);

/**
 * Ranked ids for a search, best first, with the understanding behind them. Null when the database does not have
 * search_posts yet (migration 223 not applied): the caller then searches the old way.
 *
 * Only ids and scores are reused (setResultCache): callers always read the posts again under their own rights, so a
 * closed, hidden or blocked post never comes back from here. Empty answers, and answers made without a fingerprint
 * (the model was slow), are asked again.
 */
export async function rankedSearch(db: RpcDb, a: RankArgs): Promise<{ ids: { id: string; score: number }[]; u: Understanding } | null> {
  await refreshCatalogSynonyms();
  const u = understand(a.text, { drop: a.drop, exact: a.exact });
  const cache = results;
  const key = cache ? await resultKey(u, a) : "";
  const kept = cache?.get(key);
  if (kept) return { ids: kept.slice(), u };
  const vector = await embed(u.embedText);
  const res = await db.rpc("search_posts", {
    p_kind: a.kind,
    p_words: u.words,
    p_expanded: u.expanded,
    p_raw: u.corrected ?? u.query,
    p_embedding: vector ? vectorText(vector) : null,
    p_viewer: a.viewer ?? null,
    p_pillar: a.pillar ?? null,
    p_min_minor: a.minMinor ?? null,
    p_max_minor: a.maxMinor ?? null,
    p_min_lat: a.box?.minLat ?? null,
    p_max_lat: a.box?.maxLat ?? null,
    p_min_lng: a.box?.minLng ?? null,
    p_max_lng: a.box?.maxLng ?? null,
    p_limit: a.limit,
    p_semantic_min: SEMANTIC_MIN,
  });
  if (res.error?.code === "PGRST202" || res.error?.code === "42883") return null;
  if (res.error) throw new Error(res.error.message ?? "search failed");
  const list = (Array.isArray(res.data) ? res.data : []) as { id: string; score: number }[];
  const seen = new Set<string>();
  const ids = list.filter((r) => typeof r?.id === "string" && !seen.has(r.id) && seen.add(r.id)).map((r) => ({ id: r.id, score: Number(r.score) || 0 }));
  if (vector && ids.length) cache?.set(key, ids.slice());
  return { ids, u };
}

/**
 * Make fingerprints for up to `n` open posts that have none (or an old one). Runs after a post is made and after
 * searches, in the background, with the service role; a failure only means it is tried again next time.
 */
export async function fillEmbeddings(admin: RpcDb, n = 4): Promise<number> {
  const res = await admin.rpc("posts_needing_embedding", { p_limit: n });
  if (res.error) return 0;
  let made = 0;
  for (const p of (res.data ?? []) as { id: string; title: string; category: string | null; description: string | null; source_hash: string }[]) {
    const v = await embed(postText(p), 5000, false);
    if (!v) break;
    // deno-lint-ignore no-explicit-any -- the query builder's type is wider than this one write needs.
    const up = await (admin.from("task_embeddings") as any).upsert({ task_id: p.id, embedding: vectorText(v), source_hash: p.source_hash, made_at: new Date().toISOString() });
    if (!up?.error) made++;
  }
  return made;
}
