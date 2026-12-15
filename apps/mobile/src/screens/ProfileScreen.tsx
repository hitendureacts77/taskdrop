import React, { useEffect, useRef, useState } from 'react';
import { useSignOutMessage } from '../lib/useSignOutMessage';
import { Platform, View, Text as RNText, Pressable, Animated, ScrollView } from 'react-native';
import { Image } from 'expo-image';
import { Avatar, Screen, cardSurface } from '../components/ui';
import { useTheme, useThemeControls } from '../providers/ThemeProvider';
import { useNav, type NavParams, type ScreenName, useFocusTick } from '../providers/NavProvider';
import { useMode } from '../providers/ModeProvider';
import { useSwitchMode } from '../lib/useSwitchMode';
import { useAuth } from '../providers/AuthProvider';
import { visibleForRole, type RoleList } from '../lib/reviewsByRole';
import { getProfile, listReviewsAbout, myRegulars, type Profile, type Regular, type Review } from '../data/api';
import { publicProfileStats, verificationState } from '../data/extras';
import { leftTasksLine } from '../lib/leftTasks';
import { imageSource, signedMediaUrl } from '../lib/media';
import { HitArea, tx } from '../components/primitives';
import { Icon, type IconName } from '../components/Icon';
import { ReviewsCard } from '../components/ReviewsCard';
import { ConfirmDialog } from '../components/kit';
import { AppHeader } from '../components/AppHeader';
import { TabTitle } from '../components/TabTitle';
import { PayeeSheet } from '../components/PayeeSheet';
import { HeroBackground } from '../components/Hero';
import { Ripples } from '../components/Ripples';
import { GuestNote } from '../components/GuestBits';
import { WALK_COPY } from '../lib/walkthrough';
import { linkTo } from '../lib/webLink';
import { pathForEntry } from '../navigation/webAddress';
import { needAccount } from '../lib/guest';
import { useLayout } from '../lib/layout';
import { TwoPane } from '../components/TwoPane';
import { CONTENT_INSET } from '../navigation/DesktopPage';
import { onHero } from '../theme';
import { useActions } from '../providers/AppStateProvider';
import { ShareSheet, useShare } from '../components/ShareSheet';
import { appOrigin } from '../lib/links';
import { NotifyHelperSheet, type NotifyHelper } from '../components/NotifyHelperSheet';
import { LearnedSkills } from '../components/LearnedSkills';
import { MyOffersCard } from '../components/MyOffersCard';

function SlideIn({ delay, children }: { delay: number; children: React.ReactNode }) {
  const v = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    const anim = Animated.timing(v, { toValue: 1, duration: 340, delay, useNativeDriver: Platform.OS !== 'web' });
    anim.start();
    return () => anim.stop();
  }, [v, delay]);
  return (
    <Animated.View
      style={{
        opacity: v,
        transform: [{ translateY: v.interpolate({ inputRange: [0, 1], outputRange: [10, 0] }) }],
      }}
    >
      {children}
    </Animated.View>
  );
}

// The account pages both sides share, grouped as one card. Anything already a
// tab (money, my tasks) or a header icon (messages, notifications) is not
// repeated here. Terms, Privacy and Sign out sit in a line of links below.
type MenuRow = { icon: IconName; label: string; go: ScreenName; params?: NavParams; act?: () => void };

const SHARED_ROWS: MenuRow[] = [
  { icon: 'edit' as IconName, label: 'Edit my profile', go: 'profileEdit' },
  { icon: 'gavel' as IconName, label: 'My complaints', go: 'disputes' },
  { icon: 'trending' as IconName, label: 'Ideas & feedback', go: 'ideas' },
  { icon: 'help' as IconName, label: 'Help & support', go: 'help' },
  { icon: 'settings' as IconName, label: 'Account & settings', go: 'account' },
];

const WORKER_ROWS: MenuRow[] = [
  { icon: 'briefcase' as IconName, label: 'Work for you', go: 'explore', params: { lens: 'you' } },
  { icon: 'trophy' as IconName, label: 'Streaks and badges', go: 'streaks' },
  { icon: 'megaphone' as IconName, label: 'Promotions', go: 'promotions' },
  { icon: 'bookmark' as IconName, label: 'Saved tasks', go: 'saved' },
  ...SHARED_ROWS,
];

const POSTER_ROWS: MenuRow[] = [
  { icon: 'heart' as IconName, label: 'My regulars', go: 'regulars' },
  { icon: 'bookmark' as IconName, label: 'Saved tasks', go: 'saved' },
  { icon: 'megaphone' as IconName, label: 'Promotions', go: 'promotions' },
  ...SHARED_ROWS,
];

/** How much of the profile is filled in, and the one next thing missing (only fields the profile already has). */
function profileProgress(
  p: Profile,
  worker: boolean,
): { done: number; total: number; next: { label: string; hint: string } | null } {
  const steps = [
    { ok: !!p.avatar_url, label: 'Add a photo', hint: 'A face helps people trust you.' },
    { ok: !!p.loc_label, label: 'Add your area', hint: 'Shows tasks and people close to you.' },
    {
      ok: !!(worker ? p.worker_bio : p.bio)?.trim(),
      label: 'Write a line about you',
      hint: worker ? 'Customers read this before they pick you.' : 'Workers read this before they send an offer.',
    },
    ...(worker ? [{ ok: (p.skills ?? []).length > 0, label: 'Add your skills', hint: 'So the right tasks find you.' }] : []),
  ];
  return { done: steps.filter((x) => x.ok).length, total: steps.length, next: steps.find((x) => !x.ok) ?? null };
}

/** '3 Sep' — the short form the design's review rows use. */
function formatReviewDate(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short' });
}

export function ProfileScreen() {
  const t = useTheme();
  // Wide desktop: you on the left, the menu and the rest on the right (components/TwoPane.tsx).
  const { twoPane: split, contentWidth, desktop: desk, scale } = useLayout();
  const u = (n: number) => n / scale;
  const padX = split ? 0 : 20;
  // Desktop web (docs/design/desktop-web/PLAN.md, package 10): every block sits on a card (surface, 1px line, radius 18),
  // 16 apart. Under 1024, and in the apps, desk is false and nothing below changes.
  const deskCard = desk ? ({ ...cardSurface(t, 16), padding: 20 } as const) : null;
  const { pref, setPref } = useThemeControls();
  const { go, reset } = useNav();
  const { mode } = useMode();
  // Earn needs a worker profile first; this opens setup when it is missing.
  const switchMode = useSwitchMode();

  const worker = mode === 'worker';
  // The header band takes the side's colour (the hero gradient): blue for
  // earning, jade for posting.
  const band = t.colors.heroMid;

  const { userId, guest, signOut } = useAuth();
  const focusTick = useFocusTick();
  const [profile, setProfile] = useState<Profile | null>(null);
  const [held, setHeld] = useState<RoleList<Review>>(null);
  // Only the list fetched for the side on screen; null while it loads (a skeleton shows, never the other side's list).
  const reviews = visibleForRole(held, worker ? 'worker' : 'poster');
  // The bucket is private, so the stored path has to be signed before an
  // <Image> can load it. Null just means we fall back to the initial.
  const [avatarUrl, setAvatarUrl] = useState<string | null>(null);
  const [confirmSignOut, setConfirmSignOut] = useState(false);
  const [accounts, setAccounts] = useState(false);
  // W2-16: names every way this person can sign back in.
  const signOutWords = useSignOutMessage(confirmSignOut, profile?.username);
  const [regulars, setRegulars] = useState<Regular[]>([]);
  // Tapping a regular: notify them about a task (task 1.21 C: it replaced "Book again").
  const [notify, setNotify] = useState<NotifyHelper | null>(null);
  const { flash: flashMsg } = useActions();
  const share = useShare(flashMsg);
  // Times you left a task after starting it, as customers see it (migration 340).
  const [leftCount, setLeftCount] = useState<number | null>(null);
  const [verified, setVerified] = useState<{ phone: boolean; email: boolean } | null>(null);

  // A worker sees their earnings here. A customer's spending is deliberately
  // not on the profile, where it would be in front of them every visit: it
  // lives under Account & settings → App, for whoever goes looking.
  const memberRows: MenuRow[] = worker
    ? [{ icon: 'trending' as IconName, label: 'My earnings and tasks', go: 'analytics' as ScreenName }, ...WORKER_ROWS]
    : POSTER_ROWS.filter((r) => r.go !== 'regulars' || regulars.length === 0); // the faces row below opens the same page
  // Rows the account drawer had that no other tab carries: the bank or UPI and How TaskDrop works (decision 2, task 1.19).
  const accountRows: MenuRow[] = [
    { icon: 'card' as IconName, label: 'Bank or UPI', go: 'profile', act: () => setAccounts(true) },
    { icon: 'sparkle' as IconName, label: WALK_COPY.menuLabel, go: 'intro', params: { replay: true } },
  ];
  // A guest keeps Help, the tour and feedback; the rest is about an account they do not have yet.
  const guestRows: MenuRow[] = [
    { icon: 'edit', label: 'Edit my profile', go: 'profileEdit', act: () => needAccount('profile') },
    { icon: 'sparkle', label: WALK_COPY.menuLabel, go: 'intro', params: { replay: true } },
    { icon: 'trending', label: 'Ideas & feedback', go: 'ideas' },
    { icon: 'help', label: 'Help & support', go: 'help' },
  ];
  const rows: MenuRow[] = guest ? guestRows : [...memberRows, ...accountRows];

  // Poster and worker reputations are separate, so re-fetch when the mode flips.
  useEffect(() => {
    if (!userId) {
      setProfile(null);
      setHeld(null);
      return;
    }
    let alive = true;
    void (async () => {
      try {
        const side = worker ? 'worker' : 'poster';
        const [p, r] = await Promise.all([
          getProfile(userId),
          listReviewsAbout(userId, side).catch(() => [] as Review[]),
        ]);
        if (!alive) return;
        setProfile(p);
        setHeld({ role: side, rows: r });
        if (p?.avatar_url) {
          const url = await signedMediaUrl(p.avatar_url, 'card');
          if (alive) setAvatarUrl(url);
        } else {
          setAvatarUrl(null);
        }
      } catch {
        /* leave the header on its placeholders */
      }
    })();
    return () => {
      alive = false;
    };
  }, [userId, worker, focusTick]);

  // The regulars row is the poster's; the check chips say what is verified today.
  useEffect(() => {
    if (!userId || guest) return;
    let alive = true;
    void myRegulars()
      .then((r) => alive && setRegulars(r))
      .catch(() => {});
    void verificationState()
      .then((v) => alive && setVerified(v))
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [userId, guest, focusTick]);

  useEffect(() => setLeftCount(null), [userId]);
  useEffect(() => {
    if (!userId || guest || !worker) return;
    let alive = true;
    void publicProfileStats(userId)
      .then((s) => alive && setLeftCount(s?.leftAfterStart ?? null))
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [userId, guest, worker, focusTick]);
  const leftLine = worker && !guest ? leftTasksLine(leftCount) : null;

  const displayName = guest ? 'Guest' : (profile?.display_name ?? 'Your profile');
  const ratingAvg = worker ? profile?.worker_rating_avg : profile?.poster_rating_avg;
  const ratingCount = worker ? profile?.worker_rating_count : profile?.poster_rating_count;
  const initial = displayName.trim().charAt(0).toUpperCase() || '?';

  // The rating for the side you are on, as others see it. A brand-new account
  // has none yet: say so rather than showing 0.0.
  const hasRating = !!ratingCount && ratingCount > 0;
  const ratingLine = guest
    ? 'Looking around'
    : hasRating
      ? '★ ' + Number(ratingAvg ?? 0).toFixed(1) + ' · ' + ratingCount + (ratingCount === 1 ? ' review' : ' reviews')
      : worker
        ? 'New worker · no reviews yet'
        : 'New customer · no reviews yet';
  const progress = profile && !guest ? profileProgress(profile, worker) : null;
  const themeNote =
    pref === 'system' ? `Following your device · currently ${t.isDark ? 'dark' : 'light'}` : 'Set by you';

  const chips: string[] = [];
  if (!guest) {
    if (verified?.phone) chips.push('Phone checked');
    if (profile?.loc_label) chips.push(profile.loc_label);
  }

  const sectionLabel = (text: string, extra?: object) => (
    <RNText style={tx('700', 11, t.colors.muted, { letterSpacing: 1.2, ...extra })}>{text}</RNText>
  );

  // Band header: you as others see you. A card with four round corners when it sits in a pane or on desktop.
  const hero = (
        <View
          style={{
            paddingHorizontal: 20,
            paddingTop: 20,
            paddingBottom: 22,
            borderBottomLeftRadius: 28,
            borderBottomRightRadius: 28,
            ...(split || desk ? { borderRadius: 16 } : null),
            ...(desk && !split ? { marginHorizontal: 20, marginTop: 12 } : null),
            overflow: 'hidden',
            borderWidth: 1,
            borderColor: 'rgba(255,255,255,0.14)',
          }}
        >
          <HeroBackground radius={0} />
          <View pointerEvents="none" style={{ position: 'absolute', right: -30, top: -40, width: 180, height: 180, alignItems: 'center', justifyContent: 'center' }}>
            <Ripples color="rgba(255,255,255,0.35)" size={180} count={2} duration={4200} />
          </View>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 16 }}>
            <View
              style={{
                width: 64,
                height: 64,
                borderRadius: 999,
                backgroundColor: 'rgba(255,255,255,0.12)',
                borderWidth: 2,
                borderColor: 'rgba(255,255,255,0.18)',
                alignItems: 'center',
                justifyContent: 'center',
                overflow: 'hidden',
              }}
            >
              {avatarUrl ? (
                <Image source={imageSource(avatarUrl)} style={{ width: '100%', height: '100%' }} contentFit="cover" />
              ) : (
                <RNText style={tx('800', 23, '#FFFFFF')}>{initial}</RNText>
              )}
            </View>
            {/* You have the app open, so you're active -- shown the way others see it. */}
            {/* A guest has no presence to show (no heartbeat runs without an account, B175). */}
            {guest ? null : (
              <View style={{ position: 'absolute', left: 50, top: 48, width: 15, height: 15, borderRadius: 999, backgroundColor: onHero.online, borderWidth: 2.5, borderColor: band }} />
            )}
            <View style={{ flex: 1 }}>
              <RNText style={tx('800', 22, '#FFFFFF', { letterSpacing: -0.5 })} numberOfLines={1}>
                {displayName}
              </RNText>
              <RNText style={tx('600', 13, 'rgba(255,255,255,0.88)', { marginTop: 4 })}>
                {ratingLine}
              </RNText>
              {guest ? null : <RNText style={tx('600', 12, onHero.online, { marginTop: 4 })}>● Active now</RNText>}
            </View>
          </View>
          {/* Under the row, not in it: the presence dot is placed against the row's height. */}
          {leftLine ? <RNText style={tx('500', 12, onHero.textSoft, { marginTop: 12 })}>{leftLine}</RNText> : null}
          {chips.length > 0 ? (
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 14 }}>
              {chips.map((c) => (
                <View
                  key={c}
                  style={{ paddingHorizontal: 10, paddingVertical: 5, borderRadius: 999, backgroundColor: 'rgba(255,255,255,0.16)', borderWidth: 1, borderColor: 'rgba(255,255,255,0.12)' }}
                >
                  <RNText style={tx('700', 11.5, '#FFFFFF')}>{c}</RNText>
                </View>
              ))}
            </View>
          ) : null}
          {userId && !guest ? (
            <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: 16, paddingTop: 12, borderTopWidth: 1, borderTopColor: 'rgba(255,255,255,0.18)' }}>
              <Pressable
                {...linkTo(pathForEntry('publicProfile', { userId }), () => go('publicProfile', { userId, role: worker ? 'worker' : 'poster' }))}
                accessibilityRole="link"
                accessibilityLabel="See your profile as others see it"
                hitSlop={{ top: 12, bottom: 12, left: 8, right: 8 }}
              >
                {/* W2-1: a 17 px link, 41 px to tap. */}
                <HitArea x={8} y={12} />
                <RNText style={tx('700', 13, '#FFFFFF')}>See as others ›</RNText>
              </Pressable>
              {/* Both sides share the same public profile link; the words never say "hire me". */}
              {userId ? (
                <Pressable
                  onPress={() => {
                    const path = pathForEntry('publicProfile', { userId });
                    const origin = appOrigin();
                    const name = profile?.display_name?.trim() || 'my';
                    share.start(
                      path && origin
                        ? {
                            title: 'My TaskDrop profile',
                            message: name === 'my' ? 'See my profile on TaskDrop:' : `See ${name}'s profile on TaskDrop:`,
                            url: `${origin}${path}`,
                          }
                        : null,
                    );
                  }}
                  accessibilityRole="button"
                  accessibilityLabel="Share my profile"
                  style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', gap: 6, backgroundColor: onHero.text, borderRadius: 999, paddingVertical: 8, paddingHorizontal: 14, opacity: pressed ? 0.85 : 1 })}
                >
                  <Icon name="share" size={15} color={worker ? onHero.letter : onHero.letterHire} />
                  <RNText style={tx('700', 13, worker ? onHero.letter : onHero.letterHire)}>Share my profile</RNText>
                </Pressable>
              ) : null}
            </View>
          ) : null}
        </View>
  );

  const guestNote = guest ? (
          <View style={{ paddingHorizontal: padX, paddingTop: 4 }}>
            <GuestNote />
          </View>
        ) : null;

  const modeBlockInner = (
        <>
          {sectionLabel('MODE')}
          <View style={{ flexDirection: 'row', gap: 4, marginTop: 8, padding: 4, borderRadius: 999, backgroundColor: t.colors.surface2 }}>
            {(['poster', 'worker'] as const).map((m) => {
              const on = mode === m;
              return (
                <Pressable
                  key={m}
                  onPress={() => void switchMode(m)}
                  accessibilityRole="button"
                  accessibilityLabel={m === 'poster' ? 'Hire, getting things done' : 'Earn, earning money'}
                  accessibilityState={{ selected: on }}
                  style={({ pressed }) => ({
                    flex: 1,
                    height: 40,
                    borderRadius: 999,
                    alignItems: 'center',
                    justifyContent: 'center',
                    backgroundColor: on ? t.colors.btn : 'transparent',
                    opacity: pressed ? 0.85 : 1,
                  })}
                >
                  <RNText style={tx('800', 14, on ? t.colors.onBtn : t.colors.muted)} numberOfLines={1}>
                    {m === 'poster' ? 'Hire' : 'Earn'}
                  </RNText>
                </Pressable>
              );
            })}
          </View>
          <RNText style={tx('400', 12, t.colors.muted, { marginTop: 8, lineHeight: 18 })}>
            {worker ? 'You browse tasks and send offers.' : 'You post tasks and pick a worker.'}
          </RNText>
        </>
  );
  const modeBlock = desk ? <View style={deskCard}>{modeBlockInner}</View> : modeBlockInner;

  // I7: invite a friend with my referral code .
  const inviteCard =
    userId && !guest && profile?.referral_code ? (
      <View style={{ ...cardSurface(t, 18), flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 10, paddingHorizontal: 14, marginTop: desk ? 0 : 16 }}>
        <Icon name="gift" size={18} color={t.colors.accentDeep} />
        <View style={{ flex: 1 }}>
          <RNText style={tx('700', 13, t.colors.ink)}>Invite a friend</RNText>
          <RNText style={tx('400', 12, t.colors.muted, { marginTop: 1 })}>Your code {profile.referral_code}</RNText>
        </View>
        <Pressable
          onPress={() => {
            const origin = appOrigin();
            share.start(
              origin
                ? { title: 'Join me on TaskDrop', message: `I use TaskDrop to get things done and earn. Sign up with my code ${profile.referral_code}.`, url: origin }
                : null,
            );
          }}
          accessibilityRole="button"
          accessibilityLabel="Invite a friend"
          style={({ pressed }) => ({ backgroundColor: t.colors.btn, borderRadius: 999, paddingVertical: 6, paddingHorizontal: 14, opacity: pressed ? 0.85 : 1 })}
        >
          <RNText style={tx('700', 12.5, t.colors.onAccent)}>Invite</RNText>
        </Pressable>
      </View>
    ) : null;

  const progressCard = progress && progress.next ? (
            <View style={{ ...cardSurface(t, 18), padding: desk ? 20 : 16, marginTop: desk ? 0 : 16 }}>
              <View style={{ flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between' }}>
                <RNText style={tx('800', 15, t.colors.ink)}>Finish your profile</RNText>
                <RNText style={tx('700', 12, t.colors.muted)}>
                  {progress.done} of {progress.total}
                </RNText>
              </View>
              <View style={{ height: 6, borderRadius: 999, backgroundColor: t.colors.surface2, marginTop: 10, overflow: 'hidden' }}>
                <View
                  style={{
                    height: '100%',
                    width: `${Math.round((progress.done / progress.total) * 100)}%`,
                    backgroundColor: t.colors.accent,
                    borderRadius: 999,
                  }}
                />
              </View>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, marginTop: 14 }}>
                <View style={{ flex: 1 }}>
                  <RNText style={tx('700', 14, t.colors.ink)}>{progress.next.label}</RNText>
                  <RNText style={tx('400', 12, t.colors.muted, { marginTop: 2, lineHeight: 17 })}>{progress.next.hint}</RNText>
                </View>
                <Pressable
                  onPress={() => go('profileEdit')}
                  accessibilityRole="button"
                  accessibilityLabel={progress.next.label}
                  style={({ pressed }) => ({
                    paddingHorizontal: desk ? u(14) : 18,
                    height: desk ? u(32) : 38,
                    borderRadius: desk ? 10 : 999,
                    backgroundColor: t.colors.btn,
                    alignItems: 'center',
                    justifyContent: 'center',
                    opacity: pressed ? 0.85 : 1,
                  })}
                >
                  <RNText style={tx('800', 13, t.colors.onBtn)}>Add</RNText>
                </Pressable>
              </View>
            </View>
          ) : null;

  // Earn: the skills learned from finished jobs (row K); draws nothing until there is one.
  // Earn, own profile: what came of the offers sent, in three counts (plan 1.40 B). Nowhere else on this screen.
  const offersCard = worker && !guest && userId ? <MyOffersCard userId={userId} desk={desk} /> : null;

  const learnedBlock = worker && !guest ? <LearnedSkills desk={desk} refreshKey={focusTick} /> : null;

  const regularsBlock = !worker && !guest && regulars.length > 0 ? (
            <View style={desk ? deskCard : { marginTop: 24 }}>
              <View style={{ flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between' }}>
                {sectionLabel('MY REGULARS')}
                <Pressable {...linkTo('/my-regulars', () => go('regulars'))} hitSlop={{ top: 12, bottom: 12, left: 8, right: 8 }} accessibilityRole="link">
                  <HitArea x={8} y={12} />
                  <RNText style={tx('700', 12, t.colors.accentDeep)}>See all ›</RNText>
                </Pressable>
              </View>
              <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 14, paddingTop: 12 }}>
                {regulars.map((r) => (
                  <Pressable
                    key={r.profile.id}
                    onPress={() => setNotify({ id: r.profile.id, name: r.profile.display_name })}
                    accessibilityRole="button"
                    accessibilityLabel={`Notify ${r.profile.display_name} about a task`}
                    style={({ pressed }) => ({ width: 64, alignItems: 'center', opacity: pressed ? 0.8 : 1 })}
                  >
                    <Avatar name={r.profile.display_name} size={52} />
                    <RNText style={tx('600', 12, t.colors.ink, { marginTop: 6, textAlign: 'center' })} numberOfLines={1}>
                      {r.profile.display_name.split(' ')[0]}
                    </RNText>
                  </Pressable>
                ))}
              </ScrollView>
            </View>
          ) : null;

  // The Ideas board is listed once here: the Ideas & feedback row (the vote card and its button were removed, board fix).
  // Desktop: the rows run in two columns (first half left, the rest right), 48 px each with a 32 px icon tile.
  const menuRow = (r: (typeof rows)[number], last: boolean) => {
    // A row that opens a page is a real link on the website; one that opens a sheet or asks for an account is a button.
    const link = linkTo(r.act ? null : pathForEntry(r.go, r.params ?? {}), () => (r.act ? r.act() : go(r.go, r.params)));
    return (
      <Pressable
        key={r.label}
        {...link}
        accessibilityRole={link.href ? 'link' : 'button'}
        style={({ pressed }) => ({
          flexDirection: 'row',
          alignItems: 'center',
          gap: desk ? u(14) : 15,
          ...(desk ? { height: u(48) } : { paddingVertical: 14 }),
          borderBottomWidth: last ? 0 : 1,
          borderBottomColor: t.colors.line,
          transform: [{ scale: pressed ? 0.985 : 1 }],
        })}
      >
        <View
          style={{
            width: desk ? u(32) : 36,
            height: desk ? u(32) : 36,
            borderRadius: desk ? 10 : 11,
            alignItems: 'center',
            justifyContent: 'center',
            backgroundColor: t.colors.surface2,
          }}
        >
          <Icon name={r.icon} size={desk ? 16 : 18} color={t.colors.ink} strokeWidth={1.8} />
        </View>
        <RNText style={tx('600', 15.5, t.colors.ink, { flex: 1 })}>{r.label}</RNText>
        <Icon name="chevronRight" size={16} color={t.colors.muted} />
      </Pressable>
    );
  };
  const half = Math.ceil(rows.length / 2);
  const menuCard = (
        <>
          <View style={{ ...cardSurface(t, 18), marginTop: split || desk ? 0 : 24, paddingHorizontal: 14, ...(desk ? { flexDirection: 'row' as const, gap: u(40), paddingVertical: u(6) } : null) }}>
            {desk ? (
              <>
                <View style={{ flex: 1, minWidth: 0 }}>{rows.slice(0, half).map((r, i) => menuRow(r, i === half - 1))}</View>
                <View style={{ flex: 1, minWidth: 0 }}>{rows.slice(half).map((r, i, a) => menuRow(r, i === a.length - 1))}</View>
              </>
            ) : (
              rows.map((r, i) => menuRow(r, i === rows.length - 1))
            )}
          </View>
        </>
  );

  // Theme, reviews and the line of links: below the menu, in both layouts. On a desktop the theme and the reviews are
  // cards of their own.
  const themeBlock = (
        <>
          <View
            style={{
              flexDirection: 'row',
              alignItems: 'baseline',
              justifyContent: 'space-between',
              marginTop: desk ? 0 : 24,
            }}
          >
            {sectionLabel('THEME')}
            <RNText style={tx('400', 12, t.colors.muted)}>{themeNote}</RNText>
          </View>
          <View style={{ flexDirection: 'row', gap: 8, marginTop: 11 }}>
            {(['system', 'light', 'dark'] as const).map((p) => {
              const on = pref === p;
              return (
                <Pressable
                  accessibilityRole="button"
                  key={p}
                  onPress={() => setPref(p)}
                  style={({ pressed }) => ({
                    flex: 1,
                    borderRadius: 999,
                    paddingVertical: 10,
                    backgroundColor: on ? t.colors.accentSoft : t.colors.surface,
                    borderWidth: 1.5,
                    borderColor: on ? t.colors.accent : t.colors.line,
                    transform: [{ scale: pressed ? 0.96 : 1 }],
                  })}
                >
                  <RNText
                    style={tx(on ? '700' : '600', 13, on ? t.colors.accentDeep : t.colors.text, { textAlign: 'center' })}
                  >
                    {p === 'system' ? 'System' : p === 'light' ? 'Light' : 'Dark'}
                  </RNText>
                </Pressable>
              );
            })}
          </View>
        </>
  );

  const reviewsBlock = (
    <ReviewsCard
      title={worker ? 'Worker reviews' : 'Customer reviews'}
      style={{ marginTop: desk ? 0 : 24 }}
      rows={(reviews ?? []).map((r, i) => (
        <SlideIn key={r.id} delay={i * 80}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 9 }}>
            <RNText style={tx('700', 13, t.colors.ink)}>{r.author?.display_name ?? 'Someone'}</RNText>
            <RNText style={tx('400', 12, t.colors.accentDeep)}>★ {r.rating.toFixed(1)}</RNText>
            <RNText style={tx('400', 11, t.colors.muted, { marginLeft: 'auto' })}>{formatReviewDate(r.created_at)}</RNText>
          </View>
          {r.comment ? (
            <RNText style={tx('400', 13, t.colors.muted, { marginTop: 6, lineHeight: 19.5 })}>{r.comment}</RNText>
          ) : null}
        </SlideIn>
      ))}
    >
      {reviews === null && (
        <View accessibilityLabel="Loading reviews" style={{ paddingHorizontal: 16, paddingBottom: 14, gap: 10 }}>
          {[0, 1].map((k) => (
            <View key={k} style={{ height: 52, borderRadius: 10, backgroundColor: t.colors.line, opacity: 0.5 }} />
          ))}
        </View>
      )}
      {reviews !== null && reviews.length === 0 && (
        <RNText style={tx('400', 13, t.colors.muted, { paddingHorizontal: 16, paddingBottom: 14, lineHeight: 19.5 })}>
          {worker
            ? 'No reviews as a worker yet. Finish a task and the customer’s review shows up here.'
            : 'No reviews as a customer yet. Post a task and the worker’s review shows up here.'}
        </RNText>
      )}
    </ReviewsCard>
  );

  const themeCard = desk ? <View style={deskCard}>{themeBlock}</View> : themeBlock;
  const reviewsCard = guest ? null : reviewsBlock;

  // Terms, Privacy and Sign out: one small line of links.
  const links = (
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center', gap: 18, marginTop: desk ? 0 : 24, paddingVertical: 8 }}>
            <Pressable {...linkTo('/terms', () => go('terms'))} hitSlop={8} accessibilityRole="link">
              <RNText style={tx('600', 12.5, t.colors.muted)}>Terms</RNText>
            </Pressable>
            <Pressable {...linkTo('/privacy', () => go('privacy'))} hitSlop={8} accessibilityRole="link">
              <RNText style={tx('600', 12.5, t.colors.muted)}>Privacy</RNText>
            </Pressable>
            {guest ? null : (
              <Pressable onPress={() => setConfirmSignOut(true)} hitSlop={8} accessibilityRole="button">
                <RNText style={tx('700', 12.5, t.colors.signalDeep)}>Sign out</RNText>
              </Pressable>
            )}
          </View>
  );

  const rest = (
        <>
          {themeCard}
          {reviewsCard}
          {links}
        </>
  );

  // Desktop: blocks 16 apart (the cards carry no margins of their own there).
  const stack = desk ? ({ gap: 16 } as const) : null;

  return (
    <Screen padded={false}>
      <AppHeader />
      {/* The card below has the rating, the city and "See as others": the title adds only your username. */}
      {desk ? null : <TabTitle title="Profile" live={!guest && profile?.username ? `@${profile.username}` : null} />}
      <TwoPane
        inset={CONTENT_INSET}
        width={Math.round(Math.min(480, Math.max(380, contentWidth('feed') * 0.34)))}
        left={
          <>
            {hero}
            {guestNote}
            <View style={{ paddingTop: desk ? 16 : 20, ...stack }}>
              {modeBlock}
              {progressCard}
              {offersCard}
              {inviteCard}
              {learnedBlock}
              {regularsBlock}
              {/* Side by side, theme and reviews sit under you so the two columns end close together. */}
              {themeCard}
              {reviewsCard}
            </View>
          </>
        }
        right={
          <View style={{ maxWidth: desk ? undefined : 720, ...stack }}>
            {menuCard}
            {links}
          </View>
        }
        single={
          <ScrollView style={{ flex: 1 }} showsVerticalScrollIndicator={false}>
            {hero}
            {guestNote}
            <View style={{ paddingHorizontal: 20, paddingTop: 20, paddingBottom: 16, ...stack }}>
              {modeBlock}
              {progressCard}
              {offersCard}
              {inviteCard}
              {learnedBlock}
              {regularsBlock}
              {menuCard}
              {rest}
            </View>
          </ScrollView>
        }
      />
      <PayeeSheet visible={accounts} onClose={() => setAccounts(false)} />
      <ConfirmDialog
        visible={confirmSignOut}
        danger
        icon="logout"
        title="Sign out of TaskDrop?"
        message={signOutWords}
        confirmLabel="Sign out"
        cancelLabel="Stay signed in"
        onCancel={() => setConfirmSignOut(false)}
        onConfirm={() => {
          setConfirmSignOut(false);
          // Actually end the session, not just go back to the splash screen.
          void signOut()
            .catch(() => {})
            .finally(() => reset('splash'));
        }}
      />
      <ShareSheet visible={share.open} item={share.item} onClose={share.close} flash={flashMsg} />
      <NotifyHelperSheet helper={notify} onClose={() => setNotify(null)} flash={flashMsg} />
    </Screen>
  );
}
