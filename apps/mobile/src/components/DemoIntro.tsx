import { useCallback, useContext, useEffect, useRef, useState } from 'react';
import { View, Text as RNText, Pressable, Image, ScrollView, Animated, Easing, Platform, useWindowDimensions, type ImageSourcePropType, type LayoutChangeEvent } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Svg, { Defs, LinearGradient, Rect, Stop } from 'react-native-svg';
import { StatusBar } from 'expo-status-bar';
import { useVideoPlayer, VideoView, type VideoPlayer } from 'expo-video';
import { tx } from './primitives';
import { onHero } from '../theme';
import { TopInsetUsedCtx } from './topInsetUsed';
import { useReducedMotion } from '../lib/motion';
import {
  DEMO_QUEUE,
  DEMO_TINTS,
  DEMO_VIDEOS,
  chapterIndexAt,
  continueTarget,
  demoUrl,
  endGate,
  staleAfterSeek,
  stageRect,
  type DemoKey,
  type DemoSide,
} from '../lib/demoVideos';
import { WALK_COPY } from '../lib/walkthrough';

/** Metro needs a literal source for every chapter. Show these while buffering, offline and for reduced motion. */
const POSTERS: Record<DemoKey, ImageSourcePropType[]> = {
  hire: [
    require('../../assets/demo/hire-1.jpg'),
    require('../../assets/demo/hire-2.jpg'),
    require('../../assets/demo/hire-3.jpg'),
    require('../../assets/demo/hire-4.jpg'),
    require('../../assets/demo/hire-5.jpg'),
    require('../../assets/demo/hire-6.jpg'),
    require('../../assets/demo/hire-7.jpg'),
  ],
  earn: [
    require('../../assets/demo/earn-1.jpg'),
    require('../../assets/demo/earn-2.jpg'),
    require('../../assets/demo/earn-3.jpg'),
    require('../../assets/demo/earn-4.jpg'),
    require('../../assets/demo/earn-5.jpg'),
    require('../../assets/demo/earn-6.jpg'),
  ],
  map: [
    require('../../assets/demo/map-1.jpg'),
    require('../../assets/demo/map-2.jpg'),
    require('../../assets/demo/map-3.jpg'),
    require('../../assets/demo/map-4.jpg'),
    require('../../assets/demo/map-5.jpg'),
  ],
};

/** No first frame after this long (no internet, or the file is not there yet): show the poster and the lines instead. */
const LOAD_TIMEOUT_MS = 8000;
/** With no video, each line stays this long before the next. */
const FALLBACK_STEP_MS = 5000;

// Expo web stores this URL until the one visible VideoView mounts. Calling replace() on a mounted
// video instead starts playback, then React sets src again and the browser aborts the pending play().
function initialSource(key: DemoKey) {
  return Platform.OS === 'web' ? demoUrl(key, process.env.EXPO_PUBLIC_SUPABASE_URL) : null;
}

export type DemoIntroProps = {
  /** The side the person is on: where the end leaves them, unless they pick the other bar. */
  side: DemoSide;
  /** Skip. */
  onSkip: () => void;
  /** Watched (or continued) to the end. The side it opened on, or the one picked on the bars. */
  onDone: (side: DemoSide) => void;
};

/**
 * "How TaskDrop works": the title, Skip, and the demo videos (plan task 1.33) one after another with a named bar each
 * (owner, 7 Dec 2026: "three different bars: hire, earn, map"), always in that order.
 * A tap on a bar plays that video. It plays at once; the end and Skip both leave to where the person was.
 * The picture comes from the video, with accessible captions and controls drawn here. The videos
 * stream and are kept on the phone (expo-video caching); with no video the chapter stills play instead.
 */
export function DemoIntro({ side: startSide, onSkip, onDone }: DemoIntroProps) {
  const safe = useSafeAreaInsets();
  // When a banner already fills the status-bar gap, the screen starts below it.
  const topUsed = useContext(TopInsetUsedCtx);
  const [side, setSide] = useState<DemoSide>(startSide);
  const [idx, setIdx] = useState(0);
  const [progress, setProgress] = useState(0);
  const key = DEMO_QUEUE[idx];
  const tint = DEMO_TINTS[DEMO_VIDEOS[key].tint];

  const setup = useCallback((pl: VideoPlayer) => {
    pl.muted = true;
    pl.loop = false;
    pl.timeUpdateEventInterval = 0.2;
  }, []);
  // Native players start empty and cache the next clip only after the first frame.
  const players: Record<DemoKey, VideoPlayer> = {
    hire: useVideoPlayer(initialSource('hire'), setup),
    earn: useVideoPlayer(initialSource('earn'), setup),
    map: useVideoPlayer(initialSource('map'), setup),
  };
  const loaded = useRef<Set<DemoKey>>(new Set());
  const load = useCallback(
    (k: DemoKey) => {
      if (Platform.OS === 'web' || loaded.current.has(k)) return;
      const uri = demoUrl(k, process.env.EXPO_PUBLIC_SUPABASE_URL);
      if (!uri) return;
      loaded.current.add(k);
      try {
        players[k].replace({ uri, useCaching: true });
      } catch {
        // The player could not take the source: the poster and lines play instead (the load timeout catches it).
      }
    },
    // The players live as long as this screen.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );

  const show = (i: number) => {
    players[key].pause();
    setProgress(0);
    setIdx(i);
  };
  const pick = (i: number) => {
    const k = DEMO_QUEUE[i];
    if (k !== 'map') setSide(k);
    if (i === idx) return;
    show(i);
  };

  return (
    <View style={{ flex: 1, backgroundColor: tint.edge[tint.edge.length - 1][1] }}>
      <StatusBar style="light" />
      {/* One colour run behind everything, the top row included. */}
      <Svg width="100%" height="100%" style={{ position: 'absolute', left: 0, top: 0 }}>
        <Defs>
          <LinearGradient id={`demoBack-${key}`} x1="0" y1="0" x2="0" y2="1">
            {tint.edge.map(([at, colour]) => (
              <Stop key={at} offset={at} stopColor={colour} />
            ))}
          </LinearGradient>
        </Defs>
        <Rect width="100%" height="100%" fill={`url(#demoBack-${key})`} />
      </Svg>
      <View style={{ paddingTop: topUsed ? 0 : safe.top }}>
        <View style={{ height: 48, paddingLeft: 20, paddingRight: 8, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
          <RNText accessibilityRole="header" numberOfLines={1} style={[tx('800', 16, onHero.text), { flexShrink: 1 }]}>{WALK_COPY.header}</RNText>
          <Pressable
            onPress={() => {
              players[key].pause();
              onSkip();
            }}
            accessibilityRole="button"
            accessibilityLabel="Skip"
            style={({ pressed }) => ({ minHeight: 44, minWidth: 56, paddingHorizontal: 12, alignItems: 'center', justifyContent: 'center', opacity: pressed ? 0.7 : 1 })}
          >
            <RNText style={tx('700', 15, onHero.text)}>Skip</RNText>
          </Pressable>
        </View>
        <View accessibilityRole="tablist" style={{ flexDirection: 'row', gap: 8, paddingHorizontal: 20 }}>
          {DEMO_QUEUE.map((k, i) => {
            const on = i === idx;
            const fill = on ? progress : i < idx ? 1 : 0;
            return (
              <Pressable
                key={k}
                onPress={() => pick(i)}
                accessibilityRole="tab"
                accessibilityState={{ selected: on }}
                accessibilityLabel={k === 'hire' ? 'Hire side' : k === 'earn' ? 'Earn side' : 'Map'}
                style={{ flex: 1, minHeight: 44, justifyContent: 'center', gap: 6 }}
              >
                <RNText numberOfLines={1} style={tx(on ? '800' : '600', 14, onHero.text, { textAlign: 'center' })}>{DEMO_VIDEOS[k].name}</RNText>
                <View style={{ height: 5, borderRadius: 3, backgroundColor: onHero.line, overflow: 'hidden' }}>
                  <View style={{ width: `${Math.max(0, Math.min(1, fill)) * 100}%`, height: '100%', borderRadius: 3, backgroundColor: onHero.text }} />
                </View>
              </Pressable>
            );
          })}
        </View>
      </View>
      <DemoStage
        key={key}
        demo={key}
        player={players[key]}
        load={load}
        next={DEMO_QUEUE[idx + 1] ?? null}
        onProgress={setProgress}
        onDone={() => {
          if (idx + 1 < DEMO_QUEUE.length) show(idx + 1);
          else {
            players[key].pause();
            onDone(side);
          }
        }}
      />
    </View>
  );
}

/** Show one film or its stills, using the same chapter position for both. */
function DemoStage({
  demo,
  player,
  load,
  next,
  onProgress,
  onDone,
}: {
  demo: DemoKey;
  player: VideoPlayer;
  load: (k: DemoKey) => void;
  next: DemoKey | null;
  /** How much of this video has played, 0 to 1, for its bar. */
  onProgress: (p: number) => void;
  onDone: () => void;
}) {
  const { bottom } = useSafeAreaInsets();
  const win = useWindowDimensions();
  const reduced = useReducedMotion();
  const v = DEMO_VIDEOS[demo];
  // The real size left under the bars, less the bottom system bar.
  const [size, setSize] = useState({ w: win.width, h: win.height });
  const onLayout = (e: LayoutChangeEvent) => setSize({ w: e.nativeEvent.layout.width, h: e.nativeEvent.layout.height });
  const box = { w: size.w, h: Math.max(1, size.h - bottom) };
  const r = stageRect(box.w, box.h);
  const [t, setT] = useState(0);
  // Expo web retains the first onFirstFrameRender callback. Keep the latest Continue target available to it.
  const position = useRef(0);
  const setTime = useCallback((time: number) => {
    position.current = time;
    setT(time);
  }, []);
  const [shown, setShown] = useState(false);
  const [failed, setFailed] = useState(false);
  const fade = useRef(new Animated.Value(0)).current;
  const done = useRef(false);
  // Kept in a ref: `onDone` is new on every render of the screen above, and the start effect below must run once per
  // video. It used to run again then and sent the map video back to 0 (owner's 7 Dec recording: Continue looped).
  const onDoneRef = useRef(onDone);
  useEffect(() => {
    onDoneRef.current = onDone;
  }, [onDone]);
  const finish = useCallback(() => {
    if (done.current) return;
    done.current = true;
    onDoneRef.current();
  }, []);
  const seek = useRef<{ to: number; at: number } | null>(null);

  const playing = useRef(false);
  const broken = useRef(false);
  const jump = useCallback((to: number) => {
    seek.current = { to, at: Date.now() };
    player.currentTime = to;
  }, [player]);

  // Start this video from the top. A Continue tap before the first frame is applied when the film arrives.
  useEffect(() => {
    if (reduced) {
      player.pause();
      playing.current = false;
      setShown(false);
      fade.setValue(0);
      return;
    }
    load(demo);
    const gate = endGate(v.total);
    try {
      player.currentTime = 0;
      // Expo web discards the play promise. A Skip or a change of tab during loading would
      // pause that pending request. Wait for this particular video element's first frame.
      if (Platform.OS !== 'web') player.play();
    } catch {
      setFailed(true);
    }
    const subs = [
      player.addListener('timeUpdate', ({ currentTime }) => {
        if (!playing.current || staleAfterSeek(seek.current, currentTime, Date.now())) return;
        seek.current = null;
        setTime(currentTime);
        if (gate.time(currentTime)) finish();
      }),
      player.addListener('playToEnd', () => {
        if (playing.current && gate.ended()) finish();
      }),
      player.addListener('statusChange', ({ status }) => {
        if (status === 'error') {
          broken.current = true;
          playing.current = false;
          setFailed(true);
        }
        // Native players may need a second play request after replacing their source.
        if (Platform.OS !== 'web' && status === 'readyToPlay' && !done.current && !broken.current) player.play();
      }),
    ];
    return () => subs.forEach((s) => s.remove());
  }, [demo, player, load, v.total, finish, reduced, fade, setTime]);
  useEffect(() => {
    if (!reduced && shown && next) load(next);
  }, [shown, next, load, reduced]);
  useEffect(() => {
    if (shown || failed || reduced) return;
    const id = setTimeout(() => setFailed(true), LOAD_TIMEOUT_MS);
    return () => clearTimeout(id);
  }, [shown, failed, reduced]);
  useEffect(() => {
    if (!failed) return;
    player.pause();
    fade.setValue(0);
    setShown(false);
  }, [failed, player, fade]);

  const onContinue = useCallback(() => {
    const to = continueTarget(demo, position.current);
    if (to === 'end') finish();
    else {
      setTime(to);
      if (playing.current) {
        jump(to);
        player.play();
      }
    }
  }, [demo, finish, setTime, jump, player]);

  // With reduced motion, each still stays until Continue. Offline, advance automatically as well.
  const ci = chapterIndexAt(demo, t);
  useEffect(() => {
    if (!failed || reduced) return;
    const id = setTimeout(onContinue, FALLBACK_STEP_MS);
    return () => clearTimeout(id);
  }, [failed, reduced, ci, onContinue]);

  const onFirstFrame = () => {
    if (reduced || broken.current || done.current || playing.current) return;
    playing.current = true;
    setFailed(false);
    if (position.current > 0) jump(position.current);
    player.play();
    setShown(true);
    Animated.timing(fade, { toValue: 1, duration: 260, easing: Easing.out(Easing.quad), useNativeDriver: Platform.OS !== 'web' }).start();
  };

  const progress = Math.min(1, t / v.total);
  useEffect(() => onProgress(progress), [onProgress, progress]);

  // Each part's label and lines fade in.
  const words = useRef(new Animated.Value(1)).current;
  useEffect(() => {
    if (reduced) return;
    words.setValue(0);
    const a = Animated.timing(words, { toValue: 1, duration: 240, easing: Easing.out(Easing.quad), useNativeDriver: Platform.OS !== 'web' });
    a.start();
    return () => {
      a.stop();
      words.setValue(1);
    };
  }, [ci, reduced, words]);

  const c = v.chapters[ci];
  const tint = DEMO_TINTS[v.tint];
  return (
    <View style={{ flex: 1, paddingBottom: bottom }} onLayout={onLayout}>
      <ScrollView contentContainerStyle={{ flexGrow: 1, paddingVertical: 12, alignItems: 'center', justifyContent: 'center' }}>
        <View style={{ width: r.width }}>
          {/* Display the top 900 px of the film. Android needs a texture view for clipping and opacity. */}
          <View pointerEvents="none" style={{ alignSelf: 'center', width: r.frame, height: r.height, borderRadius: 22, overflow: 'hidden', backgroundColor: onHero.chip }}>
            <Image source={POSTERS[demo][ci]} resizeMode="cover" style={{ width: '100%', height: '100%' }} accessibilityIgnoresInvertColors />
            {!reduced && (
              <Animated.View style={{ position: 'absolute', left: 0, top: 0, width: r.frame, height: r.videoHeight, opacity: fade }}>
                <VideoView player={player} nativeControls={false} contentFit="contain" surfaceType="textureView" style={{ width: '100%', height: '100%' }} onFirstFrameRender={onFirstFrame} />
              </Animated.View>
            )}
          </View>
          <Animated.View accessible accessibilityLiveRegion="polite" style={{ marginTop: 12, minHeight: r.width < 350 ? 124 : 102, opacity: words }}>
            <RNText style={tx('700', 13, tint.label, { lineHeight: 18 })}>{ci + 1} of {v.chapters.length}   ·   {c.lab}</RNText>
            <RNText style={tx('800', 25, onHero.text, { marginTop: 3, lineHeight: 31, letterSpacing: -0.4 })}>{c.head}</RNText>
            <RNText style={tx('500', 16, onHero.text, { marginTop: 5, lineHeight: 22 })}>{c.sub}</RNText>
          </Animated.View>
          <Pressable
            onPress={onContinue}
            accessibilityRole="button"
            accessibilityLabel="Continue"
            style={({ pressed }) => ({
              minHeight: 52,
              marginTop: 14,
              borderRadius: 999,
              backgroundColor: onHero.text,
              alignItems: 'center',
              justifyContent: 'center',
              opacity: pressed ? 0.85 : 1,
            })}
          >
            <RNText style={tx('800', 17, tint.button)}>Continue ›</RNText>
          </Pressable>
        </View>
      </ScrollView>
    </View>
  );
}
