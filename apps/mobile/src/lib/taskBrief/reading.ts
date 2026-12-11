// @ts-expect-error TS5097: the unit tests run this file in plain Node, which needs the .ts extension
import { x } from './topicTypes.ts';
// @ts-expect-error TS5097: the unit tests run this file in plain Node, which needs the .ts extension
import { normalise } from './language.ts';

export function countMatches(re: RegExp | undefined, text: string): number {
  if (!re) return 0;
  const g = new RegExp(re.source, re.flags.includes('g') ? re.flags : re.flags + 'g');
  return new Set(text.match(g) ?? []).size;
}

/** Words that only look plural ("glass", "physics", "news"): never cut to a singular. */
export const NOT_PLURAL = new Set([
  'news', 'gas', 'bus', 'yes', 'this', 'his', 'has', 'was', 'does', 'its', 'always', 'series', 'species', 'physics', 'maths',
  'mathematics', 'economics', 'politics', 'statistics', 'electronics', 'clothes', 'jeans', 'pants', 'trousers', 'shorts',
  'scissors', 'glasses', 'goggles', 'canvas', 'means', 'lens', 'tennis', 'diabetes', 'christmas', 'towards', 'sometimes',
  'ones', 'perhaps', 'kids', 'ads', 'nails', 'abs', 'aids', 'arms', 'goods', 'thanks', 'whereas',
]);

/** "vehicles" -> "vehicle", "batteries" -> "battery", "boxes" -> "box". */
export function singularWord(w: string): string {
  if (w.length < 4 || NOT_PLURAL.has(w) || /(ss|us|is)$/.test(w)) return w;
  if (/ies$/.test(w)) return w.slice(0, -3) + 'y';
  if (/(sh|ch|x|z|ss)es$/.test(w)) return w.slice(0, -2);
  if (/s$/.test(w)) return w.slice(0, -1);
  return w;
}

/**
 * The request read two ways: as typed (normalised) and with every plural cut to its singular. The topics list
 * one form of each word, and a word boundary does not stretch to a plural: "clean my vehicles" never matched
 * `vehicle` and was asked about the size of a house (owner video, 4 Dec 2026). A pattern counts when it is
 * met in either reading, so "ants" and "ant", "two cars" and "car" are all heard.
 */
export type Reading = { t: string; s: string };
export function read(text: string): Reading {
  const t = normalise(text);
  return { t, s: t.replace(/[a-z]+/g, singularWord) };
}
export const says = (re: RegExp, r: Reading) => re.test(r.t) || re.test(r.s);

// ---------------------------------------------------- subject + action ----
//
// A request is an action done to a subject: "clean" + "my vehicles", "repair" + "my door". Counting words
// alone let the subject pick the topic whatever the action ("vehicle cleaning" became vehicle REPAIR) or let
// the action pick it whatever the subject ("clean my vehicles" became HOUSE cleaning). So when the request
// says both an action and a subject we know, that pair picks the topic, before any counting.

