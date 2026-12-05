/**
 * Web only (providers/NavProvider.tsx). After a payment starts over (on My Tasks), the browser still holds
 * the entries from before, e.g. the Compare offers page of a task that is now paid. Browser Back or Forward onto one
 * of them must not bring that screen back. Nothing here touches the browser: it only says what to show instead.
 */

type Screens = readonly { screen: string }[];

/**
 * What to show instead of the stack a browser Back or Forward landed on, or null to show it as it was.
 * `madeAt` and `startedAt` count the start-overs: a stack made before the latest one is gone. Home is never stale,
 * so an old Home entry still shows Home (with nothing under it); any other old entry shows the screen started over on.
 */
export function insteadOfGone<E extends { screen: string }>(
  popped: readonly E[],
  madeAt: number,
  startedAt: number,
  root: readonly E[],
): readonly E[] | null {
  if (madeAt >= startedAt) return null;
  const top = popped[popped.length - 1];
  if (top?.screen !== 'home') return root;
  return popped.length === 1 ? null : [top];
}

/** Remembers which stacks were made before the latest start-over. */
export class GoneEntries<E extends { screen: string }> {
  private count = 0;
  private root: readonly E[] | null = null;
  private madeAt = new WeakMap<Screens, number>();

  /** Every stack the app moves to, as it is made. A stack keeps the count it was first seen with. */
  made(stack: readonly E[]): void {
    if (!this.madeAt.has(stack)) this.madeAt.set(stack, this.count);
  }

  /** `root` takes over: every stack made before it is gone. Call before made(root). */
  startOver(root: readonly E[]): void {
    this.count += 1;
    this.root = root;
    this.madeAt.set(root, this.count);
  }

  instead(popped: readonly E[]): readonly E[] | null {
    if (!this.root) return null;
    // A stack never seen here (the one the page opened on) is as old as can be.
    return insteadOfGone(popped, this.madeAt.get(popped) ?? 0, this.count, this.root);
  }

  /** Signed out or starting over outside the app: nothing is carried across. */
  clear(): void {
    this.root = null;
  }
}
