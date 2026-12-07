/**
 * Plain words for the "invite several helpers" round (Plan B, task 292), kept here so they can be tested
 * without a screen. The server decides every money rule; these only say what is happening.
 */
import type { InviteRoundStatus, InviteStatus } from '../data/api';

/** The most offers a poster can invite in one round (the server refuses more). */
export const MAX_INVITES = 5;

/** Add or remove one pick, never going over the limit. Returns the same list when the limit stops an add. */
export function togglePick(picked: readonly string[], bidId: string, max = MAX_INVITES): string[] {
  if (picked.includes(bidId)) return picked.filter((id) => id !== bidId);
  return picked.length >= max ? [...picked] : [...picked, bidId];
}

/** The button under the offers: how many helpers will be invited. */
export function inviteButtonLabel(count: number): string {
  if (count <= 0) return 'Tick the offers to invite';
  return count === 1 ? 'Invite 1 worker' : `Invite ${count} workers`;
}

/** An invite the poster can still take back. */
export function canCancelInvite(status: InviteStatus): boolean {
  return status === 'invited' || status === 'waiting_payment';
}

/** An invite still in play: the server keeps the offer behind it, so it cannot be declined or withdrawn. */
export function inviteIsLive(status: InviteStatus): boolean {
  return canCancelInvite(status) || status === 'accepted';
}

/** A short label for one invite row. */
export function inviteStatusLabel(status: InviteStatus): string {
  switch (status) {
    case 'waiting_payment':
      return 'Waiting for your payment';
    case 'invited':
      return 'Invited';
    case 'accepted':
      return 'Accepted';
    case 'lost':
      return 'Someone else took it';
    case 'cancelled':
      return 'Cancelled';
    case 'declined':
      return 'Said no thanks';
    case 'expired':
      return 'Did not answer in time';
  }
}

/** The headline for a round, in plain words. `winner` is the helper who accepted, when known. */
export function roundHeadline(status: InviteRoundStatus, winner?: string | null): string {
  switch (status) {
    case 'awaiting_payment':
      return 'Pay to send the invites';
    case 'authorized':
      return 'Invites sent. The first to accept gets the task.';
    case 'capture_asked':
    case 'captured':
      return `${winner || 'A worker'} accepted`;
    case 'cancelled':
    case 'lapsed':
      return 'Nothing was taken.';
    case 'failed':
      return 'The payment could not be taken.';
  }
}

/** The line under the headline. */
export function roundNote(status: InviteRoundStatus): string {
  switch (status) {
    case 'awaiting_payment':
      return 'The first to accept is hired at once, without asking you again. They have 24 hours. Until then the money is only held, not taken. If a cheaper worker accepts, you get the difference back.';
    case 'authorized':
      return 'Your money is only held. It is taken when someone accepts, and released back if nobody does.';
    case 'capture_asked':
    case 'captured':
      return 'The others were told someone else took it. Your payment is now held for the work.';
    case 'cancelled':
    case 'lapsed':
      return 'Your money is released back automatically.';
    case 'failed':
      return 'Nothing was charged.';
  }
}

/** True while the poster can still change the round (pay, cancel). */
export function roundIsOpen(status: InviteRoundStatus): boolean {
  return status === 'awaiting_payment' || status === 'authorized';
}

/** "Invites close in 5h" style line; null once the time has passed or the date is unreadable. */
export function closesInText(iso: string, now: number = Date.now()): string | null {
  const ms = new Date(iso).getTime() - now;
  if (Number.isNaN(ms) || ms <= 0) return null;
  const mins = Math.max(1, Math.floor(ms / 60000));
  if (mins < 60) return `${mins}m left`;
  const hours = Math.floor(mins / 60);
  if (hours < 48) return `${hours}h left`;
  return `${Math.floor(hours / 24)}d left`;
}

/** What the invited helper sees on the task page. Null when there is nothing to show. */
export function workerInviteState(status: InviteStatus): 'open' | 'lost' | 'closed' | 'accepted' | null {
  switch (status) {
    case 'invited':
      return 'open';
    case 'lost':
      return 'lost';
    case 'cancelled':
    case 'expired':
    case 'declined':
      return 'closed';
    case 'accepted':
      return 'accepted';
    case 'waiting_payment':
      return null;
  }
}
