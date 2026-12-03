import { useEffect, useState } from 'react';
import { Pressable, Text as RNText } from 'react-native';
import { tx } from './primitives';
import { useTheme } from '../providers/ThemeProvider';

/**
 * "Ask again in 0:42", then the link. It keeps its own clock, so only this line is redrawn each second, and the
 * clock stops at zero (it used to redraw the whole sign-in page, and went on after the count ended).
 */
export function ResendLink({ at, onPress }: { at: number; onPress: () => void }) {
  const t = useTheme();
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    setNow(Date.now());
    if (at <= Date.now()) return;
    const id = setInterval(() => {
      const next = Date.now();
      setNow(next);
      if (next >= at) clearInterval(id);
    }, 1000);
    return () => clearInterval(id);
  }, [at]);
  const waitSec = Math.max(0, Math.ceil((at - now) / 1000));
  return (
    <Pressable onPress={onPress} disabled={waitSec > 0} hitSlop={8} accessibilityRole="button">
      <RNText style={tx('700', 13, waitSec > 0 ? t.colors.muted : t.colors.accentDeep)}>
        {waitSec > 0 ? `No code? Ask again in 0:${String(waitSec).padStart(2, '0')}` : 'No code? Send it again'}
      </RNText>
    </Pressable>
  );
}
