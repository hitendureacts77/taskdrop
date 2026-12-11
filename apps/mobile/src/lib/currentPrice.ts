// The price a task shows is the task's current read (benchmark_minor of the task loaded by id), not the price on
// the list row the helper opened it from: a poster can top up after the list loaded (hole H86). The list price
// stands only until the read arrives.
export function currentPriceMinor(listMinor: number, task: { benchmark_minor?: number | null } | null | undefined): number {
  const read = task?.benchmark_minor;
  return typeof read === 'number' && Number.isFinite(read) && read > 0 ? read : listMinor;
}
