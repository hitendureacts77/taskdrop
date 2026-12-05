/**
 * Decline an offer with an Undo (migration 328): the row folds to one grey line for UNDO_MS, then the decline is sent.
 * Undo inside the window cancels with no server call; leaving the page sends every waiting decline at once.
 * Pure (timers and the send are passed in) so it can be tested without a screen.
 */
export const UNDO_MS = 5000;

export type DeclineQueue = {
  /** Fold the row and start the wait. */
  start: (id: string) => void;
  /** Undo within the window: no server call. */
  undo: (id: string) => void;
  /** The screen is going away: send what is still waiting now. */
  flush: () => void;
  has: (id: string) => boolean;
};

export function createDeclineQueue(opts: {
  send: (id: string) => void;
  onChange: (waiting: string[]) => void;
  delayMs?: number;
  setTimer?: (fn: () => void, ms: number) => unknown;
  clearTimer?: (h: unknown) => void;
}): DeclineQueue {
  const setT = opts.setTimer ?? ((fn, ms) => setTimeout(fn, ms));
  const clearT = opts.clearTimer ?? ((h) => clearTimeout(h as ReturnType<typeof setTimeout>));
  const waiting = new Map<string, unknown>();
  const changed = () => opts.onChange([...waiting.keys()]);
  return {
    start(id) {
      if (waiting.has(id)) return;
      waiting.set(id, setT(() => {
        waiting.delete(id);
        changed();
        opts.send(id);
      }, opts.delayMs ?? UNDO_MS));
      changed();
    },
    undo(id) {
      const h = waiting.get(id);
      if (h === undefined && !waiting.has(id)) return;
      clearT(h);
      waiting.delete(id);
      changed();
    },
    flush() {
      for (const [id, h] of [...waiting]) {
        clearT(h);
        waiting.delete(id);
        opts.send(id);
      }
    },
    has: (id) => waiting.has(id),
  };
}
