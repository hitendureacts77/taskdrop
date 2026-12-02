import { useCallback, useEffect, useState } from 'react';
import { View, Text as RNText, ScrollView, Pressable, RefreshControl } from 'react-native';
import { Screen } from '../components/ui';
import { Icon, type IconName } from '../components/Icon';
import { EmptyState, LoadFailed, Shimmer, TopBar, UnderlineTabs, timeAgo } from '../components/kit';
import { FadeIn, tx } from '../components/primitives';
import { useTheme } from '../providers/ThemeProvider';
import { FEED_MAX, useLayout } from '../lib/layout';
import { CONTENT_INSET } from '../navigation/DesktopPage';
import { useNav } from '../providers/NavProvider';
import { useAuth } from '../providers/AuthProvider';
import { useMode } from '../providers/ModeProvider';
import {
  listNotifications,
  markNotificationsRead,
  notificationSides,
  subscribeToNotifications,
  type Notification,
  type NotificationSide,
} from '../data/extras';
import { attachPosters, getTask, listMyAssignments } from '../data/api';
import { openPostedTask, openRow, workerAssignmentRow } from '../lib/taskRows';
import { taskToFeedRow } from '../lib/openTask';
import { useApp } from '../providers/AppStateProvider';
import { GuestScreen } from '../components/GuestBits';
import { mergeById } from '../lib/mergeById';
import { UNREAD_WINDOW, onSide } from '../lib/unread';

/** Money alerts the server writes without a task (migrations 100, 128): a tap opens the money page. */
const WALLET_KINDS = new Set(['payout_paid', 'payout_failed', 'wallet_refund', 'wallet']);

const ICON: Record<string, IconName> = {
  quote: 'tag',
  picked: 'check',
  funded: 'lock',
  started: 'play',
  submitted: 'flag',
  revision: 'refresh',
  released: 'wallet',
  cancelled: 'close',
  dispute: 'gavel',
  reopened: 'refresh',
  message: 'chat',
  support: 'help',
  feedback: 'trending',
  question: 'help',
  referral: 'gift',
  auto_locked: 'bolt',
};


/**
 * Everything that has happened that needs this person. Rows are written by
 * database triggers (migration 048) when a quote arrives, a task changes
 * state, a message comes in or support replies -- so nothing here is made up
 * on the client.
 *
 * Each side sees its own alerts: in Earn, what happened on work you quoted on
 * or are doing; in Post, what happened on your requests. Tapping one opens
 * that post.
 */
export function NotificationsScreen() {
  const t = useTheme();
  // Desktop: one card (the shared list width, FEED_MAX, like the other list pages) with a divider between rows, the
  // tabs as a segmented control above it, and the title, subtitle and "Mark all read" in the page header.
  // Everywhere else the screen is drawn as before.
  const { desktop, scale } = useLayout();
  const { back, go } = useNav();
  const { userId, guest } = useAuth();
  const { mode, setMode } = useMode();
  const { flash, setOpenTask, startedOf } = useApp();
  const [tab, setTab] = useState(0);
  const [all, setAll] = useState<Notification[] | null>(null);
  const [sides, setSides] = useState<Map<string, NotificationSide>>(new Map());
  const [opening, setOpening] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [failed, setFailed] = useState(false);

  const load = useCallback(async () => {
    // The same window the bell counts (lib/unread.ts), so "Unread (N)" here equals the badge (W3-12).
    const list = await listNotifications(UNREAD_WINDOW);
    const fetchedSides = await notificationSides(list);
    setSides((cur) => new Map([...cur, ...fetchedSides]));
    // Merge, not replace: an alert that arrived live while this was loading stays.
    setAll((cur) => mergeById(cur ?? [], list, (n) => n.created_at, 'newestFirst'));
    setFailed(false);
  }, []);

  // On failure keep what is on screen; with nothing yet, show the retry card, not "no notifications".
  const loadOrFail = useCallback(
    () =>
      load().catch(() => {
        setFailed(true);
        setAll((prev) => prev ?? []);
      }),
    [load],
  );

  useEffect(() => {
    if (guest) return;
    void loadOrFail();
  }, [loadOrFail, guest]);

  useEffect(() => {
    if (!userId) return;
    return subscribeToNotifications(userId, (n) => {
      void notificationSides([n]).then((m) => setSides((cur) => new Map([...cur, ...m])));
      setAll((cur) => mergeById(cur ?? [], [n], (x) => x.created_at, 'newestFirst'));
    });
  }, [userId]);

  // Only this side's alerts (and the ones that belong to both).
  const rows = all === null ? null : all.filter((n) => onSide(n.id, sides, mode));
  const setRows = setAll;

  const refresh = async () => {
    setRefreshing(true);
    await loadOrFail();
    setRefreshing(false);
  };

  const unread = (rows ?? []).filter((r) => !r.read_at);
  const shown = tab === 0 ? unread : (rows ?? []);

  const markAll = async () => {
    try {
      // This side only: the other side's unread alerts stay unread.
      const ids = unread.map((r) => r.id);
      await markNotificationsRead(ids);
      const now = new Date().toISOString();
      setRows((cur) => (cur ?? []).map((r) => (ids.includes(r.id) ? { ...r, read_at: r.read_at ?? now } : r)));
    } catch (e) {
      flash(e instanceof Error ? e.message : 'Could not mark them read');
    }
  };

  const open = async (n: Notification) => {
    if (!n.read_at) {
      void markNotificationsRead([n.id]).catch(() => {});
      setRows((cur) => (cur ?? []).map((r) => (r.id === n.id ? { ...r, read_at: new Date().toISOString() } : r)));
    }
    if (n.ticket_id) return go('ticket', { ticketId: n.ticket_id });
    // Money alerts with no task (a payout sent or failed, a refund to the wallet) open the money page; they used to do nothing.
    if (n.kind === 'referral' || (!n.task_id && WALLET_KINDS.has(n.kind))) return go('wallet');
    if (n.kind === 'feedback') return go('ideas');
    if (!n.task_id || !userId) return;
    if (n.kind === 'message') return go('chat', { taskId: n.task_id });
    // The poster's promotion alerts open its results; the mode follows what was promoted (a service is Earn blue).
    if (n.kind === 'promotion_live' || n.kind === 'promotion_paused' || n.kind === 'promotion_ended') {
      const promoted = await getTask(n.task_id).catch(() => null);
      if (promoted) setMode(promoted.kind === 'service' ? 'worker' : 'poster');
      return go('promote', { taskId: n.task_id, results: true });
    }
    setOpening(n.id);
    try {
      const task = await getTask(n.task_id).catch(() => null);
      if (!task) return flash('That task is no longer available');
      // Your own request: its page, with quotes, progress and the worker.
      if (task.poster_id === userId) {
        setMode('poster');
        return openPostedTask(task, go, { offers: n.kind === 'quote' });
      }
      // Work you're doing: straight to where it stands (start, in progress,
      // waiting on approval...). Otherwise the post itself.
      setMode('worker');
      const mine = (await listMyAssignments(userId).catch(() => [])).find((a) => a.task_id === task.id);
      if (mine) return openRow(workerAssignmentRow(mine), { go, flash, setOpenTask, startedOf });
      const [withPoster] = await attachPosters([task]);
      go('taskDetail', { row: taskToFeedRow(withPoster!) });
    } finally {
      setOpening(null);
    }
  };

  if (guest) {
    return (
      <GuestScreen
        title="Notifications"
        reason="chat"
        icon="bell"
        heading="Alerts need an account"
        body="Offers, replies and payments show up here once your account is made."
      />
    );
  }

  const markAllButton =
    unread.length > 0 ? (
      <Pressable onPress={() => void markAll()} hitSlop={8} accessibilityRole="button">
        <RNText style={tx('700', 13, t.colors.accentDeep)}>Mark all read</RNText>
      </Pressable>
    ) : undefined;
  const sideNote = mode === 'worker' ? 'Alerts about work you sent an offer for or are doing' : 'Alerts about the tasks you posted';
  const refreshControl = <RefreshControl refreshing={refreshing} onRefresh={refresh} tintColor={t.colors.accent} />;

  // What every alert shows: its icon, title, text and age, and the dot while it is unread.
  const rowInner = (n: Notification) => (
    <>
      <View style={{ width: 34, height: 34, borderRadius: 999, backgroundColor: t.colors.surface2, alignItems: 'center', justifyContent: 'center' }}>
        <Icon name={ICON[n.kind] ?? 'bell'} size={16} color={t.colors.accentDeep} strokeWidth={2} />
      </View>
      <View style={{ flex: 1 }}>
        <RNText style={tx(n.read_at ? '600' : '800', 13, t.colors.ink)}>{n.title}</RNText>
        {n.body ? (
          <RNText style={tx('400', 12, t.colors.muted, { marginTop: 3, lineHeight: 17 })} numberOfLines={2}>
            {n.body}
          </RNText>
        ) : null}
        <RNText style={tx('400', 11, t.colors.muted, { marginTop: 5 })}>{timeAgo(n.created_at)}</RNText>
      </View>
      {!n.read_at ? <View style={{ width: 8, height: 8, borderRadius: 999, backgroundColor: t.colors.accent, marginTop: 4 }} /> : null}
    </>
  );

  // The three states that are not a list of alerts; the same on every width.
  const stateBlock =
    rows === null ? (
      [0, 1, 2].map((i) => <Shimmer key={i} height={64} style={{ marginTop: 12 }} />)
    ) : shown.length === 0 && failed ? (
      <LoadFailed onRetry={() => void loadOrFail()} />
    ) : shown.length === 0 ? (
      <EmptyState
        icon="bell"
        title={tab === 0 ? 'No unread notifications' : 'No notifications yet'}
        body={tab === 0 ? 'You’re all caught up. New ones will appear here.' : 'Offers, payments and messages show up here.'}
      />
    ) : null;

  if (desktop) {
    // Desktop: "Mark all read" is a 32 px outlined rectangle; the tabs are underline tabs; the list is one card of
    // single-line 52 px rows (icon, bold title, grey sentence cut with "...", time column, dot).
    const u = (n: number) => n / scale;
    const desktopMarkAll =
      unread.length > 0 ? (
        <Pressable
          onPress={() => void markAll()}
          accessibilityRole="button"
          style={{
            height: u(32),
            paddingHorizontal: u(14),
            borderRadius: 10,
            borderWidth: 1,
            borderColor: t.colors.accentBorder,
            backgroundColor: t.colors.surface,
            alignItems: 'center',
            justifyContent: 'center',
          }}
        >
          <RNText style={tx('700', 13, t.colors.accentDeep)}>Mark all read</RNText>
        </Pressable>
      ) : undefined;
    const deskTabs: { key: number; label: string; count?: number }[] = [
      { key: 0, label: 'Unread', count: unread.length },
      { key: 1, label: 'All' },
    ];
    return (
      <Screen padded={false}>
        <TopBar title="Notifications" subtitle={sideNote} onBack={back} right={desktopMarkAll} />
        <ScrollView
          style={{ flex: 1 }}
          contentContainerStyle={{ paddingTop: 8, paddingBottom: 28, paddingHorizontal: CONTENT_INSET }}
          refreshControl={refreshControl}
        >
          <View style={{ width: '100%', maxWidth: FEED_MAX, alignSelf: 'center' }}>
            <View
              accessibilityRole="tablist"
              style={{ flexDirection: 'row', gap: u(28), borderBottomWidth: 1, borderBottomColor: t.colors.line, marginBottom: 16 }}
            >
              {deskTabs.map((d) => {
                const on = tab === d.key;
                return (
                  <Pressable
                    key={d.key}
                    onPress={() => setTab(d.key)}
                    accessibilityRole="tab"
                    accessibilityLabel={d.count ? `${d.label} ${d.count}` : d.label}
                    accessibilityState={{ selected: on }}
                    style={{
                      height: u(44),
                      flexDirection: 'row',
                      alignItems: 'center',
                      gap: 8,
                      borderBottomWidth: 2,
                      borderBottomColor: on ? t.colors.accentDeep : 'transparent',
                      marginBottom: -1,
                    }}
                  >
                    <RNText style={tx(on ? '800' : '600', 14, on ? t.colors.ink : t.colors.muted)}>{d.label}</RNText>
                    {d.count ? (
                      <View style={{ paddingHorizontal: 7, height: 18, borderRadius: 9, backgroundColor: t.colors.surface2, alignItems: 'center', justifyContent: 'center' }}>
                        <RNText style={tx('700', 11, t.colors.muted)}>{d.count}</RNText>
                      </View>
                    ) : null}
                  </Pressable>
                );
              })}
            </View>
            {stateBlock ?? (
              <View
                style={{
                  backgroundColor: t.colors.surface,
                  borderWidth: 1,
                  borderColor: t.colors.line,
                  borderRadius: t.radius.lg,
                  overflow: 'hidden',
                }}
              >
                {shown.map((n, i) => (
                  <FadeIn key={n.id} duration={280} delay={Math.min(i, 8) * 30}>
                    <Pressable
                      onPress={() => void open(n)}
                      accessibilityRole="button"
                      style={({ pressed }) => ({
                        flexDirection: 'row',
                        alignItems: 'center',
                        gap: 12,
                        height: u(52),
                        paddingHorizontal: 16,
                        borderTopWidth: i === 0 ? 0 : 1,
                        borderTopColor: t.colors.line,
                        // A very light tint: the soft accent at about 55% over the card (tokens are 6-digit hex).
                        backgroundColor: n.read_at ? t.colors.surface : `${t.colors.accentSoft}8C`,
                        opacity: pressed || opening === n.id ? 0.6 : 1,
                      })}
                    >
                      <View style={{ width: 34, height: 34, borderRadius: 999, backgroundColor: t.colors.surface2, alignItems: 'center', justifyContent: 'center' }}>
                        <Icon name={ICON[n.kind] ?? 'bell'} size={16} color={t.colors.accentDeep} strokeWidth={2} />
                      </View>
                      <View style={{ flex: 1, minWidth: 0, flexDirection: 'row', alignItems: 'center', gap: 12 }}>
                        <RNText style={tx(n.read_at ? '600' : '800', 14, t.colors.ink, { flexShrink: 0, maxWidth: '45%' })} numberOfLines={1}>
                          {n.title}
                        </RNText>
                        {n.body ? (
                          <RNText style={tx('400', 13, t.colors.muted, { flex: 1, minWidth: 0 })} numberOfLines={1}>
                            {n.body}
                          </RNText>
                        ) : (
                          <View style={{ flex: 1 }} />
                        )}
                      </View>
                      <RNText style={tx('400', 12, t.colors.muted, { width: u(110), textAlign: 'right' })} numberOfLines={1}>
                        {timeAgo(n.created_at)}
                      </RNText>
                      <View style={{ width: 8, height: 8, marginLeft: u(18) - 12, borderRadius: 999, backgroundColor: n.read_at ? 'transparent' : t.colors.accent }} />
                    </Pressable>
                  </FadeIn>
                ))}
              </View>
            )}
          </View>
        </ScrollView>
      </Screen>
    );
  }

  return (
    <Screen padded={false}>
      <TopBar title="Notifications" onBack={back} right={markAllButton} />
      <RNText style={tx('500', 12, t.colors.muted, { paddingHorizontal: 20, marginBottom: 6 })}>{sideNote}</RNText>
      <UnderlineTabs tabs={[`Unread (${unread.length})`, 'All']} active={tab} onPick={setTab} />
      <ScrollView
        style={{ flex: 1 }}
        contentContainerStyle={{ paddingHorizontal: 20, paddingBottom: 24 }}
        refreshControl={refreshControl}
      >
        {stateBlock ??
          shown.map((n, i) => (
            <FadeIn key={n.id} duration={280} delay={Math.min(i, 8) * 30}>
              <Pressable
                onPress={() => void open(n)}
                accessibilityRole="button"
                style={({ pressed }) => ({
                  flexDirection: 'row',
                  gap: 12,
                  marginTop: 10,
                  padding: 13,
                  borderRadius: 14,
                  borderWidth: 1,
                  borderColor: n.read_at ? t.colors.line : t.colors.accentBorder,
                  backgroundColor: n.read_at ? t.colors.surface : t.colors.accentSoft,
                  opacity: pressed || opening === n.id ? 0.6 : 1,
                })}
              >
                {rowInner(n)}
              </Pressable>
            </FadeIn>
          ))}
      </ScrollView>
    </Screen>
  );
}
