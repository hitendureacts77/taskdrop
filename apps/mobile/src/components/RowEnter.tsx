import { useEffect, useState, type MutableRefObject } from 'react';
import { FadeIn } from './primitives';

/** Rows past this one are below the first screenful: they are simply there when scrolled to. */
const FIRST_ROWS = 12;

/**
 * The first-load fade of a row in a virtualised list (review C9). A FlatList takes rows away and builds them
 * again as the person scrolls; `shown` (one per list) remembers which have appeared, so none fades twice.
 */
export function RowEnter({
  id,
  index,
  shown,
  children,
}: {
  id: string;
  index: number;
  shown: MutableRefObject<Set<string>>;
  children: React.ReactNode;
}) {
  const [fade] = useState(() => index < FIRST_ROWS && !shown.current.has(id));
  useEffect(() => {
    shown.current.add(id);
  }, [id, shown]);
  if (!fade) return <>{children}</>;
  return (
    <FadeIn duration={280} delay={Math.min(index, 8) * 30}>
      {children}
    </FadeIn>
  );
}
