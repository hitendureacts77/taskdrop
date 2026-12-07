import type { Tables } from '@taskdrop/db-types';

/**
 * Support tickets, as the app shows them (support top-notch, Piece A).
 * Pure helpers (no React, no network) so they can be unit tested. The server
 * contract is Piece S: a ticket has a number, may be linked to a task, and has
 * first_response_at, resolved_at, a rating and photos. A server that does not
 * have those yet sends the old shape, so every new field is optional here and
 * nothing below may throw when one is missing.
 */

export type TicketCategory = 'payment' | 'task' | 'account' | 'safety' | 'bug' | 'other';

export const TICKET_CATEGORIES: { key: TicketCategory; label: string }[] = [
  { key: 'payment', label: 'Payment or getting paid' },
  { key: 'task', label: 'A task or a worker' },
  { key: 'account', label: 'My account' },
  { key: 'safety', label: 'Safety concern' },
  { key: 'bug', label: 'Something is broken' },
  { key: 'other', label: 'Something else' },
];

export const categoryLabel = (key: string | null | undefined): string =>
  TICKET_CATEGORIES.find((c) => c.key === key)?.label ?? 'Something else';

/** What the server sends back for a ticket: the stored row plus the Piece S fields, all optional. */
export type SupportTicket = Tables<'support_tickets'> & {
  number?: number | null;
  task_id?: string | null;
  /** The linked task's title. The server may send it flat or inside `task`. */
  task_title?: string | null;
  task?: { id?: string | null; title?: string | null } | null;
  priority?: string | null;
  first_response_at?: string | null;
  resolved_at?: string | null;
  reopened_count?: number | null;
  rating?: number | null;
  rating_note?: string | null;
  rated_at?: string | null;
};

export type SupportMessage = Tables<'support_messages'> & {
  /** Photos: `media:` references. A few servers may send objects with a path. Use attachmentsOf(). */
  attachments?: unknown;
};

/** "Ticket #1042", or null on a server that does not number tickets yet. */
export const ticketNumber = (t: Pick<SupportTicket, 'number'>): string | null =>
  typeof t.number === 'number' && Number.isFinite(t.number) ? `#${t.number}` : null;

/** The linked task's id and title, tolerating both shapes; null when the ticket is not about a task. */
export function linkedTask(t: SupportTicket): { id: string; title: string } | null {
  const id = t.task_id ?? t.task?.id ?? null;
  if (!id) return null;
  return { id, title: (t.task_title ?? t.task?.title ?? '').trim() || 'Your task' };
}

/** Photo references on a message: strings, or objects with a `path`; anything else is ignored. At most 3. */
export function attachmentsOf(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const out: string[] = [];
  for (const x of raw) {
    const path = typeof x === 'string' ? x : x && typeof x === 'object' && typeof (x as { path?: unknown }).path === 'string' ? (x as { path: string }).path : '';
    if (path) out.push(path);
  }
  return out.slice(0, 3);
}

export const REOPEN_DAYS = 14;
const DAY_MS = 24 * 60 * 60 * 1000;

export type TicketStep = { key: 'sent' | 'replied' | 'resolved'; label: string; done: boolean; current: boolean };

/**
 * The three steps shown on a ticket: Sent, Support replied, Resolved.
 * "Support replied" is done once the team has answered (status answered or
 * resolved, or first_response_at is set); a ticket resolved without a reply
 * still shows the middle step as done, because Resolved comes after it.
 */
export function ticketSteps(t: Pick<SupportTicket, 'status' | 'first_response_at'>): TicketStep[] {
  const resolved = t.status === 'resolved';
  const replied = resolved || t.status === 'answered' || Boolean(t.first_response_at);
  const steps: Omit<TicketStep, 'current'>[] = [
    { key: 'sent', label: 'Sent', done: true },
    { key: 'replied', label: 'Support replied', done: replied },
    { key: 'resolved', label: 'Resolved', done: resolved },
  ];
  const firstOpen = steps.findIndex((s) => !s.done);
  return steps.map((s, i) => ({ ...s, current: firstOpen === -1 ? i === steps.length - 1 : i === firstOpen }));
}

/** When the ticket was resolved: resolved_at, or (older server) the last update of a resolved ticket. */
const resolvedOn = (t: Pick<SupportTicket, 'status' | 'resolved_at' | 'updated_at'>): number | null => {
  if (t.status !== 'resolved') return null;
  const ms = Date.parse(t.resolved_at ?? t.updated_at ?? '');
  return Number.isNaN(ms) ? null : ms;
};

/** Can the person reopen this ticket? Only a resolved one, for 14 days after it was resolved. */
export function canReopen(t: Pick<SupportTicket, 'status' | 'resolved_at' | 'updated_at'>, now: number = Date.now()): boolean {
  const at = resolvedOn(t);
  return at !== null && now - at <= REOPEN_DAYS * DAY_MS;
}

/** Days left to reopen, rounded up (14 right after resolving, 1 on the last day); null when it cannot be reopened. */
export function reopenDaysLeft(t: Pick<SupportTicket, 'status' | 'resolved_at' | 'updated_at'>, now: number = Date.now()): number | null {
  const at = resolvedOn(t);
  if (at === null || !canReopen(t, now)) return null;
  return Math.max(1, Math.ceil((at + REOPEN_DAYS * DAY_MS - now) / DAY_MS));
}

/** The rating card shows for a resolved ticket that has not been rated yet; after rating it shows thanks. */
export const rating = (t: Pick<SupportTicket, 'status' | 'rating'>): 'ask' | 'thanks' | 'none' =>
  t.status !== 'resolved' ? 'none' : typeof t.rating === 'number' && t.rating >= 1 ? 'thanks' : 'ask';

export const TICKET_PHOTOS_MAX = 3;
export const REPLY_PROMISE = 'We reply within 24 hours, usually much sooner.';
