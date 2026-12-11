import { createElement, useEffect, useState, type ComponentType } from 'react';
import { afterDraw } from '../lib/afterDraw';

/**
 * Website only (used by lazyParts.web.tsx and AppQr.web.tsx): a piece of a screen that is not seen until
 * someone taps, such as a sheet, is its own file, fetched after the screen is drawn instead of inside the
 * first script (task 2.29, scripts/check-web-size.mjs).
 *
 * The piece is mounted by its screen exactly as before; until its code has arrived it draws `fallback`
 * (nothing for a closed sheet, a same-size blank tile for the QR code). The download starts at once when the
 * piece is already asked to show (`visible`), otherwise a moment after the first screen is drawn, so a closed
 * sheet is loaded long before anyone can tap it. A failed download draws the fallback and tries again at the
 * next mount.
 */
export type LazyPart<P> = ComponentType<P> & { preload: () => void };

export function lazyPart<P extends object>(
  load: () => Promise<ComponentType<P>>,
  fallback: ComponentType<P> | null = null,
): LazyPart<P> {
  let Loaded: ComponentType<P> | null = null;
  let pending: Promise<ComponentType<P>> | null = null;
  const start = (): Promise<ComponentType<P>> =>
    (pending ??= load().then(
      (C) => (Loaded = C),
      (err: unknown) => {
        pending = null;
        throw err;
      },
    ));
  const preload = () => {
    if (!Loaded) start().catch(() => {});
  };

  function LazyPart(props: P) {
    const [, setReady] = useState(Loaded !== null);
    const shown = (props as { visible?: boolean }).visible === true;
    useEffect(() => {
      if (Loaded) return;
      let live = true;
      const run = () => start().then(() => live && setReady(true), () => {});
      if (shown) {
        void run();
        return () => {
          live = false;
        };
      }
      const cancel = afterDraw(() => void run());
      return () => {
        live = false;
        cancel();
      };
    }, [shown]);
    const C = Loaded ?? fallback;
    return C ? createElement(C, props) : null;
  }
  return Object.assign(LazyPart, { preload });
}
