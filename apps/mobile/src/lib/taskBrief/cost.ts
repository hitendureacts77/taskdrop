import type { Answer } from './briefTypes.ts';
import type { Topic } from './topicTypes.ts';
// @ts-expect-error TS5097: the unit tests run this file in plain Node, which needs the .ts extension
import { WHERE_HOME, SIZE, GENERAL_ON_SITE, GENERAL_ONLINE } from './sharedAsks.ts';
// @ts-expect-error TS5097: the unit tests run this file in plain Node, which needs the .ts extension
import { optLabel, optCost } from './questions.ts';

/** Round a rupee amount to a figure people actually quote. */
export function niceRupees(n: number): number {
  const step = n < 1000 ? 50 : n < 5000 ? 100 : n < 20000 ? 500 : 1000;
  return Math.max(step, Math.round(n / step) * step);
}

/** How much the chosen answers move the price: a 3 BHK costs more than a room. */
export function costFactor(topic: Topic, answers: Answer[]): number {
  let f = 1;
  for (const a of answers) {
    const ask = [...topic.asks, WHERE_HOME, ...GENERAL_ON_SITE, ...GENERAL_ONLINE].find((q) => q.question === a.question);
    const opt = ask?.options.find((o) => optLabel(o) === a.answer);
    if (opt) f *= optCost(opt);
  }
  return Math.min(Math.max(f, 0.3), 12);
}

export const STOP = new Set(['only', 'just', 'with', 'from', 'more', 'than', 'some', 'needs', 'need', 'look', 'your', 'mine', 'yes', 'and', 'the', 'for']);

/** Does the request say this option? "deep cleaning" says "Deep cleaning";
 *  "Puncture or tyre" is said by either word. */
export function promptSays(t: string, label: string): boolean {
  return label
    .toLowerCase()
    .split(/\s+or\s+|\s*\/\s*|,\s*/)
    .some((part) => {
      const words = part.split(/[^a-z0-9]+/).filter((w) => w.length >= 4 && !STOP.has(w));
      return words.length > 0 && words.every((w) => new RegExp(`\\b${w}`).test(t));
    });
}

/** What the request itself says moves the price too: "2 BHK", "deep cleaning",
 *  "gas refill" count as if that option had been tapped. */
export function promptFactor(topic: Topic, t: string): number {
  let f = 1;
  const bhk = /\b(\d) ?bhk\b/.exec(t);
  if (bhk) f *= Math.min(0.6 + Number(bhk[1]) * 0.6, 3);
  for (const ask of topic.asks) {
    if (!ask.skipIf || !ask.skipIf.test(t) || ask === SIZE) continue;
    const said = ask.options.find((o) => optCost(o) !== 1 && promptSays(t, optLabel(o)));
    if (said) f *= optCost(said);
  }
  return f;
}

/**
 * How much a quantity in the request moves the price: "5 pages", "3 hours",
 * "1000 words". Sub-linear, because the second page is cheaper than the first,
 * and capped, so a typo like "500 pages" cannot run away. Only the biggest
 * quantity counts, so "3 pages for 2 days" is not charged twice.
 */
export const QUANTITY = /\b(\d{1,5})\s*(pages?|screens?|rooms?|bathrooms?|hours?|hrs?|days?|visits?|sessions?|classes|lessons?|items?|photos?|videos?|posts?|logos?|articles?|words)\b/g;
export function quantityFactor(t: string, hasBhk = false): { factor: number; note: string } {
  let best = { factor: 1, note: '' };
  for (const m of t.matchAll(QUANTITY)) {
    const n = Number(m[1]);
    const unit = m[2]!;
    if (!(n > 1) || (hasBhk && /^rooms?$/.test(unit))) continue;
    const factor = /^words$/.test(unit)
      ? Math.min(Math.max((n / 500) ** 0.8, 0.6), 8)
      : Math.min(n ** 0.7, 8);
    if (factor > best.factor) best = { factor, note: `Scaled for ${n} ${unit}.` };
  }
  return best;
}

