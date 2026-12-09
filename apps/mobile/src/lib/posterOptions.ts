/**
 * Which options to suggest while posting (owner, 2026-11-01).
 *
 * Every option is something the poster switches on themselves; these rules
 * only pick the one worth showing first, with the reason in the poster's own
 * words. Nothing here turns anything on. Pure functions, so they are tested in
 * Node (posterOptions.test.ts).
 *
 * Owner, 2026-11-02: one suggestion only, from the post's details; Repeat and
 * Before-and-after photos are no longer offered while posting. "regular" is
 * now "Also notify" (owner, 2026-11-27): the task is open to everyone and the
 * chosen helper only gets a notification; it is never suggested.
 */

export type OptionKey = 'flash' | 'crew' | 'regular' | 'repeat' | 'photos' | 'liveAnswer' | 'hunt';

export type Suggestion = { key: OptionKey; reason: string };

export type SuggestInput = {
  /** What the poster typed, and the title the writer made of it. */
  text: string;
  /** "Now" on the When step. */
  whenNow: boolean;
  remote: boolean;
};

/**
 * Whether the Repeat switch on a task's own page still does something: the next task is posted at the moment this one
 * is finished, so a finished or cancelled task can no longer change it. A crew never repeats.
 */
export const canSwitchRepeat = (task: { status: string; crew_id?: string | null }): boolean =>
  !task.crew_id && !['COMPLETED', 'AUTO_COMPLETED', 'CANCELLED'].includes(task.status);

/** One, so the step never feels like a form. */
export const MAX_SUGGESTIONS = 1;

/**
 * Crew: only when the task clearly needs several people at once: a house or
 * office move, packers and movers, a wedding, party or event, a deep clean of a
 * whole place. A single lift ("move my sofa") or a word like "function" is not enough.
 */
const CREW =
  /\b(?:(?:shift(?:ing)?|mov(?:e|ing)|relocat(?:e|ing))\b(?:\s+\S+){0,3}?\s+(?:house|flat|home|office|shop|\d\s?bhk)|relocation|packers?|movers?|wedding|party|event|deep[- ]?clean\w*|whole (?:house|flat|home))\b/i;

const FIND_WORDS =
  /\b(find(?:ing)?|in stock|lost|looking for|where can i (?:get|buy|find)|search(?:ing)? for|track down|hunt(?:ing)? for)\b/i;

/** Words for a person or a trade. "Looking for a mechanic" is a normal hire, never a Hunt. */
const PERSON =
  '(?:someone|somebody|anyone|anybody|person|people|guy|man|woman|helper|help|worker|mechanic|plumber|electrician|painter|cleaner|driver|tutor|teacher|carpenter|maid|cook|technician|expert|professional|freelancer|developer|designer|photographer|babysitter|nurse|doctor|lawyer|agent)s?';
const FIND_PERSON = new RegExp(String.raw
  `\b(?:find(?:ing)?|looking for|search(?:ing)? for|track down|hunt(?:ing)? for|where can i (?:get|find))\s+(?:me\s+|us\s+)?(?:a\s+|an\s+|the\s+|some\s+|any\s+|good\s+|reliable\s+|nearby\s+)*${PERSON}\b`,
  'i',
);

/**
 * Whether what the poster wrote is a find job for a THING ("Find Lantus pens in
 * stock near Kondapur", "Lost my wallet near Ameerpet", "Where can I get a 2016
 * Activa mirror"), and the words that made it one. Looking for a person to do
 * work ("looking for someone who can fix my bike") is not a find job.
 */
export function findWords(text: string): string | null {
  const m = text.match(FIND_WORDS);
  if (!m) return null;
  if (FIND_PERSON.test(text)) return null;
  return m[0];
}

/**
 * The option worth suggesting for this task, if any, and only when the task
 * clearly fits it (owner, 2026-12-01). Nothing clear: no suggestion, and the
 * step just lists the add-ons. The reason is a plain fixed line, never an echo
 * of the poster's words.
 */
export function suggestOptions(i: SuggestInput): Suggestion[] {
  const out: Suggestion[] = [];
  const find = findWords(i.text);
  // A question that needs someone at the place right now (queue, open or closed, in stock).
  if (!i.remote && !find && looksLikePlaceQuestion(i.text)) out.push({ key: 'liveAnswer', reason: 'Looks like a question about a place right now' });
  // Finding a THING (lost item, a product, a rare part): many people can look at once.
  if (find) out.push({ key: 'hunt', reason: 'Looks like finding a thing' });
  // A flat size ("2BHK") is not a number of helpers; a headcount of 2 or more ("3 people") is.
  const crew = i.remote ? null : (i.text.match(CREW) ?? severalPeople(i.text));
  if (crew) out.push({ key: 'crew', reason: 'Looks like a task for several people' });
  // Urgent help at a place: "Now" on the When step, and not a question or a find job.
  if (i.whenNow && !i.remote && !find && !looksLikePlaceQuestion(i.text)) out.push({ key: 'flash', reason: 'You need help right now' });
  return out.slice(0, MAX_SUGGESTIONS);
}

const QUESTION = /^(is|are|how|what|does|do|did|has|have|any|anyone|can someone|could someone|check (?:if|whether))\b|\?\s*$/i;
const RIGHT_NOW = /\b(queue|line|crowd(?:ed)?|rush|open|closed|available|in stock|stock|traffic|waiting|right now|currently|now|today)\b/i;

/**
 * A quick question about a place right now ("is the queue long", "is the shop
 * open"): the Ask step offers to post it as a Live answer instead.
 */
export function looksLikePlaceQuestion(text: string): boolean {
  const t = text.trim();
  return t.length >= 8 && QUESTION.test(t) && RIGHT_NOW.test(t);
}

/** A crew is 2 to 10 helpers, like the server. */
export const CREW_MAX = 10;

const WORD_COUNTS: Record<string, number> = { two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10 };
const HEADCOUNT = /\b(\d{1,2}|two|three|four|five|six|seven|eight|nine|ten)\s+(?:people|persons|helpers|workers|men|guys|labou?rers|hands)\b/i;

/** The words asking for two or more helpers ("3 people", "two helpers"), or null. */
function severalPeople(text: string): RegExpMatchArray | null {
  const m = text.match(HEADCOUNT);
  if (!m) return null;
  const n = WORD_COUNTS[m[1]!.toLowerCase()] ?? Number(m[1]);
  return n >= 2 ? m : null;
}

/** How many helpers to start the crew with: the number the poster wrote ("3 people"), else 2. */
export function crewSizeFrom(text: string): number {
  const m = text.match(HEADCOUNT);
  const n = m ? (WORD_COUNTS[m[1]!.toLowerCase()] ?? Number(m[1])) : 2;
  return Math.min(CREW_MAX, Math.max(2, n));
}

/** Each helper's share of a crew budget, in paise: floor, like the server. */
export const crewShareMinor = (totalMinor: number, size: number) => Math.floor(totalMinor / Math.max(1, size));

/** The admin switches that decide which post options may be offered (AppConfig.features). */
export type OptionSwitches = { hunt: boolean; crew: boolean; repeatTasks: boolean };

/** Whether an option may be offered while its admin switch is on. Options without a switch always may. */
export function optionAllowed(key: OptionKey, s: OptionSwitches): boolean {
  if (key === 'hunt') return s.hunt;
  if (key === 'crew') return s.crew;
  if (key === 'repeat') return s.repeatTasks;
  return true;
}

/** A half-filled post with the options of switched-off features dropped. Returns the same object when nothing changes. */
export function withoutSwitchedOff<T extends { hunt: unknown; crewSize: number; repeat: unknown }>(o: T, s: OptionSwitches): T {
  const hunt = s.hunt ? o.hunt : null;
  const crewSize = s.crew ? o.crewSize : 0;
  const repeat = s.repeatTasks ? o.repeat : null;
  if (hunt === o.hunt && crewSize === o.crewSize && repeat === o.repeat) return o;
  return { ...o, hunt, crewSize, repeat };
}
