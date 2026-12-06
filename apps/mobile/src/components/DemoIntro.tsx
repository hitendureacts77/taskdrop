import { useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { View, Text as RNText, Pressable, Image, Animated, Easing, useWindowDimensions, type ImageSourcePropType, type LayoutChangeEvent } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { StatusBar } from 'expo-status-bar';
import { useVideoPlayer, VideoView, type VideoPlayer } from 'expo-video';
import { tx } from './primitives';
import { TopInsetUsedCtx } from './topInsetUsed';
import { light } from '../theme';
import { useReducedMotion } from '../lib/motion';
import {
  DEMO_TINTS,
  DEMO_VIDEOS,
  STAGE_SPOTS,
  chapterIndexAt,
  continueTarget,
  demoQueue,
  demoUrl,
  stageRect,
  type DemoKey,
} from '../lib/demoVideos';
import type { DemoSide } from '../lib/demoSide';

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
  /** First run: the Hire/Earn pick comes first, then that side's video, then the map video. */
  first: boolean;
  /** A replay: the one video to play (from the "?" buttons, Profile and the menu). Ignored on a first run. */
  replay?: DemoKey;
  /** The pick was made (first run): remember it and switch the app to that side. */
  onPick?: (side: DemoSide) => void;
  /** The start card's main button: post (Hire), find work (Earn) or open the map. */
  onCta: (key: DemoKey) => void;
  /** "Create my account", when offered. */
  onAccount?: () => void;
  /** The start card's quiet link: look around as a guest (first run) or go back (replay). */
  onLeave: () => void;
  leaveLabel: string;
  /** First run only: someone who already has an account goes straight to sign-in from the pick. */
  onSignIn?: () => void;
};

/**
 * The onboarding demo (plan task 1.33, design approved 6 Dec): Wrestle AI's pattern with TaskDrop's real screens.
 * Each video is a full-screen recording laid out on a 360x800 stage with its own label, headline, line, Continue and
 * Skip drawn in; this screen fits it inside the safe area and puts real buttons over Continue and Skip. Continue jumps
 * to the next part (then the next video, then the start card); Skip goes straight to the start card, which the app
 * draws itself so its buttons are real. The videos stream and are kept on the phone (expo-video caching); the chosen
 * side's video starts loading on the pick, and with no video the bundled poster and the lines play instead.
 */
export function DemoIntro(p: DemoIntroProps) {
  const [side, setSide] = useState<DemoSide | null>(null);
  const [stage, setStage] = useState<'pick' | 'play' | 'card'>(p.first ? 'pick' : 'play');
  const queue = useMemo<DemoKey[]>(() => {
    if (!p.first) return demoQueue({ first: false, key: p.replay ?? 'hire' });
    return side ? demoQueue({ first: true, key: side }) : [];
  }, [p.first, p.replay, side]);
  const [idx, setIdx] = useState(0);
  const key: DemoKey | null = queue[idx] ?? null;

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

  // On the pick, both sides start loading, so whichever is tapped is ready (the first seconds only: the player
  // buffers a little ahead). A replay loads its one video at once.
  useEffect(() => {
    if (stage === 'pick') {
      load('hire');
      load('earn');
    }
  }, [stage, load]);

  const pick = (s: DemoSide) => {
    p.onPick?.(s);
    setSide(s);
    setIdx(0);
    setStage('play');
    // The side not picked stops loading.
    const other = s === 'hire' ? players.earn : players.hire;
    other.pause();
  };

  if (stage === 'pick') return <PickSide onPick={pick} onSignIn={p.onSignIn} />;
  if (stage === 'card' || !key) {
    const cardKey: DemoKey = p.first ? side ?? 'hire' : p.replay ?? 'hire';
    return <StartCard ctaKey={cardKey} onCta={() => p.onCta(cardKey)} onAccount={p.onAccount} onLeave={p.onLeave} leaveLabel={p.leaveLabel} />;
  }
  return (
    <DemoStage
      key={key}
      demo={key}
      player={players[key]}
      load={load}
      next={queue[idx + 1] ?? null}
      onDone={() => {
        players[key].pause();
        if (idx + 1 < queue.length) setIdx(idx + 1);
        else setStage('card');
      }}
      onSkip={() => {
        for (const k of queue) players[k].pause();
        setStage('card');
      }}
    />
  );
}

/** "I want to hire" / "I want to earn": the only choice in onboarding. */
function PickSide({ onPick, onSignIn }: { onPick: (s: DemoSide) => void; onSignIn?: () => void }) {
  const insets = useSafeAreaInsets();
  const card = (s: DemoSide, title: string, sub: string) => {
    const tint = DEMO_TINTS[s === 'hire' ? 'h' : 'e'];
    return (
      <Pressable
        onPress={() => onPick(s)}
        accessibilityRole="button"
        accessibilityLabel={title}
        style={({ pressed }) => ({
          backgroundColor: tint.button,
          borderRadius: 22,
          paddingVertical: 22,
          paddingHorizontal: 20,
          transform: [{ scale: pressed ? 0.98 : 1 }],
        })}
      >
        <RNText style={tx('800', 22, '#FFFFFF', { letterSpacing: -0.4 })}>{title}</RNText>
        <RNText style={tx('500', 14.5, 'rgba(255,255,255,0.9)', { marginTop: 4, lineHeight: 20 })}>{sub}</RNText>
      </Pressable>
    );
  };
  return (
    <View style={{ flex: 1, backgroundColor: light.bg, paddingTop: insets.top + 28, paddingBottom: insets.bottom + 20, paddingHorizontal: 22 }}>
      <StatusBar style="dark" />
      <RNText style={tx('800', 30, light.ink, { letterSpacing: -1.2 })}>
        taskdrop<RNText style={{ color: light.accent }}>.</RNText>
      </RNText>
      <RNText style={tx('800', 28, light.ink, { marginTop: 28, letterSpacing: -0.7, lineHeight: 33 })}>Ask for anything. Someone gets it done for you.</RNText>
      <RNText style={tx('500', 15, light.muted, { marginTop: 10, lineHeight: 21 })}>Pick one to see how it works. You can switch any time.</RNText>
      <View style={{ flex: 1 }} />
      <View style={{ gap: 12 }}>
        {card('hire', 'I want to hire', 'Post a task and get offers from workers.')}
        {card('earn', 'I want to earn', 'Find tasks near you or online, and get paid.')}
      </View>
      {onSignIn ? (
        <Pressable onPress={onSignIn} accessibilityRole="button" accessibilityLabel="I already have an account" hitSlop={8} style={{ alignSelf: 'center', marginTop: 16, padding: 8 }}>
          <RNText style={tx('700', 14.5, light.ink, { textDecorationLine: 'underline' })}>I already have an account</RNText>
        </Pressable>
      ) : null}
    </View>
  );
}

/** One video, fitted inside the safe area with bands in its own colours, and real buttons over Continue and Skip. */
function DemoStage({
  demo,
  player,
  load,
  next,
  onDone,
  onSkip,
}: {
  demo: DemoKey;
  player: VideoPlayer;
  load: (k: DemoKey) => void;
  next: DemoKey | null;
  onDone: () => void;
  onSkip: () => void;
}) {
  const safe = useSafeAreaInsets();
  // When the staging ribbon (or a banner) already fills the status-bar gap, the screen starts below it.
  const topUsed = useContext(TopInsetUsedCtx);
  const insets = { top: topUsed ? 0 : safe.top, bottom: safe.bottom };
  const win = useWindowDimensions();
  const reduced = useReducedMotion();
  const v = DEMO_VIDEOS[demo];
  // The real size of this screen (a staging ribbon or a banner above it takes some height), less the system bars.
  const [size, setSize] = useState({ w: win.width, h: win.height });
  const onLayout = (e: LayoutChangeEvent) => setSize({ w: e.nativeEvent.layout.width, h: e.nativeEvent.layout.height });
  const box = { w: size.w, h: Math.max(1, size.h - insets.top - insets.bottom) };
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
    try {
      player.currentTime = 0;
      player.play();
    } catch {
      setFailed(true);
    }
    const subs = [
      player.addListener('timeUpdate', ({ currentTime }) => {
        setT(currentTime);
        if (currentTime >= v.end - 0.05) finish();
      }),
      player.addListener('playToEnd', finish),
      player.addListener('statusChange', ({ status }) => {
        if (status === 'error') setFailed(true);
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
  useEffect(() => {
    failedRef.current = failed;
    if (failed) player.pause();
  }, [failed, player]);

  // With no video, the lines step on by themselves; Continue steps at once.
  const [fi, setFi] = useState(0);
  useEffect(() => {
    if (!failed) return;
    const id = setTimeout(() => (fi + 1 < v.chapters.length ? setFi(fi + 1) : finish()), FALLBACK_STEP_MS);
    return () => clearTimeout(id);
  }, [failed, fi, v.chapters.length, finish]);

  const onFirstFrame = () => {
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
  const tint = DEMO_TINTS[v.chapters[ci].tint];
  const at = (q: { x: number; y: number; w: number; h: number }) => ({
    position: 'absolute' as const,
    left: r.x + q.x * r.s,
    top: r.y + q.y * r.s,
    width: q.w * r.s,
    height: q.h * r.s,
  });

  return (
    <View style={{ flex: 1, backgroundColor: tint.top }} onLayout={onLayout}>
      <StatusBar style="light" />
      {/* The band under the video takes the video's bottom colour. */}
      <View style={{ position: 'absolute', left: 0, right: 0, bottom: 0, height: '50%', backgroundColor: tint.bottom }} />
      <View style={{ position: 'absolute', left: 0, right: 0, top: insets.top, height: box.h }}>
        {/* Under the video, and in its place with no internet: the poster and the lines, laid out like the video. */}
        <PosterStage demo={demo} ci={ci} r={r} tint={tint} progress={failed || !shown ? (fi + 1) / v.chapters.length : t / v.end} />
        {!failed ? (
          <Animated.View pointerEvents="none" style={{ position: 'absolute', left: r.x, top: r.y, width: r.w, height: r.h, opacity: fade }}>
            <VideoView player={player} nativeControls={false} contentFit="contain" style={{ width: '100%', height: '100%' }} onFirstFrameRender={onFirstFrame} />
          </Animated.View>
        ) : null}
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
  tint: { mid: string; button: string };
  progress: number;
}) {
  const s = r.s;
  const c = DEMO_VIDEOS[demo].chapters[ci];
  const d = STAGE_SPOTS.device;
  const tr = STAGE_SPOTS.track;
  const k = STAGE_SPOTS.cont;
  return (
    <View pointerEvents="none" style={{ position: 'absolute', left: r.x, top: r.y, width: r.w, height: r.h, backgroundColor: tint.mid, overflow: 'hidden' }}>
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

/** The start card, drawn by the app so its buttons are real: the same card the videos end on. */
function StartCard({
  ctaKey,
  onCta,
  onAccount,
  onLeave,
  leaveLabel,
}: {
  ctaKey: DemoKey;
  onCta: () => void;
  onAccount?: () => void;
  onLeave: () => void;
  leaveLabel: string;
}) {
  const insets = useSafeAreaInsets();
  const tint = DEMO_TINTS[ctaKey === 'hire' ? 'h' : 'e'];
  const cta = DEMO_VIDEOS[ctaKey].cta;
  return (
    <View style={{ flex: 1, backgroundColor: '#FFFFFF', paddingTop: insets.top, paddingBottom: insets.bottom + 16, paddingHorizontal: 26, justifyContent: 'center' }}>
      <StatusBar style="dark" />
      <RNText style={tx('800', 34, light.ink, { letterSpacing: -1 })}>
        taskdrop<RNText style={{ color: light.accent }}>.</RNText>
      </RNText>
      <RNText style={tx('800', 30, light.ink, { marginTop: 20, marginBottom: 24, lineHeight: 33, letterSpacing: -0.45 })}>Ask for anything. Someone gets it done for you.</RNText>
      <Pressable
        onPress={onCta}
        accessibilityRole="button"
        accessibilityLabel={cta}
        style={({ pressed }) => ({ height: 56, borderRadius: 999, backgroundColor: tint.button, alignItems: 'center', justifyContent: 'center', opacity: pressed ? 0.9 : 1 })}
      >
        <RNText style={tx('800', 17, '#FFFFFF')}>{cta}</RNText>
      </Pressable>
      {onAccount ? (
        <View style={{ alignItems: 'center', marginTop: 18 }}>
          <Pressable onPress={onAccount} accessibilityRole="button" accessibilityLabel="Create my account" hitSlop={8} style={{ padding: 6 }}>
            <RNText style={tx('700', 15, light.ink, { textDecorationLine: 'underline' })}>Create my account</RNText>
          </Pressable>
          <RNText style={tx('500', 13, light.muted, { textAlign: 'center' })}>Takes a minute with WhatsApp or Google.</RNText>
        </View>
      ) : null}
      <Pressable onPress={onLeave} accessibilityRole="button" accessibilityLabel={leaveLabel} hitSlop={8} style={{ alignSelf: 'center', marginTop: 22, padding: 6 }}>
        <RNText style={tx('600', 14, light.muted)}>{leaveLabel}</RNText>
      </Pressable>
    </View>
  );
}
