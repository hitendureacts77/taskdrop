import type { ChatState } from '../../lib/chatWindow';
import { subscribeLive } from '../../lib/live';
import { messageFromPing } from '../../lib/chatThread';
import { act } from './core';

export type Message = {
  id: string;
  task_id: string;
  sender_id: string;
  body: string;
  created_at: string;
  /** The sender's phone's own id for it (migration 278); null for older messages. */
  client_id?: string | null;
};

export const chatState = (taskId: string) => act<ChatState>('chatState', { taskId });

export const listMessages = (taskId: string) => act<Message[]>('listMessages', { taskId });

/**
 * `clientId` (lib/chatThread.ts newClientId) is the phone's own id for this message: send it again with the same
 * id after a failure and the server saves it once (migration 278).
 */
export async function sendMessage(taskId: string, _senderId: string, body: string, clientId?: string): Promise<Message> {
  const text = body.trim();
  if (!text) throw new Error('Nothing to send');
  return act<Message>('sendMessage', clientId ? { taskId, body: text, clientId } : { taskId, body: text });
}

export async function taskContactPhone(taskId: string): Promise<string | null> {
  return act<string | null>('taskContactPhone', { taskId });
}

/** Chat photos travel as an ordinary message whose body is this marker + a storage path. */
export const CHAT_MEDIA_PREFIX = '::media::';

/**
 * Live updates for a task's thread. The ping carries the new message (migration 279), so it is handed over at
 * once; the server is asked (listMessages after the newest seen) only when a ping has no usable message (an
 * older server) and whenever the live channel (re)joins, to catch up on a gap. Returns an unsubscribe function;
 * call it on unmount.
 */
export function subscribeToMessages(taskId: string, onInsert: (m: Message) => void): () => void {
  // A minute back, so a catch-up on the first join also covers the moment the screen's own load was in flight.
  let after = new Date(Date.now() - 60_000).toISOString();
  let busy: Promise<void> = Promise.resolve();
  const seen = (m: Message) => {
    if (m.created_at > after) after = m.created_at;
    onInsert(m);
  };
  const catchUp = () => {
    // One fetch at a time, so a burst of pings cannot deliver a message twice.
    busy = busy.then(async () => {
      try {
        for (const m of await act<Message[]>('listMessages', { taskId, after })) seen(m);
      } catch {
        /* the next ping, or the screen's own refresh, catches up */
      }
    });
  };
  return subscribeLive((ping) => {
    if (ping.kind === 'resync') return catchUp();
    if (ping.kind !== 'message' || ping.taskId !== taskId) return;
    const row = messageFromPing(ping.message, taskId);
    if (row) seen(row);
    else catchUp();
  });
}

// --------------------------------------------------------------- writes ----

