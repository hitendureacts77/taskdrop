/**
 * The "My" lists a page at a time (full app review F17 / C15; the server's side is functions/api/lists.ts).
 * What is still going comes whole; finished history comes PAGE rows first and more as the list is scrolled to
 * its end. The app asks for a growing `limit`, not an offset, so a reload keeps what is on screen.
 */
export const PAGE = 30;
/** The most the server gives in one call. */
export const LIST_CAP = 500;

/** Part of a list: the rows still going, or history up to `limit`. */
export type ListPart = { part: 'active' } | { part: 'past'; limit?: number; offset?: number };

export const nextWanted = (wanted: number) => Math.min(LIST_CAP, wanted + PAGE);

/** Whether the server may hold more than was just read. */
export const hasMore = (got: number, wanted: number) => got >= wanted && wanted < LIST_CAP;

/** Two reads of one list as one: no row twice, newest first. */
export function mergeById<T extends { id: string; created_at?: string | null }>(first: readonly T[], second: readonly T[]): T[] {
  const seen = new Set<string>();
  const out: T[] = [];
  for (const x of [...first, ...second]) {
    if (seen.has(x.id)) continue;
    seen.add(x.id);
    out.push(x);
  }
  return out.sort((a, b) => String(b.created_at ?? '').localeCompare(String(a.created_at ?? '')));
}

/** A scroll event close enough to the end to ask for the next page. */
export function nearEnd(
  e: { nativeEvent: { contentOffset: { y: number }; contentSize: { height: number }; layoutMeasurement: { height: number } } },
  gap = 600,
): boolean {
  const { contentOffset, contentSize, layoutMeasurement } = e.nativeEvent;
  return contentSize.height - contentOffset.y - layoutMeasurement.height < gap;
}
