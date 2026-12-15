import { useCallback, useContext, useEffect, useRef, useState } from 'react';
import { View, Text as RNText, Pressable, Image, Animated, Easing, Platform, useWindowDimensions, type ImageSourcePropType, type LayoutChangeEvent } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Svg, { Defs, LinearGradient, Rect, Stop } from 'react-native-svg';
import { StatusBar } from 'expo-status-bar';
import { useVideoPlayer, VideoView, type VideoPlayer } from 'expo-video';
import { tx } from './primitives';
import { TopInsetUsedCtx } from './topInsetUsed';
import { useReducedMotion } from '../lib/motion';
import {
  DEMO_QUEUE,
  DEMO_TINTS,
  DEMO_VIDEOS,
  STAGE_SPOTS,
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

/** Bundled: the first frame shows at once, and with no internet the poster and the lines are the demo. */
const POSTERS: Record<DemoKey, ImageSourcePropType> = {
  hire: require('../../assets/demo/demo-hire.jpg'),
  earn: require('../../assets/demo/demo-earn.jpg'),
  map: require('../../assets/demo/demo-map.jpg'),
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
 * Only the phone is shown out of each video; the bars, the text, Continue and the colours are drawn here. The videos
 * stream and are kept on the phone (expo-video caching); with no video the bundled poster and the lines play instead.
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
          <RNText accessibilityRole="header" numberOfLines={1} style={[tx('800', 16, '#FFFFFF'), { flexShrink: 1 }]}>{WALK_COPY.header}</RNText>
          <Pressable
            onPress={() => {
              players[key].pause();
              onSkip();
            }}
            accessibilityRole="button"
            accessibilityLabel="Skip"
            style={({ pressed }) => ({ minHeight: 44, minWidth: 56, paddingHorizontal: 12, alignItems: 'center', justifyContent: 'center', opacity: pressed ? 0.7 : 1 })}
          >
            <RNText style={tx('700', 15, '#FFFFFF')}>Skip</RNText>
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
                <RNText numberOfLines={1} style={tx(on ? '800' : '600', 14, '#FFFFFF', { textAlign: 'center' })}>{DEMO_VIDEOS[k].name}</RNText>
                <View style={{ height: 5, borderRadius: 3, backgroundColor: 'rgba(255,255,255,0.34)', overflow: 'hidden' }}>
                  <View style={{ width: `${Math.max(0, Math.min(1, fill)) * 100}%`, height: '100%', borderRadius: 3, backgroundColor: '#FFFFFF' }} />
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

/** One video: the phone cut out of it, with the label, the lines and Continue around it. */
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

  // Start this video from the top; the next one starts loading once this one plays.
  useEffect(() => {
    load(demo);
    const gate = endGate(v.end);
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
        if (staleAfterSeek(seek.current, currentTime, Date.now())) return;
        seek.current = null;
        setT(currentTime);
        if (gate.time(currentTime)) finish();
      }),
      player.addListener('playToEnd', () => {
        if (gate.ended()) finish();
      }),
      player.addListener('statusChange', ({ status }) => {
        if (status === 'error') {
          broken.current = true;
          setFailed(true);
        }
        // Native players may need a second play request after replacing their source.
        if (Platform.OS !== 'web' && status === 'readyToPlay' && !done.current && !failedRef.current) player.play();
      }),
    ];
    return () => subs.forEach((s) => s.remove());
  }, [demo, player, load, v.end, finish]);
  useEffect(() => {
    if (shown && next) load(next);
  }, [shown, next, load]);
  useEffect(() => {
    if (shown || failed) return;
    const id = setTimeout(() => setFailed(true), LOAD_TIMEOUT_MS);
    return () => clearTimeout(id);
  }, [shown, failed]);
  const failedRef = useRef(false);
  // The player itself gave up (a late video has not): the lines play to the end.
  const broken = useRef(false);
  useEffect(() => {
    failedRef.current = failed;
    if (!failed) return;
    player.pause();
    fade.setValue(0);
    setShown(false);
  }, [failed, player, fade]);

  // With no video, the lines step on by themselves; Continue steps at once.
  const [fi, setFi] = useState(0);
  useEffect(() => {
    if (!failed) return;
    const id = setTimeout(() => (fi + 1 < v.chapters.length ? setFi(fi + 1) : finish()), FALLBACK_STEP_MS);
    return () => clearTimeout(id);
  }, [failed, fi, v.chapters.length, finish]);

  const onFirstFrame = () => {
    if (broken.current || done.current) return;
    // It came after the wait was over (weak mobile data): it takes over from the part the lines have reached.
    if (failedRef.current) {
      const at = v.chapters[fi].start;
      failedRef.current = false;
      setFailed(false);
      setT(at);
      player.currentTime = at;
      player.play();
    } else if (Platform.OS === 'web') {
      player.play();
    }
    setShown(true);
    if (reduced) fade.setValue(1);
    else Animated.timing(fade, { toValue: 1, duration: 260, easing: Easing.out(Easing.quad), useNativeDriver: Platform.OS !== 'web' }).start();
  };

  const onContinue = () => {
    if (failed || !shown) {
      if (fi + 1 < v.chapters.length) setFi(fi + 1);
      else finish();
      return;
    }
    const to = continueTarget(demo, t);
    if (to === 'end') finish();
    else {
      seek.current = { to, at: Date.now() };
      setT(to);
      player.currentTime = to;
      player.play();
    }
  };

  const lines = failed || !shown;
  const ci = lines ? fi : chapterIndexAt(demo, t);
  const progress = lines ? (failed ? (fi + 1) / v.chapters.length : 0) : t / v.end;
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

  const s = r.s;
  const c = v.chapters[ci];
  const d = STAGE_SPOTS.device;
  const k = STAGE_SPOTS.cont;
  return (
    <View style={{ flex: 1 }} onLayout={onLayout}>
      <View style={{ position: 'absolute', left: r.x, top: r.y, width: r.w, height: r.h }} pointerEvents="box-none">
        <Animated.View pointerEvents="none" style={{ position: 'absolute', top: STAGE_SPOTS.lab.y * s, left: STAGE_SPOTS.lab.x * s, right: STAGE_SPOTS.lab.x * s, opacity: words }}>
          <RNText maxFontSizeMultiplier={1} style={tx('800', 14 * s, '#FFFFFF')}>{c.lab}</RNText>
        </Animated.View>
        {/* The poster picture is under the video, and in its place with no internet. The video is kept while the lines
            play, so a late one can still arrive. A texture view, so Android cuts the round corners and fades it. */}
        <View pointerEvents="none" style={{ position: 'absolute', left: d.x * s, top: d.y * s, width: d.w * s, height: d.h * s, borderRadius: d.r * s, overflow: 'hidden', backgroundColor: '#0B0D0F' }}>
          <Image source={POSTERS[demo]} resizeMode="cover" style={{ width: '100%', height: '100%' }} accessibilityIgnoresInvertColors />
          <Animated.View style={{ position: 'absolute', left: -d.x * s, top: -d.y * s, width: r.w, height: r.h, opacity: fade }}>
            <VideoView player={player} nativeControls={false} contentFit="contain" surfaceType="textureView" style={{ width: '100%', height: '100%' }} onFirstFrameRender={onFirstFrame} />
          </Animated.View>
        </View>
        <Animated.View pointerEvents="none" style={{ position: 'absolute', left: 24 * s, right: 24 * s, bottom: STAGE_SPOTS.capBottom * s, opacity: words }}>
          <RNText maxFontSizeMultiplier={1} style={tx('800', 25 * s, '#FFFFFF', { lineHeight: 28 * s, letterSpacing: -0.4 * s })}>{c.head}</RNText>
          <RNText maxFontSizeMultiplier={1} style={tx('500', 14.5 * s, '#FFFFFF', { marginTop: 6 * s, lineHeight: 20.6 * s })}>{c.sub}</RNText>
        </Animated.View>
        <Pressable
          onPress={onContinue}
          accessibilityRole="button"
          accessibilityLabel="Continue"
          style={({ pressed }) => ({
            position: 'absolute',
            left: k.x * s,
            top: k.y * s,
            width: k.w * s,
            height: k.h * s,
            borderRadius: 999,
            backgroundColor: '#FFFFFF',
            alignItems: 'center',
            justifyContent: 'center',
            opacity: pressed ? 0.85 : 1,
          })}
        >
          <RNText maxFontSizeMultiplier={1} style={tx('800', 17 * s, DEMO_TINTS[v.tint].button)}>Continue ›</RNText>
        </Pressable>
      </View>
    </View>
  );
}
