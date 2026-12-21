import type { WhenKey } from './taskBrief';
// @ts-expect-error TS5097: the unit tests run this file in plain Node, which needs the .ts extension
import { dueFor } from './taskBrief/when.ts';

/**
 * Which "when" choice a request already names: today, tomorrow or this weekend. Simple English, plus a few Hindi and Telugu words in English
 * letters. The earliest word wins. Null when the text names no day.
 */
const WORDS: { key: WhenKey; re: RegExp }[] = [
  { key: 'weekend', re: /\b(this weekend|weekends?|saturday|sunday|shaniwar|ravivar|shanivaram|aadivaram)\b/ },
  { key: 'tomorrow', re: /\b(tomorrow|tmrw|tomorow|kal|repu)\b/ },
  { key: 'today', re: /\b(today|tonight|this evening|this afternoon|aaj|ee roju)\b/ },
];

export function whenFromText(text: string): WhenKey | null {
  const t = text.toLowerCase();
  let best: { key: WhenKey; at: number } | null = null;
  for (const { key, re } of WORDS) {
    const m = re.exec(t);
    if (m && (!best || m.index < best.at)) best = { key, at: m.index };
  }
  return best?.key ?? null;
}

/**
 * A clock time the request names: "at 6 pm", "6:30pm", "at 6.30 pm", "18:00". Hours 1 to 12 need am or pm
 * (a bare "at 6" is not read: it could be anything). Null when none is named.
 */
export function clockFromText(text: string): { hour: number; minute: number } | null {
  const t = text.toLowerCase();
  const ap = /(?<![\d:.])(1[0-2]|0?[1-9])(?:[:.]([0-5]\d))?\s*(a\.?m\.?|p\.?m\.?)(?![a-z])/.exec(t);
  const h24 = /(?<![\d:.])([01]?\d|2[0-3]):([0-5]\d)(?![\d:])/.exec(t);
  const first = [ap, h24].filter((m): m is RegExpExecArray => m !== null).sort((a, b) => a.index - b.index)[0];
  if (!first) return null;
  if (first === ap) {
    const pm = ap![3].startsWith('p');
    return { hour: (Number(ap![1]) % 12) + (pm ? 12 : 0), minute: Number(ap![2] ?? 0) };
  }
  return { hour: Number(h24![1]), minute: Number(h24![2]) };
}

/**
 * The day the clock time belongs to, then that time on it, never in the past. A named day (today, tomorrow, the
 * weekend) is kept; with no day named, or "today" when the time has gone, it is the next time the clock shows it.
 * `from` is "now". A time less than 5 minutes ahead counts as gone (the server allows that much clock difference).
 */
export function dueAtClock(key: WhenKey | null, clock: { hour: number; minute: number }, from = new Date()): Date {
  const day = key === 'tomorrow' ? new Date(from.getTime() + 24 * 3600000) : key === 'weekend' ? dueFor('weekend', from) : new Date(from);
  const due = new Date(day);
  due.setHours(clock.hour, clock.minute, 0, 0);
  const floor = from.getTime() + 5 * 60000;
  // Roll forward by whole days until it is ahead: a day that was named stays named for as long as it can.
  for (let i = 0; i < 8 && due.getTime() <= floor; i += 1) due.setDate(due.getDate() + 1);
  return due;
}
