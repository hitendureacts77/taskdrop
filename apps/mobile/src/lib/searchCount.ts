/** How many results the live search count asks for; a count that reaches it means "at least this many". */
export const SEARCH_COUNT_LIMIT = 60;

/**
 * The button under the search filters. `count` is null while searching; `failed`
 * means the count could not be read, which says nothing about how many tasks
 * match, so the label stays neutral instead of claiming zero. `noun` is what is
 * counted: Hire search counts helpers' services, not tasks (account sweep, 2 Dec).
 */
export function searchCtaLabel(
  count: number | null,
  failed: boolean,
  limit = SEARCH_COUNT_LIMIT,
  noun: 'task' | 'service' = 'task',
): string {
  if (failed) return `Show ${noun}s`;
  if (count === null) return 'Searching…';
  if (count === 1) return `Show 1 ${noun}`;
  if (count >= limit) return `Show ${limit}+ ${noun}s`;
  return `Show ${count} ${noun}s`;
}
