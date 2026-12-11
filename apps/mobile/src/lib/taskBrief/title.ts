// @ts-expect-error TS5097: the unit tests run this file in plain Node, which needs the .ts extension
import { LABELS } from './questions.ts';

/** "hi, can someone please fix my leaking tap urgently" -> "Fix my leaking tap". */
export function titleFrom(prompt: string): string {
  let s = prompt.replace(/\s+/g, ' ').trim();
  const strip: RegExp[] = [
    /^(hi|hello|hey|hii+|namaste|good (morning|evening|afternoon))[,!.\s]+/i,
    /^(mujhe|muje|humein|hume|hamko|mereko)\s+/i,
    /^(please|pls|plz|kindly)\s+/i,
    /^(can|could|would|will) (someone|somebody|anyone|you)( please)?\s+/i,
    /^(is there|are there) (someone|anyone|somebody) (who can|to)\s+/i,
    /^(i'?m|i am|we'?re|we are) looking for\s+/i,
    /^looking for\s+/i,
    /^(i|we) (really )?(want|need|would like|require)( to get| to have| to)?\s+/i,
    /^need( to get| to)?\s+/i,
    /^(someone|somebody|a person|anyone|a guy|a lady)\s+(to|who can|for)\s+/i,
    /^(urgent(ly)?|asap)[:,!\s-]+/i,
    /^(a|an|the)\s+/i,
  ];
  for (let i = 0; i < 3; i++) for (const re of strip) s = s.replace(re, '');
  s = s
    .replace(/\s+(please|pls|plz|asap|urgently|urgent)[.!?]*$/i, '')
    .replace(/\s+(chahiye|chahie|karna hai|karni hai|karwana hai|karwani hai|karwana|karwani|hai)[.!?]*$/i, '')
    .replace(/[.!?,\s]+$/, '');
  // "my bike washed" (left over from "I need my bike washed") -> "Wash my bike".
  s = s.replace(
    /^(my|our) ((?:[\w'-]+ ){0,2}[\w'-]+) (washed|cleaned|fixed|repaired|painted|ironed|serviced)\b/i,
    (_all, whose: string, thing: string, done: string) => `${DO_IT[done.toLowerCase()]!} ${whose.toLowerCase()} ${thing}`,
  );
  if (s.length < 4) s = prompt.trim();
  return capitalise(s.length > TITLE_MAX ? shortTitle(s) : s);
}

export const DO_IT: Record<string, string> = { washed: 'wash', cleaned: 'clean', fixed: 'fix', repaired: 'repair', painted: 'paint', ironed: 'iron', serviced: 'service' };

/** The title box on step 3 holds 80 characters on two lines. */
export const TITLE_MAX = 80;
export const capitalise = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/**
 * A long request cut to a title that still reads as one: at a sentence or
 * comma break when there is one, otherwise at a whole word, never ending on
 * "and", "with" or "for" and never on "…" (plan 1.9 bug 8: "…kitchen and…").
 */
export function shortTitle(s: string): string {
  const head = s.slice(0, TITLE_MAX + 1);
  const brk = Math.max(head.lastIndexOf('. '), head.lastIndexOf(', '), head.lastIndexOf('; '), head.lastIndexOf(' - '));
  let cut = brk >= 30 ? head.slice(0, brk) : head.slice(0, TITLE_MAX).replace(/\s+\S*$/, '');
  const dangling = /\s+(and|or|with|including|for|of|to|in|on|at|from|by|the|a|an|my|our|your|aur|ke|ki|ka)$/i;
  for (let i = 0; i < 4 && dangling.test(cut); i++) cut = cut.replace(dangling, '');
  return cut.replace(/[.,;:\s-]+$/, '');
}

/** "What type of vehicle is it?" -> "Vehicle"; known questions use their own label. */
export function factLabel(question: string): string {
  const known = LABELS.get(question);
  if (known) return known;
  const q = question.trim().replace(/\?$/, '');
  const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
  if (/^where\b/i.test(q)) return 'Location';
  const how = /^how (big|far|long|many|much|often|soon)\b/i.exec(q);
  if (how) {
    const map: Record<string, string> = { big: 'Size', far: 'Distance', long: 'Duration', many: 'Quantity', much: 'Amount', often: 'Frequency', soon: 'When' };
    return map[how[1]!.toLowerCase()]!;
  }
  const kind = /^(?:what|which) (?:type|kind|sort) of (\w+)/i.exec(q);
  if (kind) return cap(kind[1]!);
  const which = /^which (\w+)/i.exec(q);
  if (which) return cap(which[1]!);
  if (/^who\b/i.test(q)) return 'Who';
  return 'Details';
}

// ---------------------------------------------------------------- pricing ----

