import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AppState, BackHandler, Platform, Pressable, StyleSheet, Text as RNText, View } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { Icon } from './Icon';
import { PrimaryButton } from './kit';
import { formatINR } from './ui';
import { tx } from './primitives';
import { useAuth } from '../providers/AuthProvider';
import { useNav } from '../providers/NavProvider';
import { useMode } from '../providers/ModeProvider';
import { useActions } from '../providers/AppStateProvider';
import { PersonTheme, useTheme } from '../providers/ThemeProvider';
import { attachPosters, listMyAssignments } from '../data/api';
import { subscribeToNotifications } from '../data/extras';
import { afterDraw } from '../lib/afterDraw';
import { useReducedMotion } from '../lib/motion';
import { firstName } from '../lib/myTasksBoard';
import { openRow, workerAssignmentRow, type ViewRow } from '../lib/taskRows';
import { workTabParams } from '../lib/workTabs';
import { WIN_KINDS, WON_LIVE_MS, parseSeen, serializeSeen, wonKey, wonMayShowOn, wonPending, wonStepOf, wonStoreKey, wonView, type WonHire } from '../lib/offerWon';

/**
 * "You won the offer!" (plan 1.40 B): a full-screen moment when a customer and the worker agree. Shown once per hire
 * on this device (remembered per account), only for hires from the last 3 days, when the notice arrives live and,
 * if it was missed, once after sign-in or app start, and when the app returns to the front after 10 minutes or more.
 * It reads the hires only then: never on a screen change (the owner watches API calls). Renders nothing otherwise.
 *
 * Like WalkthroughHost it sits inside AgeGate. It waits (and does not cover anything) while signing in, setting up,
 * watching the walkthrough or paying; the confetti is the app's own `celebrate`.
 */
const RESUME_READ_MS = 10 * 60 * 1000;

export function OfferWonHost() {
  const { userId, guest } = useAuth();
  const { screen, go } = useNav();
  const { setMode } = useMode();
  const { celebrate, flash, setOpenTask } = useActions();
  const reduced = useReducedMotion();
  const [pending, setPending] = useState<WonHire[]>([]);
  const rowsRef = useRef(new Map<string, ViewRow>());
  const seenRef = useRef<Set<string>>(new Set());
  const lastRead = useRef(0);
  const shownKey = useRef<string | null>(null);

  const check = useCallback(
    async () => {
      if (!userId || guest) return setPending([]);
      lastRead.current = Date.now();
      try {
        const [stored, hires] = await Promise.all([AsyncStorage.getItem(wonStoreKey(userId)), listMyAssignments(userId, { part: 'active' })]);
        seenRef.current = parseSeen(stored);
        const rows = new Map<string, ViewRow>();
        const mine = hires.flatMap((a) => {
          if (a.status !== 'assigned' || !a.tasks) return [];
          const row = workerAssignmentRow(a);
          const step = wonStepOf(row);
          if (!step) return [];
          rows.set(a.task_id, row);
          return [{ a, step }];
        });
        if (mine.length === 0) return setPending([]);
        // The customer's first name, as the notice says it. A failed read just says "The customer".
        const withPoster = await attachPosters(mine.map((m) => m.a.tasks!)).catch(() => []);
        const nameOf = new Map(withPoster.map((x) => [x.id, firstName(x.poster?.display_name)]));
        rowsRef.current = rows;
        const all: WonHire[] = mine.map(({ a, step }) => ({
          taskId: a.task_id,
          hiredAt: a.created_at,
          customer: nameOf.get(a.task_id) ?? null,
          title: a.tasks!.title,
          priceMinor: rows.get(a.task_id)!.priceMinor,
          step,
          hunt: Boolean(a.tasks!.hunt_until),
        }));
        setPending(wonPending(all, seenRef.current, Date.now()));
      } catch {
        // Not now: the next open or focus tries again.
      }
    },
    [userId, guest],
  );

  // Once after sign-in / app start, when the first screen is drawn (not beside the reads that draw it).
  useEffect(() => afterDraw(() => void check()), [check]);
  // Back to the front: only when the last read is old (the live notice covers what happened meanwhile).
  useEffect(() => {
    const sub = AppState.addEventListener('change', (s) => {
      if (s === 'active' && Date.now() - lastRead.current >= RESUME_READ_MS) void check();
    });
    return () => sub.remove();
  }, [check]);
  // Live: a notice that can carry the win arrives; the hire is read a moment later, once the server has settled.
  useEffect(() => {
    if (!userId || guest) return;
    let t: ReturnType<typeof setTimeout> | null = null;
    const off = subscribeToNotifications(
      userId,
      (n) => {
        if (!n.kind || !WIN_KINDS.has(n.kind)) return;
        if (t) clearTimeout(t);
        t = setTimeout(() => void check(), 800);
      },
      () => void check(),
    );
    return () => {
      off();
      if (t) clearTimeout(t);
    };
  }, [userId, guest, check]);

  const view = useMemo(() => {
    const next = wonView(pending);
    return next && wonMayShowOn(screen, Date.now() - Date.parse(next.hire.hiredAt) < WON_LIVE_MS) ? next : null;
  }, [pending, screen]);

  // The app's confetti, once per win shown (not with reduced motion: the card alone says it).
  useEffect(() => {
    const key = view ? wonKey(view.hire) : null;
    if (key && key !== shownKey.current && !reduced) celebrate();
    shownKey.current = key;
  }, [view, reduced, celebrate]);

  // Every hire shown is used up, whichever button is tapped (or Back): it never pops again.
  const finish = useCallback(() => {
    if (!userId) return;
    const next = new Set(seenRef.current);
    for (const h of pending) next.add(wonKey(h));
    seenRef.current = next;
    void AsyncStorage.setItem(wonStoreKey(userId), serializeSeen(next)).catch(() => {});
    setPending([]);
  }, [userId, pending]);

  useEffect(() => {
    if (!view || Platform.OS === 'web') return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      finish();
      return true;
    });
    return () => sub.remove();
  }, [view, finish]);

  if (!view) return null;
  const { hire } = view;
  const openTask = () => {
    const row = rowsRef.current.get(hire.taskId);
    finish();
    setMode('worker');
    if (row) openRow(row, { go, flash, setOpenTask });
    else go('myTasks', workTabParams('active'));
  };
  const openMore = () => {
    finish();
    setMode('worker');
    go('myTasks', workTabParams('results', 'received'));
  };

  return (
    <PersonTheme role="worker">
      <WonCard
        headline={view.headline}
        who={view.who}
        title={hire.title}
        price={formatINR(hire.priceMinor)}
        step={view.step}
        button={view.button}
        moreLine={view.moreLine}
        reduced={reduced}
        onOpen={openTask}
        onLater={finish}
        onMore={openMore}
      />
    </PersonTheme>
  );
}

function WonCard(p: {
  headline: string;
  who: string;
  title: string;
  price: string;
  step: string;
  button: string;
  moreLine: string | null;
  reduced: boolean;
  onOpen: () => void;
  onLater: () => void;
  onMore: () => void;
}) {
  const t = useTheme();
  return (
    <View
      style={[StyleSheet.absoluteFill, { alignItems: 'center', justifyContent: 'center', padding: 24, backgroundColor: t.isDark ? 'rgba(0,0,0,0.78)' : 'rgba(10,20,50,0.62)' }]}
      accessibilityViewIsModal
      accessibilityLabel={p.headline}
      {...(Platform.OS === 'web' ? ({ role: 'dialog', 'aria-modal': true, 'aria-label': p.headline } as object) : {})}
    >
      <View
        style={{
          width: '100%',
          maxWidth: 420,
          alignItems: 'center',
          backgroundColor: t.colors.surface,
          borderRadius: 28,
          borderWidth: 1,
          borderColor: t.colors.accentBorder,
          paddingHorizontal: 24,
          paddingTop: 32,
          paddingBottom: 22,
        }}
      >
        <View style={{ width: 76, height: 76, borderRadius: 38, backgroundColor: t.colors.accent, alignItems: 'center', justifyContent: 'center' }}>
          <Icon name="check" size={38} color={t.colors.onAccent} />
        </View>
        <RNText accessibilityRole="header" style={tx('800', 26, t.colors.ink, { marginTop: 18, textAlign: 'center' })}>
          {`\u{1F389} ${p.headline}`}
        </RNText>
        <RNText style={tx('600', 15, t.colors.muted, { marginTop: 8, textAlign: 'center' })}>{p.who}</RNText>
        <View style={{ alignSelf: 'stretch', marginTop: 18, borderRadius: 16, backgroundColor: t.colors.accentSoft, padding: 14 }}>
          <RNText numberOfLines={2} style={tx('800', 16, t.colors.ink, { textAlign: 'center' })}>{p.title}</RNText>
          <RNText style={tx('800', 22, t.colors.accentDeep, { marginTop: 4, textAlign: 'center', fontVariant: ['tabular-nums'] })}>{p.price}</RNText>
        </View>
        <RNText style={tx('700', 14, t.colors.ink, { marginTop: 16, textAlign: 'center' })}>{p.step}</RNText>
        <View style={{ alignSelf: 'stretch', marginTop: 20, gap: 8 }}>
          <PrimaryButton label={p.button} onPress={p.onOpen} />
          <PrimaryButton label="Later" tone="quiet" onPress={p.onLater} />
        </View>
        {p.moreLine ? (
          <Pressable onPress={p.onMore} accessibilityRole="link" accessibilityLabel={`${p.moreLine}. See offers received`} style={{ marginTop: 12, paddingVertical: 6 }}>
            <RNText style={tx('700', 13.5, t.colors.accentDeep)}>{`${p.moreLine} · See all`}</RNText>
          </Pressable>
        ) : null}
      </View>
    </View>
  );
}
