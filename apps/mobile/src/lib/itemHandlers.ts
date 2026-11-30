import { useRef, useState } from 'react';

/**
 * Tap handlers for the cards of a list that stay the same functions between renders, so a memo'd card is not
 * redrawn just because the list around it was (speed review C10). Each one runs the newest action on the item
 * as it was last drawn.
 */
export function itemHandlers<T, K extends string>(keyOf: (item: T) => string, actions: () => Record<K, (item: T) => void>) {
  const kept = new Map<string, { item: T; bound: Record<K, () => void> }>();
  return (item: T): Record<K, () => void> => {
    const key = keyOf(item);
    let entry = kept.get(key);
    if (!entry) {
      const made = { item, bound: {} as Record<K, () => void> };
      for (const name of Object.keys(actions()) as K[]) made.bound[name] = () => actions()[name](made.item);
      kept.set(key, made);
      entry = made;
    }
    entry.item = item;
    return entry.bound;
  };
}

/** The hook form: pass this render's actions; the returned function gives an item its steady handlers. */
export function useItemHandlers<T, K extends string>(keyOf: (item: T) => string, actions: Record<K, (item: T) => void>) {
  const latest = useRef(actions);
  latest.current = actions;
  const [of] = useState(() => itemHandlers<T, K>(keyOf, () => latest.current));
  return of;
}
