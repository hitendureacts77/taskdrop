import { useEffect, useRef, useState } from 'react';
import { Text as RNText, type StyleProp, type TextStyle } from 'react-native';
import { useReducedMotion } from '../lib/motion';
import { countUpAt, type CountEase } from '../lib/countEase';

/**
 * A number that counts up to its value (SYS-Motion "the balance counts up"),
 * easing out over about a second. Reduce Motion shows the value at once.
 * `format` turns the in-between numbers into text, e.g. formatINR.
 * `delay` lets a card arrive before its figure starts; `ease="quint"` settles the last digits more gently.
 */
export function CountUp({
  value,
  format,
  style,
  duration = 1100,
  delay = 0,
  ease = 'cubic',
  oneLine,
}: {
  value: number;
  format: (n: number) => string;
  style?: StyleProp<TextStyle>;
  duration?: number;
  delay?: number;
  ease?: CountEase;
  /** Never wrap (a money figure must not break mid-number); iOS and Android also shrink it if it is still too wide. */
  oneLine?: boolean;
}) {
  const reduced = useReducedMotion();
  const [shown, setShown] = useState(reduced ? value : 0);
  const from = useRef(0);
  useEffect(() => {
    if (reduced) {
      setShown(value);
      from.current = value;
      return;
    }
    const start = from.current;
    const t0 = Date.now();
    let frame = 0;
    let last = Number.NaN;
    const step = () => {
      const elapsed = Date.now() - t0;
      const n = countUpAt(start, value, elapsed, duration, delay, ease);
      // Only draw when the figure changes: the slow tail of the ease repeats numbers for many frames.
      if (n !== last) {
        last = n;
        setShown(n);
      }
      if (elapsed < delay + duration) frame = requestAnimationFrame(step);
      else from.current = value;
    };
    frame = requestAnimationFrame(step);
    return () => {
      cancelAnimationFrame(frame);
      // Interrupted (a refresh with a new value): the next run starts from where the figure was left.
      from.current = Number.isNaN(last) ? from.current : last;
    };
  }, [value, reduced, duration, delay, ease]);
  return (
    <RNText style={style} accessibilityLabel={format(value)} numberOfLines={oneLine ? 1 : undefined} adjustsFontSizeToFit={oneLine}>
      {format(shown)}
    </RNText>
  );
}
