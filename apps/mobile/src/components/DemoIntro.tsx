import { useCallback, useContext, useEffect, useRef, useState } from 'react';
import { View, Text as RNText, Pressable, Image, Animated, Easing, useWindowDimensions, type ImageSourcePropType, type LayoutChangeEvent } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Svg, { Defs, LinearGradient, Rect, Stop } from 'react-native-svg';
import { StatusBar } from 'expo-status-bar';
import { useVideoPlayer, VideoView, type VideoPlayer } from 'expo-video';
import { tx } from './primitives';
import { TopInsetUsedCtx } from './topInsetUsed';
import { useReducedMotion } from '../lib/motion';
import {
  DEMO_TINTS,
  DEMO_VIDEOS,
  STAGE_SPOTS,
  chapterIndexAt,
  continueTarget,
  demoQueue,
  demoUrl,
  endGate,
  stageRect,
  type DemoKey,
  type DemoSide,
  type DemoTint,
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

export type DemoIntroProps = {
  /** The side it opens on; the Hire / Earn switch at the top changes it. */
  side: DemoSide;
  /** Skip. */
  onSkip: () => void;
  /** Watched (or continued) to the end, on this side. */
  onDone: (side: DemoSide) => void;
};

/**
 * "How TaskDrop works": the old walkthrough's title and Hire / Earn switch, with the demo videos (plan task 1.33) where
 * its pictures were (owner, 6 Dec 2026: only the onboarding video was to change, no new pages around it). It plays at
 * once: that side's video, then the map; the end and Skip both leave to where the person was.
 * Each video is a recording laid out on a 360x800 stage with its own label, headline, line, Continue and Skip drawn in;
 * this screen puts real buttons over Continue and Skip. The videos stream and are kept on the phone (expo-video
 * caching); with no video the bundled poster and the lines play instead.
 */
export function DemoIntro({ side: startSide, onSkip, onDone }: DemoIntroProps) {
  const safe = useSafeAreaInsets();
  // When the staging ribbon (or a banner) already fills the status-bar gap, the screen starts below it.
  const topUsed = useContext(TopInsetUsedCtx);
  const [side, setSide] = useState<DemoSide>(startSide);
  const [idx, setIdx] = useState(0);
  const queue = demoQueue(side);
  const key = queue[idx];
  const [tint, setTint] = useState<DemoTint>(startSide === 'hire' ? 'h' : 'e');

  const setup = useCallback((pl: VideoPlayer) => {
    pl.muted = true;
    pl.loop = false;
    pl.timeUpdateEventInterval = 0.2;
  }, []);
  // One player per video, made empty and filled only when needed, so nothing downloads before it can be watched.
  const players: Record<DemoKey, VideoPlayer> = {
    hire: useVideoPlayer(null, setup),
    earn: useVideoPlayer(null, setup),
    map: useVideoPlayer(null, setup),
  };
  const loaded = useRef<Set<DemoKey>>(new Set());
  const load = useCallback(
    (k: DemoKey) => {
      if (loaded.current.has(k)) return;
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

  const pick = (s: DemoSide) => {
    if (s === side && idx === 0) return;
    players[key].pause();
    setSide(s);
    setIdx(0);
  };

  const top = DEMO_TINTS[tint].edge[0][1];
  return (
    <View style={{ flex: 1, backgroundColor: top, paddingTop: topUsed ? 0 : safe.top }}>
      <StatusBar style="light" />
      <View style={{ height: 56, paddingHorizontal: 16, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
        <RNText accessibilityRole="header" numberOfLines={1} style={[tx('800', 16, '#FFFFFF'), { flexShrink: 1 }]}>{WALK_COPY.header}</RNText>
        <View style={{ flexDirection: 'row', padding: 3, borderRadius: 999, backgroundColor: 'rgba(0,0,0,0.22)' }}>
          {(['hire', 'earn'] as const).map((s) => {
            const on = s === side;
            return (
              <Pressable
                key={s}
                onPress={() => pick(s)}
                accessibilityRole="tab"
                accessibilityState={{ selected: on }}
                accessibilityLabel={s === 'hire' ? 'Hire side' : 'Earn side'}
                hitSlop={{ top: 6, bottom: 6 }}
                style={{ minHeight: 34, paddingHorizontal: 18, borderRadius: 999, justifyContent: 'center', backgroundColor: on ? '#FFFFFF' : 'transparent' }}
              >
                <RNText style={tx('800', 13.5, on ? DEMO_TINTS[s === 'hire' ? 'h' : 'e'].button : '#FFFFFF')}>{s === 'hire' ? 'Hire' : 'Earn'}</RNText>
              </Pressable>
            );
          })}
        </View>
      </View>
      <DemoStage
        key={`${side}-${key}`}
        demo={key}
        player={players[key]}
        load={load}
        next={queue[idx + 1] ?? null}
        onTint={setTint}
        onDone={() => {
          players[key].pause();
          if (idx + 1 < queue.length) setIdx(idx + 1);
          else onDone(side);
        }}
        onSkip={() => {
          players[key].pause();
          onSkip();
        }}
      />
    </View>
  );
}

/** One video, fitted under the top row with bands in its own colours, and real buttons over Continue and Skip. */
function DemoStage({
  demo,
  player,
  load,
  next,
  onTint,
  onDone,
  onSkip,
}: {
  demo: DemoKey;
  player: VideoPlayer;
  load: (k: DemoKey) => void;
  next: DemoKey | null;
  /** The colour of the part on screen, for the top row. */
  onTint: (t: DemoTint) => void;
  onDone: () => void;
  onSkip: () => void;
}) {
  const { bottom } = useSafeAreaInsets();
  const win = useWindowDimensions();
  const reduced = useReducedMotion();
  const v = DEMO_VIDEOS[demo];
  // The real size of this screen (a staging ribbon or a banner above it takes some height), less the bottom system bar.
  const [size, setSize] = useState({ w: win.width, h: win.height });
  const onLayout = (e: LayoutChangeEvent) => setSize({ w: e.nativeEvent.layout.width, h: e.nativeEvent.layout.height });
  const box = { w: size.w, h: Math.max(1, size.h - bottom) };
  const r = stageRect(box.w, box.h);
  const [t, setT] = useState(0);
  const [shown, setShown] = useState(false);
  const [failed, setFailed] = useState(false);
  const fade = useRef(new Animated.Value(0)).current;
  const done = useRef(false);
  const finish = useCallback(() => {
    if (done.current) return;
    done.current = true;
    onDone();
  }, [onDone]);

  // Start this video from the top; the next one starts loading once this one plays.
  useEffect(() => {
    load(demo);
    const gate = endGate(v.end);
    try {
      player.currentTime = 0;
      player.play();
    } catch {
      setFailed(true);
    }
    const subs = [
      player.addListener('timeUpdate', ({ currentTime }) => {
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
        // A source set just now (a replay, or the map video before it had loaded): play once it can. On the web a
        // play() sent before the file is there is dropped.
        if (status === 'readyToPlay' && !done.current && !failedRef.current) player.play();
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
    }
    setShown(true);
    if (reduced) fade.setValue(1);
    else Animated.timing(fade, { toValue: 1, duration: 260, easing: Easing.out(Easing.quad), useNativeDriver: true }).start();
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
      player.currentTime = to;
      player.play();
    }
  };

  const ci = failed || !shown ? fi : chapterIndexAt(demo, t);
  const tintKey = v.chapters[ci].tint;
  const tint = DEMO_TINTS[tintKey];
  useEffect(() => onTint(tintKey), [onTint, tintKey]);
  const at = (q: { x: number; y: number; w: number; h: number }) => ({
    position: 'absolute' as const,
    left: r.x + q.x * r.s,
    top: r.y + q.y * r.s,
    width: q.w * r.s,
    height: q.h * r.s,
  });

  return (
    <View style={{ flex: 1, backgroundColor: tint.edge[tint.edge.length - 1][1] }} onLayout={onLayout}>
      {/* The bands beside the video (and behind the poster) run through the same colours as the video's own edge. */}
      <Svg width="100%" height={box.h} style={{ position: 'absolute', left: 0, top: 0 }}>
        <Defs>
          <LinearGradient id={`demoBand-${tintKey}`} x1="0" y1="0" x2="0" y2="1">
            {tint.edge.map(([at, colour]) => (
              <Stop key={at} offset={at} stopColor={colour} />
            ))}
          </LinearGradient>
        </Defs>
        <Rect width="100%" height="100%" fill={`url(#demoBand-${tintKey})`} />
      </Svg>
      <View style={{ position: 'absolute', left: 0, right: 0, top: 0, height: box.h }}>
        {/* Under the video, and in its place with no internet: the poster and the lines, laid out like the video. */}
        <PosterStage demo={demo} ci={ci} r={r} tint={tint} progress={failed || !shown ? (fi + 1) / v.chapters.length : t / v.end} />
        {/* Kept while the lines play, so a late video can still arrive. */}
        <Animated.View pointerEvents="none" style={{ position: 'absolute', left: r.x, top: r.y, width: r.w, height: r.h, opacity: fade }}>
          <VideoView player={player} nativeControls={false} contentFit="contain" style={{ width: '100%', height: '100%' }} onFirstFrameRender={onFirstFrame} />
        </Animated.View>
        <Pressable onPress={onSkip} accessibilityRole="button" accessibilityLabel="Skip" style={at(STAGE_SPOTS.skip)} />
        <Pressable onPress={onContinue} accessibilityRole="button" accessibilityLabel="Continue" style={[at(STAGE_SPOTS.cont), { borderRadius: 999 }]} />
      </View>
    </View>
  );
}

/** The video's layout drawn by the app: shown while a video loads, and instead of it with no internet. */
function PosterStage({
  demo,
  ci,
  r,
  tint,
  progress,
}: {
  demo: DemoKey;
  ci: number;
  r: { x: number; y: number; w: number; h: number; s: number };
  tint: { button: string };
  progress: number;
}) {
  const s = r.s;
  const c = DEMO_VIDEOS[demo].chapters[ci];
  const d = STAGE_SPOTS.device;
  const tr = STAGE_SPOTS.track;
  const k = STAGE_SPOTS.cont;
  return (
    <View pointerEvents="none" style={{ position: 'absolute', left: r.x, top: r.y, width: r.w, height: r.h, overflow: 'hidden' }}>
      <View style={{ position: 'absolute', left: tr.x * s, top: tr.y * s, width: tr.w * s, height: tr.h * s, borderRadius: 2 * s, backgroundColor: 'rgba(255,255,255,0.26)', overflow: 'hidden' }}>
        <View style={{ width: `${Math.max(0, Math.min(1, progress)) * 100}%`, height: '100%', backgroundColor: '#FFFFFF' }} />
      </View>
      <RNText style={[tx('700', 15 * s, '#FFFFFF'), { position: 'absolute', top: 12 * s, right: 22 * s, lineHeight: 24 * s }]}>Skip</RNText>
      <RNText style={[tx('800', 14 * s, '#FFFFFF'), { position: 'absolute', top: STAGE_SPOTS.lab.y * s, left: STAGE_SPOTS.lab.x * s }]}>{c.lab}</RNText>
      <View style={{ position: 'absolute', left: d.x * s, top: d.y * s, width: d.w * s, height: d.h * s, borderRadius: d.r * s, overflow: 'hidden', backgroundColor: '#0B0D0F' }}>
        <Image source={POSTERS[demo]} resizeMode="cover" style={{ width: '100%', height: '100%' }} accessibilityIgnoresInvertColors />
      </View>
      <View style={{ position: 'absolute', left: 24 * s, right: 24 * s, bottom: STAGE_SPOTS.capBottom * s }}>
        <RNText style={tx('800', 25 * s, '#FFFFFF', { lineHeight: 28 * s, letterSpacing: -0.4 * s })}>{c.head}</RNText>
        <RNText style={tx('500', 14.5 * s, 'rgba(255,255,255,0.9)', { marginTop: 6 * s, lineHeight: 20.6 * s })}>{c.sub}</RNText>
      </View>
      <View
        style={{
          position: 'absolute',
          left: k.x * s,
          top: k.y * s,
          width: k.w * s,
          height: k.h * s,
          borderRadius: 999,
          backgroundColor: '#FFFFFF',
          alignItems: 'center',
          justifyContent: 'center',
        }}
      >
        <RNText style={tx('800', 17 * s, tint.button)}>Continue ›</RNText>
      </View>
    </View>
  );
}
