/**
 * The free AI helper (plan F.18), app side. Two jobs: write the title and
 * description of a post, and turn a worker's sentence into a few search
 * phrases. The Edge Function `ai-helper` decides everything (the admin switch,
 * the daily limits); here any problem simply means "no AI" and the screens
 * carry on with their rules. Nothing in this file ever throws.
 */

export type AiStyle = 'professional' | 'casual' | 'short' | 'detailed';
export type AiNoReason = 'off' | 'not_set' | 'sign_in' | 'blocked' | 'limit_you' | 'limit_all' | 'busy' | 'unsafe';

export type AiPostInput = {
  prompt: string;
  answers: { question: string; answer: string }[];
  style: AiStyle;
  /** The post as it stands now, when the person asked the AI to improve it. */
  draft?: { title: string; description: string };
};
export type AiPostResult = { title: string; description: string; left: number } | { no: AiNoReason; left?: number };
export type AiTermsResult = { terms: string[]; left?: number } | { no: AiNoReason; left?: number };

const TIMEOUT_MS = 5000;
// The post call is longer and the person waits on purpose; the server gives the models 6.5 seconds. Short on
// purpose (owner, 2 Dec 2026: 15 s of "Enhancing" was too long): a slow answer is dropped, the post unchanged.
const POST_TIMEOUT_MS = 8000;
const REMEMBER_MS = 10 * 60 * 1000;
const CACHE_MAX = 50;
const LIMITS = { prompt: 600, answers: 8, answer: 200, text: 200, title: 80, description: 1500, terms: 4, term: 30 };
const REASONS: AiNoReason[] = ['off', 'not_set', 'sign_in', 'blocked', 'limit_you', 'limit_all', 'busy', 'unsafe'];
const REMEMBERED: AiNoReason[] = ['off', 'not_set', 'blocked', 'limit_all', 'limit_you'];

/** How the helper talks to the outside; replaced in the unit tests. */
export type AiDeps = {
  userId: () => Promise<string | null>;
  invoke: (body: Record<string, unknown>) => Promise<unknown>;
  now: () => number;
  timeoutMs: number;
  postTimeoutMs?: number;
};

const realDeps: AiDeps = {
  userId: async () => (await import('./supabase')).currentUserId(),
  invoke: async (body) => {
    const { supabase, FUNCTIONS_REGION } = await import('./supabase');
    const { data, error } = await supabase.functions.invoke('ai-helper', { body, region: FUNCTIONS_REGION });
    if (error) throw error;
    return data;
  },
  now: () => Date.now(),
  timeoutMs: TIMEOUT_MS,
  postTimeoutMs: POST_TIMEOUT_MS,
};
let deps: AiDeps = realDeps;

// In memory only: a "no" that will not change soon, and the job-search answers.
let silentUntil = 0;
const termCache = new Map<string, { terms: string[]; left?: number }>();

/** For the unit tests: swap the outside world, and forget everything remembered. */
export function resetAiHelper(next?: Partial<AiDeps>) {
  deps = { ...realDeps, ...next };
  silentUntil = 0;
  termCache.clear();
}

/** True when the text reads as a sentence: 3 or more words, or any non-Latin letters (Telugu, Hindi ...). */
export function looksLikeSentence(text: string): boolean {
  const s = (text ?? '').trim();
  if (!s) return false;
  if (/\p{L}/u.test(s.replace(/\p{Script=Latin}/gu, ''))) return true;
  return s.split(/\s+/).filter(Boolean).length >= 3;
}

const clip = (s: string, n: number) => String(s ?? '').trim().slice(0, n);

function normaliseText(text: string): string {
  return clip(text, LIMITS.text).toLowerCase().replace(/\s+/g, ' ');
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null;

function noOf(data: unknown): { no: AiNoReason; left?: number } | null {
  if (!isRecord(data) || data.ai !== false) return null;
  const reason = REASONS.includes(data.reason as AiNoReason) ? (data.reason as AiNoReason) : 'busy';
  const left = typeof data.left === 'number' && Number.isFinite(data.left) ? Math.max(0, Math.floor(data.left)) : undefined;
  return left === undefined ? { no: reason } : { no: reason, left };
}

function remember(no: AiNoReason) {
  if (REMEMBERED.includes(no)) silentUntil = deps.now() + REMEMBER_MS;
}

/** One call to the server, with the timeout; resolves to the raw answer or null for any failure. */
async function ask(body: Record<string, unknown>, timeoutMs: number = deps.timeoutMs): Promise<unknown> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      deps.invoke(body),
      new Promise<null>((resolve) => {
        timer = setTimeout(() => resolve(null), timeoutMs);
      }),
    ]);
  } catch {
    return null;
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/** Common gate: guests and remembered "no" answers skip the server. */
async function gate(): Promise<{ no: AiNoReason } | null> {
  try {
    if (!(await deps.userId())) return { no: 'sign_in' };
  } catch {
    return { no: 'sign_in' };
  }
  if (deps.now() < silentUntil) return { no: 'off' };
  return null;
}

export async function aiWritePost(input: AiPostInput): Promise<AiPostResult> {
  try {
    const blocked = await gate();
    if (blocked) return blocked;
    const body: Record<string, unknown> = {
      kind: 'post',
      prompt: clip(input.prompt, LIMITS.prompt),
      answers: (input.answers ?? [])
        .slice(0, LIMITS.answers)
        .map((a) => ({ question: clip(a.question, LIMITS.answer), answer: clip(a.answer, LIMITS.answer) })),
      style: input.style,
    };
    if (input.draft) body.draft = { title: clip(input.draft.title, LIMITS.title), description: clip(input.draft.description, LIMITS.description) };
    const data = await ask(body, deps.postTimeoutMs ?? POST_TIMEOUT_MS);
    const no = noOf(data);
    if (no) {
      remember(no.no);
      return no;
    }
    if (
      isRecord(data) &&
      data.ai === true &&
      typeof data.title === 'string' &&
      typeof data.description === 'string' &&
      typeof data.left === 'number' &&
      Number.isFinite(data.left)
    ) {
      const title = data.title.trim();
      const description = data.description.trim();
      if (title && description && title.length <= LIMITS.title && description.length <= LIMITS.description) {
        return { title, description, left: Math.max(0, Math.floor(data.left)) };
      }
    }
    return { no: 'busy' };
  } catch {
    return { no: 'busy' };
  }
}

// Dashes and quotes count as one kind: the AI often writes "6-10" for "6–10" or ' for ’, and the answer was
// then added back as a second line (2 Dec 2026).
const squeeze = (s: string) =>
  String(s ?? '')
    .toLowerCase()
    .replace(/[‐-―−]/g, '-')
    .replace(/[‘’ʼ]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/\s+/g, ' ')
    .trim();

/**
 * The description with every answer the person gave still in it: an answer that the AI's text (or the title)
 * does not contain is added back as a bullet line. Null when the result would be too long to post.
 */
export function withAllDetails(
  title: string,
  description: string,
  answers: { question: string; answer: string }[],
): string | null {
  try {
    const haystack = squeeze(`${title} ${description}`);
    let out = String(description ?? '');
    for (const a of answers ?? []) {
      const answer = squeeze(a?.answer ?? '');
      if (!answer || haystack.includes(answer)) continue;
      const question = String(a.question ?? '').trim().replace(/\?+$/, '').trim();
      out += `\n• ${question}: ${String(a.answer).trim()}`;
    }
    return out.length > LIMITS.description ? null : out;
  } catch {
    return null;
  }
}

export async function aiJobTerms(text: string): Promise<AiTermsResult> {
  try {
    const key = normaliseText(text);
    if (!key) return { no: 'busy' };
    const cached = termCache.get(key);
    if (cached) return cached.left === undefined ? { terms: cached.terms } : { terms: cached.terms, left: cached.left };
    const blocked = await gate();
    if (blocked) return blocked;
    const data = await ask({ kind: 'jobs', text: clip(text, LIMITS.text) });
    const no = noOf(data);
    if (no) {
      remember(no.no);
      return no;
    }
    if (isRecord(data) && data.ai === true && Array.isArray(data.terms)) {
      const raw = data.terms;
      const terms = raw.map((x) => (typeof x === 'string' ? x.trim() : null));
      if (
        terms.length >= 1 &&
        terms.length <= LIMITS.terms &&
        terms.every((x) => x !== null && x.length >= 1 && x.length <= LIMITS.term)
      ) {
        const clean = terms as string[];
        if (termCache.size >= CACHE_MAX) termCache.delete(termCache.keys().next().value as string);
        // `left` is missing when the server answered a repeated search from memory.
        const left = typeof data.left === 'number' && Number.isFinite(data.left) ? Math.max(0, Math.floor(data.left)) : undefined;
        termCache.set(key, { terms: clean, left });
        return left === undefined ? { terms: clean } : { terms: clean, left };
      }
    }
    return { no: 'busy' };
  } catch {
    return { no: 'busy' };
  }
}
