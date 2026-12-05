/**
 * The offer counts on My tasks, asked for in the same request as the lists (task 1.32 C).
 *
 * The poster's My tasks read its lists (one batch), then asked how many offers each open task had (a
 * second batch), and showed nothing until both were back: two round trips on every open and every
 * refresh. When Android builds the screen again inside the same app run (the theme-change freeze in
 * the owner's 5 Dec recording), every tab starts empty and pays that again; on a busy staging database
 * the second trip alone took over a second.
 *
 * The open tasks are nearly always the ones seen last time. So the counts for those go out at once,
 * beside the lists (lib/batcher puts calls made in the same moment into one request), and only an open
 * task not seen before costs a second, smaller ask. Only task ids are kept between reads, never a
 * count: every count shown is still asked of the server on this read (NEVER_REUSE in lib/freshness.ts
 * stays whole). The ids are kept per person and emptied with every other memory on a sign-in change.
 *
 * No React Native imports on purpose, so this can be tested from Node.
 */
// @ts-expect-error TS5097: the unit tests run this file in plain Node, which needs the .ts extension
import { onForget } from './freshness.ts';

/** Open task ids from the last read, per person. */
const lastOpen = new Map<string, string[]>();
onForget(() => lastOpen.clear());

/** The open task ids this person had at the last read (empty the first time in this app run). */
export function openGuess(userId: string): string[] {
  return lastOpen.get(userId) ?? [];
}

/** Remember the open task ids this read found, for the next read's early ask. */
export function noteOpen(userId: string, ids: readonly string[]): void {
  lastOpen.set(userId, [...ids]);
}

/**
 * Offer counts for the open tasks `openIds` resolves to. `count(guess)` is called straight away (in the
 * caller's tick, so it travels with the lists), and `count` again only for open ids missing from the
 * guess. The answer has the same shape as one `count(openIds)` call: an entry per open task that has
 * offers, none for the rest and none for ids that are no longer open.
 */
export async function countsAlongside(
  guess: readonly string[],
  openIds: Promise<readonly string[]>,
  count: (ids: string[]) => Promise<Map<string, number>>,
): Promise<Map<string, number>> {
  const early = count([...guess]);
  const [open, first] = await Promise.all([openIds, early]);
  const asked = new Set(guess);
  const missing = open.filter((id) => !asked.has(id));
  const second = missing.length > 0 ? await count(missing) : new Map<string, number>();
  const out = new Map<string, number>();
  for (const id of open) {
    const n = asked.has(id) ? first.get(id) : second.get(id);
    if (n !== undefined) out.set(id, n);
  }
  return out;
}
