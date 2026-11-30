/**
 * What happened to an offer the server could hire on at once (an auto-hire task, at or under its price).
 * The server may still skip the hire, e.g. under Plan B when the helper has no payout details (migration 195),
 * so the answer is read back: `unknown` when that read failed.
 */
export type AutoHire = 'hired' | 'missed' | 'unknown';

/** The words after an offer goes out: what the server did, never what the app expected. */
export function offerSentWords(sent: string, autoHire?: AutoHire): string {
  if (autoHire === 'hired') return 'You’re hired! The customer pays next';
  if (autoHire === 'missed') return `${sent}. You’re not hired yet`;
  if (autoHire === 'unknown') return `${sent}. Check My work to see if you’re hired`;
  return sent;
}
