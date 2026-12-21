import { useEffect, useRef, useState } from 'react';
import { Platform, View, Text as RNText, Animated } from 'react-native';
import { useTheme } from '../providers/ThemeProvider';
import { useNav } from '../providers/NavProvider';
import { useAuth } from '../providers/AuthProvider';
import { listMyTasks, myRegulars, myStreaks, myTaskPeople, type Regular, type Streaks, type Task } from '../data/api';
import { useReducedMotion } from '../lib/motion';
import { Icon } from './Icon';
import { Avatar, cardSurface } from './ui';
import { Pressy, tx } from './primitives';
import { timeAgo } from './kit';

/** Hire Home's ask box rotates between these (review fix I18/A17): unique and online tasks, in plain words. */
export const ASK_EXAMPLES = [
  'find a plumber for my kitchen tap',
  'design a logo for my bakery',
  'check this used bike before I buy',
  'get my refund from…',
];
export const ASK_CYCLE_MS = 3500;

/**
 * The example in the ask box: a cross-fade every 3.5 s. It holds still when `paused` (the box was tapped) and
 * under reduced motion, where it shows the first example only.
 */
export function RotatingExample({ prefix, paused, style }: { prefix: string; paused?: boolean; style: object }) {
  const reduced = useReducedMotion();
  const [i, setI] = useState(0);
  const fade = useRef(new Animated.Value(1)).current;
  useEffect(() => {
    if (reduced || paused) return;
    const id = setInterval(() => {
      Animated.timing(fade, { toValue: 0, duration: 250, useNativeDriver: Platform.OS !== 'web' }).start(() => {
        setI((n) => (n + 1) % ASK_EXAMPLES.length);
        Animated.timing(fade, { toValue: 1, duration: 250, useNativeDriver: Platform.OS !== 'web' }).start();
      });
    }, ASK_CYCLE_MS);
    return () => clearInterval(id);
  }, [reduced, paused, fade]);
  return (
    <Animated.Text style={[style, { opacity: fade }]} numberOfLines={2}>
      {prefix}
      {ASK_EXAMPLES[reduced ? 0 : i]}
    </Animated.Text>
  );
}

/** A small green dot and "updating": the values above are the last known ones, fresh ones are on the way (J7). */
export function UpdatingDot({ color }: { color?: string }) {
  const t = useTheme();
  const c = color ?? t.colors.muted;
  return (
    <View testID="updating-dot" accessibilityLabel="Updating" style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
      <View style={{ width: 6, height: 6, borderRadius: 999, backgroundColor: t.colors.online }} />
      <RNText style={tx('600', 11, c)}>updating</RNText>
    </View>
  );
}

/** The poster's regulars, and the last approved task to book again. Both hide when there is nothing to show. */
export function useRegularsHome() {
  const { userId, guest } = useAuth();
  const [regulars, setRegulars] = useState<Regular[]>([]);
  const [last, setLast] = useState<{ task: Task; who: Regular['profile'] } | null>(null);
  useEffect(() => {
    if (!userId || guest) return;
    let alive = true;
    void myRegulars().then((r) => alive && setRegulars(r));
    void listMyTasks(userId, 'request', { part: 'past', limit: 10 })
      .then(async (rows) => {
        const done = rows
          .filter((r) => r.status === 'COMPLETED' || r.status === 'AUTO_COMPLETED')
          .sort((a, b) => String(b.updated_at ?? b.created_at).localeCompare(String(a.updated_at ?? a.created_at)))[0];
        if (!done) return;
        const [p] = await myTaskPeople([done.id]);
        if (alive && p?.worker) setLast({ task: done, who: p.worker });
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [userId, guest]);
  return { regulars, last };
}

export function RegularsCard({ regulars }: { regulars: Regular[] }) {
  const t = useTheme();
  const { go } = useNav();
  if (regulars.length === 0) return null;
  const first = regulars[0]!.profile;
  return (
    <View testID="home-regulars" style={[cardSurface(t, 18), { marginTop: 12, padding: 16 }]}>
      <View style={{ flexDirection: 'row', alignItems: 'center' }}>
        <RNText accessibilityRole="header" style={tx('800', 17, t.colors.ink, { flex: 1 })}>Your regulars</RNText>
        <Pressy onPress={() => go('regulars')} label="See all your regulars">
          <RNText style={tx('700', 13, t.colors.accentDeep)}>See all</RNText>
        </Pressy>
      </View>
      <RNText style={tx('400', 12, t.colors.muted, { marginTop: 2 })}>People you hired and rated well</RNText>
      <View style={{ flexDirection: 'row', gap: 18, marginTop: 12 }}>
        {regulars.slice(0, 3).map((r) => (
          <Pressy key={r.profile.id} onPress={() => go('publicProfile', { userId: r.profile.id, role: 'worker' })} label={`${r.profile.display_name}, open profile`}>
            <View style={{ alignItems: 'center', gap: 4 }}>
              <Avatar name={r.profile.display_name} size={48} />
              <RNText style={tx('700', 13, t.colors.ink)} numberOfLines={1}>{r.profile.display_name.split(' ')[0]}</RNText>
            </View>
          </Pressy>
        ))}
      </View>
      <Pressy
        onPress={() => go('aiPost', { preferWorker: { id: first.id, name: first.display_name } })}
        label="Ask a regular first"
        style={{ marginTop: 14, height: 44, borderRadius: 14, borderWidth: 1.5, borderColor: t.colors.accentBorder, alignItems: 'center', justifyContent: 'center' }}
      >
        <RNText style={tx('800', 14, t.colors.accentDeep)}>Ask a regular first</RNText>
      </Pressy>
    </View>
  );
}

export function BookAgainCard({ last }: { last: { task: Task; who: Regular['profile'] } | null }) {
  const t = useTheme();
  const { go } = useNav();
  if (!last) return null;
  const first = last.who.display_name.split(' ')[0];
  return (
    <View testID="home-book-again" style={[cardSurface(t, 18), { marginTop: 12, padding: 14, flexDirection: 'row', alignItems: 'center', gap: 12 }]}>
      <Avatar name={last.who.display_name} size={44} />
      <View style={{ flex: 1, minWidth: 0 }}>
        <RNText style={tx('800', 15, t.colors.ink)} numberOfLines={1}>Book {first} again?</RNText>
        <RNText style={tx('400', 12, t.colors.muted)} numberOfLines={1}>
          {last.task.title} · approved {timeAgo(last.task.updated_at ?? last.task.created_at)}
        </RNText>
      </View>
      <Pressy
        onPress={() => go('aiPost', { similar: last.task, preferWorker: { id: last.who.id, name: last.who.display_name } })}
        label={`Book ${first} again for ${last.task.title}`}
        style={{ height: 36, paddingHorizontal: 14, borderRadius: 12, backgroundColor: t.colors.btn, justifyContent: 'center' }}
      >
        <RNText style={tx('800', 13, t.colors.onBtn)}>Book again</RNText>
      </Pressy>
    </View>
  );
}

/** Earn Home: one streak line under the shortcut chips, from the existing streak read. Hidden at 0. */
export function StreakLine() {
  const t = useTheme();
  const { userId, guest } = useAuth();
  const [s, setS] = useState<Streaks | null>(null);
  useEffect(() => {
    if (!userId || guest) return;
    let alive = true;
    void myStreaks().then((r) => alive && setS(r)).catch(() => {});
    return () => {
      alive = false;
    };
  }, [userId, guest]);
  if (!s || s.onTimeStreak <= 0) return null;
  const week = s.weekJobs > 0 ? `${s.weekJobs} task${s.weekJobs === 1 ? '' : 's'} this week` : '1 task this week keeps it going';
  return (
    <View
      testID="home-streak"
      style={{ marginTop: 12, flexDirection: 'row', alignItems: 'center', gap: 8, backgroundColor: t.colors.accentSoft, borderWidth: 1, borderColor: t.colors.accentBorder, borderRadius: 16, paddingHorizontal: 14, paddingVertical: 10 }}
    >
      <Icon name="star" size={18} color={t.colors.accentDeep} />
      <RNText style={tx('400', 13, t.colors.accentDeep, { flex: 1 })}>
        <RNText style={tx('800', 13, t.colors.accentDeep)}>{s.onTimeStreak} on time in a row</RNText> · {week}
      </RNText>
    </View>
  );
}
