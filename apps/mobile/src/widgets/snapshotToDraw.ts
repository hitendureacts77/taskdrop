import type { WidgetSnapshot } from './snapshot';

type Io = {
  load: () => Promise<WidgetSnapshot | null>;
  save: (s: WidgetSnapshot) => Promise<void>;
  isStale: (s: WidgetSnapshot | null) => boolean;
  read: (prev: WidgetSnapshot | null) => Promise<WidgetSnapshot>;
  /** How many sign-outs this run of the app has seen. */
  signOuts: () => number;
  onFail: () => void;
};

/**
 * What a background widget refresh draws: the stored snapshot, read again first when it is old. A read can take many
 * seconds; if someone signs out meanwhile, what it read belongs to them and is neither stored nor drawn (R15): the
 * snapshot the sign-out stored is used instead. The storage is passed in, so this can be tested from Node.
 */
export async function snapshotToDraw(io: Io): Promise<WidgetSnapshot | null> {
  const started = io.signOuts();
  let snap = await io.load();
  if (io.isStale(snap)) {
    try {
      const fresh = await io.read(snap);
      if (started === io.signOuts()) {
        await io.save(fresh);
        snap = fresh;
      }
    } catch {
      io.onFail();
    }
  }
  return started === io.signOuts() ? snap : io.load();
}
