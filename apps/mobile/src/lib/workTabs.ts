/**
 * The tabs of My work (worker side) and the chips of "Offer results", opened by NAME, never by position: the list
 * changes (plan 1.40 B added "Offer results" in the middle), and a number in a nav param silently opens the wrong
 * tab. A caller says `go('myTasks', { workTab: 'sent' })`; the screen turns the name into a place.
 */

export const WORK_TABS = [
  { key: 'active', label: 'Active' },
  { key: 'sent', label: 'Offers sent' },
  { key: 'results', label: 'Offer results' },
  { key: 'closed', label: 'Closed' },
  { key: 'saved', label: 'Saved' },
  { key: 'services', label: 'My services' },
] as const;

export type WorkTabKey = (typeof WORK_TABS)[number]['key'];

/** The two chips inside "Offer results". */
export const RESULT_CHIPS = [
  { key: 'received', label: 'Offers received' },
  { key: 'notAccepted', label: 'Not accepted' },
] as const;
export type ResultChipKey = (typeof RESULT_CHIPS)[number]['key'];

export const workTabIndex = (key: WorkTabKey): number => WORK_TABS.findIndex((t) => t.key === key);

/** The tab a nav param names, or null (a number, an old value or nothing is not a tab). */
export function workTabFromParam(p: unknown): WorkTabKey | null {
  return typeof p === 'string' && WORK_TABS.some((t) => t.key === p) ? (p as WorkTabKey) : null;
}

/** The chip a nav param names, or null. */
export function resultChipFromParam(p: unknown): ResultChipKey | null {
  return typeof p === 'string' && RESULT_CHIPS.some((c) => c.key === p) ? (p as ResultChipKey) : null;
}

/** Nav params that open a tab (and a chip of "Offer results"). */
export const workTabParams = (tab: WorkTabKey, chip?: ResultChipKey) => ({ workTab: tab, ...(chip ? { workChip: chip } : {}) });
