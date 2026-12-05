import { useEffect, useRef, useState } from 'react';
import { Animated, Easing, Text as RNText, View, type StyleProp, type ViewStyle } from 'react-native';
import { tx } from './primitives';
import { onHero } from '../theme';
import { LOOP_NATIVE, useReducedMotion } from '../lib/motion';
import { liveCounts, type LiveCounts } from '../data/extras';
import { readGuestArea } from '../lib/guestAreaStore';
import { liveCells, liveNumber, liveTitle, roughPoint, updatedAgo, type LiveCell } from '../lib/liveStrip';

/**
 * The live strip (review I2, 3 Dec 2026): real numbers for a rough area on the sign-in page, in place of made-up
 * proof. Open tasks, workers active now and the top pay posted today, each hidden below 3, no names. The area is
 * the one this device chose as a guest (rounded to about 10 km before it leaves), else all of India. One read per
 * minute at most for the whole app; nothing shows until there is something real to show.
 */

type Loaded = { counts: LiveCounts | null; label: string | null; near: boolean };

const KEEP_MS = 60_000;
let kept: { at: number; value: Loaded } | null = null;
let inflight: Promise<Loaded> | null = null;

async function loadLive(): Promise<Loaded> {
  if (kept && Date.now() - kept.at < KEEP_MS) return kept.value;
  if (inflight) return inflight;
  inflight = (async () => {
    const area = await readGuestArea().catch(() => null);
    const counts = await liveCounts(area ? roughPoint(area) : null);
    const value = { counts, label: area?.label ?? null, near: Boolean(area) };
    // A failed read is not kept: the next page to ask tries again.
    if (counts) kept = { at: Date.now(), value };
    return value;
  })().finally(() => {
    inflight = null;
  });
  return inflight;
}

/** The strip's numbers, read once when it mounts. Null until read (and when nothing could be read). */
export function useLiveCounts(): Loaded | null {
  const [v, setV] = useState<Loaded | null>(kept && Date.now() - kept.at < KEEP_MS ? kept.value : null);
  useEffect(() => {
    let alive = true;
    void loadLive().then((x) => alive && setV(x));
    return () => {
      alive = false;
    };
  }, []);
  return v;
}

/** Whether the strip will show anything for this answer (so a hero can make room for it, or not). */
export const liveStripShows = (v: Loaded | null) => liveCells(v?.counts ?? null).length > 0;

/** One number that counts up from 0 once (700 ms); with reduced motion it is simply there. */
function CountUp({ cell, reduced, size }: { cell: LiveCell; reduced: boolean; size: number }) {
  // A tab opened in the background runs no animation frames, so the count would sit at 0 until it is looked at
  // (task 1.27 audit: "0 open tasks · ₹0 top pay today"). There, and with reduced motion, the number is simply there.
  const still = reduced || (typeof document !== 'undefined' && document.visibilityState === 'hidden');
  const [shownValue, setShownValue] = useState(still ? cell.value : 0);
  useEffect(() => {
    if (still) {
      setShownValue(cell.value);
      return;
    }
    const v = new Animated.Value(0);
    const id = v.addListener(({ value }) => setShownValue(Math.round(value * cell.value)));
    const anim = Animated.timing(v, { toValue: 1, duration: 700, easing: Easing.out(Easing.cubic), useNativeDriver: false });
    anim.start();
    return () => {
      anim.stop();
      v.removeListener(id);
    };
  }, [cell.value, still]);
  return <RNText style={tx('800', size, onHero.text, { fontVariant: ['tabular-nums'], letterSpacing: -0.3 })}>{liveNumber(shownValue, cell.money)}</RNText>;
}

/** The small green dot that breathes (still with reduced motion). */
function LiveDot({ reduced }: { reduced: boolean }) {
  const a = useRef(new Animated.Value(1)).current;
  useEffect(() => {
    if (reduced) {
      a.setValue(1);
      return;
    }
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(a, { toValue: 0.35, duration: 900, easing: Easing.inOut(Easing.quad), useNativeDriver: LOOP_NATIVE }),
        Animated.timing(a, { toValue: 1, duration: 900, easing: Easing.inOut(Easing.quad), useNativeDriver: LOOP_NATIVE }),
      ]),
    );
    loop.start();
    return () => loop.stop();
  }, [a, reduced]);
  return <Animated.View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: onHero.online, opacity: a }} />;
}

/**
 * The strip itself, on the green hero (phone) or the brand half (desktop). Renders nothing until there is at least
 * one real number. `data` comes from useLiveCounts, so the page can size the hero for it.
 */
export function LiveStrip({ data, desk = false, slim = false, style }: { data: Loaded | null; desk?: boolean; slim?: boolean; style?: StyleProp<ViewStyle> }) {
  const reduced = useReducedMotion();
  const cells = liveCells(data?.counts ?? null);
  // Re-read the "updated" line each minute while it shows.
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (cells.length === 0) return;
    const id = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(id);
  }, [cells.length]);
  if (!data || cells.length === 0) return null;
  const title = liveTitle(data.counts, data.label, data.near);
  const small = desk ? 13 : 12;
  const big = desk ? 22 : 18;
  // Desktop on a short window (task 1.27): the title and the numbers on one row, so the picture below keeps its room.
  if (slim) {
    return (
      <View
        testID="live-strip"
        accessibilityRole="summary"
        accessibilityLabel={`${title}. ${cells.map((c) => `${liveNumber(c.value, c.money)} ${c.label}`).join(', ')}.`}
        style={[{ flexDirection: 'row', alignItems: 'center', gap: 14, alignSelf: 'flex-start', backgroundColor: 'rgba(0,0,0,0.26)', borderRadius: 12, paddingVertical: 8, paddingHorizontal: 14 }, style]}
      >
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
          <LiveDot reduced={reduced} />
          <RNText numberOfLines={1} style={tx('700', small, onHero.text)}>{title}</RNText>
        </View>
        {cells.map((c) => (
          <View key={c.key} style={{ flexDirection: 'row', alignItems: 'baseline', gap: 5 }}>
            <CountUp cell={c} reduced={reduced} size={small + 3} />
            <RNText numberOfLines={1} style={tx('500', small - 1, 'rgba(255,255,255,0.9)')}>{c.label}</RNText>
          </View>
        ))}
      </View>
    );
  }
  return (
    <View
      testID="live-strip"
      accessibilityRole="summary"
      accessibilityLabel={`${title}. ${cells.map((c) => `${liveNumber(c.value, c.money)} ${c.label}`).join(', ')}.`}
      style={[{ backgroundColor: 'rgba(0,0,0,0.26)', borderRadius: 16, paddingVertical: desk ? 12 : 10, paddingHorizontal: desk ? 16 : 14 }, style]}
    >
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, flexShrink: 1 }}>
          <LiveDot reduced={reduced} />
          <RNText numberOfLines={1} style={tx('700', small + 1, onHero.text, { flexShrink: 1 })}>
            {title}
          </RNText>
        </View>
        <RNText style={tx('500', small - 1, onHero.textSoft)}>{updatedAgo(data.counts?.at, now)}</RNText>
      </View>
      <View style={{ flexDirection: 'row', gap: 6, marginTop: 6 }}>
        {cells.map((c) => (
          <View key={c.key} style={{ flex: 1, minWidth: 0 }}>
            <CountUp cell={c} reduced={reduced} size={big} />
            <RNText numberOfLines={1} style={tx('500', small - 1, 'rgba(255,255,255,0.9)')}>
              {c.label}
            </RNText>
          </View>
        ))}
      </View>
    </View>
  );
}
