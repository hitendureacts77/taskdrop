/**
 * "Work for you" ranking (owner video notes 1 Dec, row K): open requests ranked by the skills the worker picked
 * AND the skills they learned from finished jobs (migration 280, public.worker_learned_skills). A learned skill
 * weighs more the more jobs it came from and the more recent the last one was. Each matched post carries a short
 * reason the card shows ("You did 3 Repairs jobs").
 *
 * Pure on purpose: no database, no clock of its own (`now` comes in), so it is tested from Node.
 */

export type LearnedSkill = {
  category_key: string;
  category: string;
  skill: string | null;
  jobs_done: number;
  last_done_at: string;
  hidden?: boolean;
};

export type MatchTask = {
  id: string;
  title: string;
  description?: string | null;
  category?: string | null;
  skills?: string[] | null;
  created_at?: string | null;
};

export type WorkMatch = { kind: "learned" | "chosen"; label: string; jobs: number; why: string };

export type Ranked<T> = T & { match: WorkMatch | null; match_why: string | null };

/**
 * The same key as the database's private.catalog_norm (migration 226): lower case, only a-z and 0-9, "and" dropped,
 * a plural "s" dropped from words longer than three letters. "Repairs & Maintenance" -> "repair maintenance".
 */
export function catalogNorm(text: string | null | undefined): string {
  return String(text ?? "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .split(" ")
    .filter((w) => w !== "" && w !== "and")
    .map((w) => (w.length > 3 && /[^s]s$/.test(w) ? w.slice(0, -1) : w))
    .join(" ");
}

const DAY_MS = 86_400_000;

/**
 * How much one learned skill counts: 1 job = 1, then +1 for every doubling (3 jobs ~ 2.6, 8 jobs = 4), times a
 * recency factor that stays 1 for 60 days and slides to 0.5 by a year.
 */
export function learnedWeight(jobs: number, lastDoneAt: string, now: Date): number {
  const n = Math.max(1, Math.floor(Number.isFinite(jobs) ? jobs : 1));
  const last = Date.parse(lastDoneAt);
  const days = Number.isFinite(last) ? Math.max(0, (now.getTime() - last) / DAY_MS) : 365;
  const recency = days <= 60 ? 1 : Math.max(0.5, 1 - ((days - 60) / 305) * 0.5);
  return (1 + Math.log2(n)) * recency;
}

/** What a learned skill is called on a card: the skill tag when there is one, else the category as posted. */
export const learnedLabel = (l: Pick<LearnedSkill, "skill" | "category">) => (l.skill?.trim() || l.category.trim());

/** The card's reason line. */
export function whyOf(m: Pick<WorkMatch, "kind" | "label" | "jobs">): string {
  if (m.kind === "learned") return m.jobs === 1 ? `You did a ${m.label} job before` : `You did ${m.jobs} ${m.label} jobs`;
  return `Matches your skill: ${m.label}`;
}

/** Text as catalog words with a space at each end, so a needle matches from the start of a word ("clean" finds "cleaning"). */
const words = (s: string) => ` ${catalogNorm(s)} `;
const hits = (hay: string, needle: string) => { const n = catalogNorm(needle); return n !== "" && hay.includes(` ${n}`); };

/** Chosen skills count 1 each when they appear in the post; learned ones by their weight (half for a text-only hit). */
const CHOSEN_WEIGHT = 1;
const TEXT_ONLY_FACTOR = 0.5;

/**
 * Ranks `tasks` for a worker. Matched posts come first, best score first, newest first on a tie; with
 * `onlyMatches: false` (the default) the posts that match nothing follow, newest first, so the list is never empty
 * just because nothing fits yet. Hidden learned skills are ignored.
 */
export function rankWorkForYou<T extends MatchTask>(
  tasks: readonly T[],
  chosen: readonly string[],
  learned: readonly LearnedSkill[],
  now: Date,
  opts: { onlyMatches?: boolean } = {},
): Ranked<T>[] {
  const picks = [...new Set(chosen.map((s) => s.trim()).filter(Boolean))];
  const live = learned.filter((l) => !l.hidden && l.jobs_done > 0 && l.category_key);

  const scored = tasks.map((t, i) => {
    const hay = words([t.title, t.category ?? "", (t.skills ?? []).join(" "), t.description ?? ""].join(" ").replace(/_/g, " "));
    const key = catalogNorm(t.category);
    let score = 0;
    let best: { m: WorkMatch; w: number } | null = null;
    const offer = (m: Omit<WorkMatch, "why">, w: number) => {
      score += w;
      if (!best || w > best.w) best = { m: { ...m, why: whyOf(m) }, w };
    };

    for (const l of live) {
      const label = learnedLabel(l);
      const w = learnedWeight(l.jobs_done, l.last_done_at, now);
      if (key !== "" && key === l.category_key) offer({ kind: "learned", label, jobs: l.jobs_done }, w);
      else if (l.skill && hits(hay, l.skill)) offer({ kind: "learned", label, jobs: l.jobs_done }, w * TEXT_ONLY_FACTOR);
    }
    for (const p of picks) {
      if (hits(hay, p)) offer({ kind: "chosen", label: p, jobs: 0 }, CHOSEN_WEIGHT);
    }
    const found = best as { m: WorkMatch; w: number } | null;
    return { t, i, score, match: found ? found.m : null };
  });

  const created = (t: MatchTask) => (typeof t.created_at === "string" ? t.created_at : "");
  const ordered = scored
    .filter((x) => (opts.onlyMatches ? x.score > 0 : true))
    .sort((a, b) => b.score - a.score || created(b.t).localeCompare(created(a.t)) || a.i - b.i);
  return ordered.map((x) => ({ ...x.t, match: x.match, match_why: x.match ? x.match.why : null }));
}
