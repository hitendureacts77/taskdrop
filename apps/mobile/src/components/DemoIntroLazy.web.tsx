import { useEffect, useState, type ComponentType } from 'react';
import { ScreenLoading } from '../navigation/lazyScreen';
import type { DemoIntroProps } from './DemoIntro';

/**
 * Website only: the demo videos (DemoIntro + expo-video) are fetched the first time the intro shows at phone width,
 * so they stay out of the first script (scripts/check-web-size.mjs). Desktop and tablet never load them. IntroScreen
 * itself stays in the first script: the walkthrough opens by itself from Home and must not wait on a download.
 * A failed download is thrown to the screen's error boundary ("Try again"), and the next mount asks again.
 */
let Loaded: ComponentType<DemoIntroProps> | null = null;
let pending: Promise<ComponentType<DemoIntroProps>> | null = null;
const start = () =>
  (pending ??= import('./DemoIntro').then(
    (m) => (Loaded = m.DemoIntro),
    (err: unknown) => {
      pending = null;
      throw err;
    },
  ));

export function DemoIntroLazy(p: DemoIntroProps) {
  const [, setReady] = useState(Loaded !== null);
  const [error, setError] = useState<unknown>(null);
  useEffect(() => {
    if (Loaded) return;
    let live = true;
    start().then(
      () => live && setReady(true),
      (err: unknown) => live && setError(err),
    );
    return () => {
      live = false;
    };
  }, []);
  if (error) throw error;
  const C = Loaded;
  return C ? <C {...p} /> : <ScreenLoading />;
}
