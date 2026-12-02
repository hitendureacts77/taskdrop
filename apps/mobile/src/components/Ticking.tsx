import { useEffect, useState } from 'react';

/**
 * Words that count. It keeps its own one-second clock, so only these words are redrawn, not the whole screen
 * around them (speed review C13). Put it inside a Text.
 */
export function Ticking({ text }: { text: (now: number) => string }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);
  return <>{text(now)}</>;
}
