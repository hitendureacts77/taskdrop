/**
 * The Notifications screen's kind chips and the folding of alike alerts (review fix B12).
 *
 * The chips only sort the bell list. Which kinds are in it at all is decided on the server (migration 336,
 * private.notification_important), and so is what reaches the phone (private.push_allowed). A kind not listed
 * here shows under Updates, as do questions and support replies.
 */

export type KindChip = 'all' | 'offers' | 'money' | 'updates';

export const KIND_CHIPS: { key: KindChip; label: string }[] = [
  { key: 'all', label: 'Any type' },
  { key: 'offers', label: 'Offers' },
  { key: 'money', label: 'Money' },
  { key: 'updates', label: 'Updates' },
];

const OFFERS = new Set([
  'quote', 'picked', 'task_invite', 'task_alert', 'flash_drop', 'promoted_task',
  'task_shared', 'invite_accepted', 'invites_ended', 'invites_expired',
  'offer_declined', 'offer_not_picked', 'offer_open_again', 'hunt_find', 'hunt_ask', 'hunt_accepted',
]);
const MONEY = new Set([
  'funded', 'task_funded', 'payment_held', 'released', 'money_released', 'money_refunded', 'refund_sent', 'wallet',
  'wallet_refund', 'cancel_fine', 'payout_paid', 'payout_failed', 'payee_needed', 'payee_ready', 'payee_status', 'payee_waiting', 'auto_locked',
  'promotion_payment_kept', 'hire_expired', 'dispute',
]);

/** Which chip a notification kind sits under. */
export function chipOf(kind: string): Exclude<KindChip, 'all'> {
  if (OFFERS.has(kind)) return 'offers';
  if (MONEY.has(kind)) return 'money';
  return 'updates';
}

/** In the bell, never popped up: the server does not push these either (migration 336, push group 'bell'). */
const BELL_ONLY = new Set(['offer_declined', 'offer_not_picked', 'offer_open_again', 'money_released']);

/** Whether an alert that just arrived may pop up on this device. Already read: a receipt, or old news. */
export const popsUp = (n: { kind: string; read_at: string | null }): boolean => !n.read_at && !BELL_ONLY.has(n.kind);

/** The fields folding needs; the screen's Notification rows have them all. */
export type Foldable = { id: string; kind: string; title: string; body: string | null; created_at: string; read_at: string | null };

/** One row of the list: a single alert, or several alike ones folded together (newest first). */
export type AlertRow<T extends Foldable> = { key: string; items: T[] };

/** Alerts of the same kind (and read state) within this long of the newest one fold into one row. */
export const FOLD_WINDOW_MS = 60 * 60 * 1000;

/**
 * Folds a newest-first list: alerts of the same kind and the same read state, each within an hour of the
 * newest of them, become one row, placed where the newest one was. An unread alert never hides inside a read
 * row, so its dot still shows. Nothing is dropped or reordered inside a row.
 */
export function foldAlerts<T extends Foldable>(list: readonly T[]): AlertRow<T>[] {
  const out: AlertRow<T>[] = [];
  const open = new Map<string, { row: AlertRow<T>; newest: number }>();
  for (const n of list) {
    const k = `${n.kind}|${n.read_at ? 'read' : 'unread'}`;
    const at = new Date(n.created_at).getTime();
    const cur = open.get(k);
    if (cur && cur.newest - at <= FOLD_WINDOW_MS) {
      cur.row.items.push(n);
      continue;
    }
    const row: AlertRow<T> = { key: n.id, items: [n] };
    out.push(row);
    open.set(k, { row, newest: at });
  }
  return out;
}

const PLURAL: Record<string, string> = {
  cancelled: 'tasks cancelled',
  quote: 'new offers',
  question: 'new questions',
  task_alert: 'new tasks for you',
  started: 'tasks started',
  submitted: 'tasks marked done',
  released: 'payments released',
};

/** The task names inside an alert: the first "quoted" words of its text, else its title. */
function nameOf(n: Foldable): string {
  const m = /"([^"]{1,80})"/.exec(n.body ?? '') ?? /"([^"]{1,80})"/.exec(n.title);
  return m ? `"${m[1]}"` : '';
}

/** "6 tasks cancelled", and '"Notify helper", "Bell test" and 4 more'. */
export function foldTitle(items: readonly Foldable[]): string {
  const plural = PLURAL[items[0].kind];
  return plural ? `${items.length} ${plural}` : `${items[0].title} and ${items.length - 1} more`;
}

export function foldBody(items: readonly Foldable[]): string {
  const names = [...new Set(items.map(nameOf).filter(Boolean))];
  if (names.length === 0) return items[0].body ?? '';
  const shown = names.slice(0, 2);
  const more = items.length - shown.length;
  return more > 0 ? `${shown.join(', ')} and ${more} more` : shown.join(' and ');
}

/** "2 to 12 min ago" when the whole row is within the hour; otherwise the newest one's age. */
export function foldWhen(items: readonly Foldable[], ago: (iso: string) => string, now = Date.now()): string {
  const newest = Math.floor((now - new Date(items[0].created_at).getTime()) / 60000);
  const oldest = Math.floor((now - new Date(items[items.length - 1].created_at).getTime()) / 60000);
  const from = Math.max(newest, 1);
  if (oldest < 60 && oldest > from) return `${from} to ${oldest} min ago`;
  return ago(items[0].created_at);
}
