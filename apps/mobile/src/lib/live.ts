import type { RealtimeChannel } from '@supabase/supabase-js';
import { supabase } from './supabase';
import { reportError } from './errors';
import { noteChange } from './freshness';
import { retrier } from './liveRetry';

/**
 * Live "something changed" pings on this person's own private channel.
 *
 * A ping says what to re-ask for ("a message on task X", "notification Y");
 * the app then asks the server for it. A chat ping also carries the new
 * message itself (migration 279), drawn at once (data/api.ts checks its
 * shape). Only the signed-in person can join their own channel, and no
 * client may send on it (the server checks).
 *
 * 'resync' is not from the server: it fires each time the channel (re)joins,
 * so a listener can catch up on anything sent while it was not connected.
 * `again` says it had been connected before, so something may have been missed.
 * A channel that fails is opened afresh after a growing wait (lib/liveRetry.ts).
 *
 * One channel per person, shared by every listener: the header, the bell and
 * an open chat all listen at once.
 */
export type Ping =
  | { kind: 'message'; taskId: string; id?: undefined; message?: unknown }
  | { kind: 'notification'; id: string; taskId?: undefined }
  | { kind: 'resync'; again?: boolean; id?: undefined; taskId?: undefined };

type Listener = (ping: Ping) => void;

const listeners = new Set<Listener>();
let channel: RealtimeChannel | null = null;
let channelFor: string | null = null;
let opening: Promise<void> | null = null;
/** The person whose channel has been connected at least once. */
let joinedFor: string | null = null;

const retry = retrier(() => {
  const broken = channel;
  // supabase-js may have rejoined it while we waited.
  if (listeners.size === 0 || (broken && broken.state === 'joined')) return;
  channel = null;
  channelFor = null;
  void (broken ? supabase.removeChannel(broken) : Promise.resolve())
    .catch((e) => reportError(e, 'live'))
    .then(ensureOpen);
});

function emit(ping: Ping): void {
  for (const fn of [...listeners]) {
    try {
      fn(ping);
    } catch (e) {
      reportError(e, 'live');
    }
  }
}

async function open(): Promise<void> {
  const { data } = await supabase.auth.getSession();
  const uid = data.session?.user.id ?? null;
  if (!uid || channelFor === uid || listeners.size === 0) return;
  if (channel) await supabase.removeChannel(channel);
  // Private channels authorise with the signed-in token; supabase-js keeps it fresh.
  await supabase.realtime.setAuth();
  // The last listener may have left while this waited (its close() found no channel yet): do not join for nobody.
  if (listeners.size === 0) return;
  channelFor = uid;
  const next = supabase.channel(`user:${uid}`, { config: { private: true } });
  channel = next;
  next
    .on('broadcast', { event: 'ping' }, ({ payload }) => {
      const ping = payload as Ping;
      if (ping?.kind === 'resync') return; // only this file makes those
      // Before any listener re-asks: nothing read before this ping may be reused (lib/freshness.ts).
      noteChange();
      emit(ping);
    })
    .subscribe((status) => {
      // A channel already replaced or closed on purpose says nothing about the live one.
      if (channel !== next) return;
      if (status !== 'SUBSCRIBED') {
        retry.failed(); // CHANNEL_ERROR, TIMED_OUT or CLOSED
        return;
      }
      retry.reset();
      // A rejoin after a drop may have missed pings: nothing read before it may be reused either.
      const again = joinedFor === uid;
      if (again) noteChange();
      joinedFor = uid;
      emit({ kind: 'resync', again });
    });
}

async function close(): Promise<void> {
  retry.reset();
  joinedFor = null;
  if (!channel) return;
  const c = channel;
  channel = null;
  channelFor = null;
  await supabase.removeChannel(c);
}

function ensureOpen(): void {
  opening = (opening ?? Promise.resolve())
    .then(open)
    .catch((e) => reportError(e, 'live'));
}

// A new sign-in gets its own channel; signing out closes it.
supabase.auth.onAuthStateChange((event) => {
  // Someone else's answers must never be reused for the next person: lib/gateway.ts empties every memory
  // when the person changes (keys carry the person, 3.5b); this also makes every screen ask again.
  if (event === 'SIGNED_IN' || event === 'SIGNED_OUT' || event === 'USER_UPDATED') noteChange();
  if (event === 'SIGNED_OUT') {
    void close();
  } else if (event === 'SIGNED_IN' && listeners.size > 0) {
    ensureOpen();
  }
});

/** Listen for pings. Returns an unsubscribe function; the channel closes with the last listener. */
export function subscribeLive(fn: Listener): () => void {
  listeners.add(fn);
  ensureOpen();
  return () => {
    listeners.delete(fn);
    if (listeners.size === 0) void close();
  };
}
