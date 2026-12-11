

/** Statuses that may carry a report: open now, or decided (the task then ends approved or closed). */
export const WORKER_REPORT_STATUSES = ['DISPUTED', 'COMPLETED', 'AUTO_COMPLETED', 'CANCELLED'];

/** "2h 14m", "3d 4h", "45m", "40s". */
export function span(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  const d = Math.floor(s / 86400);
  const h = Math.floor((s % 86400) / 3600);
  const m = Math.floor((s % 3600) / 60);
  if (d > 0) return `${d}d ${h}h`;
  if (h > 0) return `${h}h ${m}m`;
  if (m > 0) return `${m}m`;
  return `${s % 60}s`;
}

/** "Tue, 25 Nov, 5:25 pm". */
export const when = (iso: string) =>
  new Date(iso).toLocaleString('en-IN', { weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
