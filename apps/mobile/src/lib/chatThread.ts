/**
 * The chat thread's bookkeeping (B4 + C7, full app review 2026-11-30), kept apart from the screen so it can be
 * tested in Node. No React Native imports on purpose.
 *
 * - A message shows the moment it is sent, as "sending", under the phone's own id for it (`clientId`). The
 *   server saves a message with a given clientId once (migration 278), so "tap to retry" can never post it twice.
 * - The live ping on the person's private channel carries the new message (migration 279); `messageFromPing`
 *   checks its shape before it is drawn. A ping without one (an older server) falls back to asking.
 */

/** A saved message as the server sends it (listMessages, sendMessage, the live ping). */
export type ThreadRow = {
  id: string;
  task_id: string;
  sender_id: string;
  body: string;
  created_at: string;
  client_id?: string | null;
};

/** Where one of my messages stands: on its way, saved, or not sent (tap to retry). */
export type SendState = 'sending' | 'sent' | 'failed';

/** What the thread needs of a bubble to keep it in order and once only. */
export type Keyed = { id: string; at: string; clientId?: string | null };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/** A random UUID v4 for one message (the server checks it is a UUID). */
export function newClientId(rand: (bytes: Uint8Array) => void = fillRandom): string {
  const b = new Uint8Array(16);
  rand(b);
  b[6] = (b[6] & 0x0f) | 0x40;
  b[8] = (b[8] & 0x3f) | 0x80;
  const h = Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

function fillRandom(bytes: Uint8Array): void {
  const c = (globalThis as { crypto?: { getRandomValues?: (a: Uint8Array) => Uint8Array } }).crypto;
  if (c?.getRandomValues) {
    c.getRandomValues(bytes);
    return;
  }
  // Only uniqueness per sender matters here (the id is not a secret); the server refuses a clash, never merges one.
  for (let i = 0; i < bytes.length; i++) bytes[i] = Math.floor(Math.random() * 256);
}

/** The id a not-yet-saved bubble goes by; never a server id. */
export const localId = (clientId: string) => `local:${clientId}`;

/**
 * The message a live ping carries, when it is a well-formed row of this task's thread; null otherwise (then
 * the caller asks the server instead). Never trusts a field it did not check.
 */
export function messageFromPing(raw: unknown, taskId: string): ThreadRow | null {
  if (!raw || typeof raw !== 'object') return null;
  const m = raw as Record<string, unknown>;
  if (typeof m.id !== 'string' || !UUID.test(m.id)) return null;
  if (m.task_id !== taskId) return null;
  if (typeof m.sender_id !== 'string' || !UUID.test(m.sender_id)) return null;
  if (typeof m.body !== 'string' || typeof m.created_at !== 'string' || Number.isNaN(Date.parse(m.created_at))) return null;
  const clientId = typeof m.client_id === 'string' && UUID.test(m.client_id) ? m.client_id : null;
  return { id: m.id, task_id: taskId, sender_id: m.sender_id, body: m.body, created_at: m.created_at, client_id: clientId };
}

/**
 * The thread with saved bubbles added: each replaces the "sending" bubble of the same clientId (whichever of the
 * send's answer and the live ping comes first), and none is shown twice.
 */
export function settle<T extends Keyed>(prev: readonly T[], saved: readonly T[]): T[] {
  const ids = new Set(saved.map((s) => s.clientId).filter((c): c is string => typeof c === 'string'));
  const kept = ids.size === 0 ? prev : prev.filter((p) => !(p.clientId && ids.has(p.clientId) && p.id === localId(p.clientId)));
  // Same rule as lib/mergeById (not imported, so this file loads in Node as it is): the saved copy wins, oldest first.
  const byId = new Map<string, T>();
  for (const b of kept) byId.set(b.id, b);
  for (const b of saved) byId.set(b.id, b);
  const time = (b: T) => {
    const n = Date.parse(b.at);
    return Number.isNaN(n) ? Infinity : n;
  };
  return [...byId.values()].sort((x, y) => time(x) - time(y));
}

/** In a list drawn bottom-up (inverted), whether the reader is close enough to the newest message to follow it. */
export const NEAR_END_PX = 80;
export function nearEnd(offsetFromEnd: number): boolean {
  return offsetFromEnd <= NEAR_END_PX;
}
