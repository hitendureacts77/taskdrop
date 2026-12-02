/** What "Send to my regulars" answered (migration 294), as the app reads it. */
export type RegularsResult = { sent: number; already: number; skipped: number; total: number };

/** The button label: "Send to my regulars (4)". */
export function sendToRegularsLabel(count: number): string {
  return `Send to my regulars (${count})`;
}

/** The toast after one tap on "Send to my regulars" (owner, 1 Dec 2026, row N). */
export function regularsSentText(r: RegularsResult): string {
  if (r.sent > 0) {
    const before = r.already > 0 ? ` (${r.already} ${r.already === 1 ? 'was' : 'were'} told before)` : '';
    return `Sent to ${r.sent} regular${r.sent === 1 ? '' : 's'}${before}. Your task stays open to everyone`;
  }
  if (r.already > 0) return 'Your regulars were already told about this task';
  if (r.total === 0) return 'You have no regulars yet';
  return 'Could not reach your regulars right now. Try again later';
}
