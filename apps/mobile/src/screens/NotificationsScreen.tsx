import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { View, Text as RNText, FlatList, Pressable, RefreshControl, ScrollView } from 'react-native';
import { Screen } from '../components/ui';
import { Icon, type IconName } from '../components/Icon';
import { ShowMore, useShowMore } from '../components/ShowMore';
import { EmptyState, LoadFailed, Shimmer, TopBar, UnderlineTabs, timeAgo } from '../components/kit';
import { tx } from '../components/primitives';
import { RowEnter } from '../components/RowEnter';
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
import { openNotification } from '../lib/openNotification';
import { useApp } from '../providers/AppStateProvider';
import { GuestScreen } from '../components/GuestBits';
import { mergeById } from '../lib/mergeById';
import { UNREAD_WINDOW, inBell, onSide } from '../lib/unread';
import { Chip } from '../components/ui';
import { KIND_CHIPS, chipOf, foldAlerts, foldBody, foldTitle, foldWhen, type AlertRow, type KindChip } from '../lib/notificationKinds';

const ICON: Record<string, IconName> = {
  task_alert: 'briefcase',
  quote: 'tag',
  picked: 'check',
  offer_declined: 'close',
  offer_not_picked: 'tag',
  offer_open_again: 'tag',
  date_changed: 'clock',
  more_time: 'clock',
  not_started: 'clock',
  funded: 'lock',
  started: 'play',
  submitted: 'flag',
  revision: 'refresh',
  released: 'wallet',
  payee_status: 'wallet',
  payee_waiting: 'clock',
  cancelled: 'close',
  dispute: 'gavel',
  reopened: 'refresh',
  support: 'help',
  question: 'help',
  task_shared: 'briefcase',
  auto_locked: 'bolt',
};


/**
 * What changed on this person's tasks, and what needs them. Rows are written by
 * database triggers (migration 048); the server keeps the small stuff out and
 * one live notice per task (migration 336). Chat messages are under Messages.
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
  const { flash, setOpenTask } = useApp();
  const [tab, setTab] = useState(0);
  // Review fix B12: a kind chip under the tabs, and alike alerts folded into one row that opens.
  const [chip, setChip] = useState<KindChip>('all');
  // Phone feed: eight rows, then Show more (10 at a time) / Show less (task 1.31).
  const feed = useShowMore(8, 10);
  useEffect(() => {
    feed.reset();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab, chip]);
  const [openRows, setOpenRows] = useState<ReadonlySet<string>>(new Set());
  const [all, setAll] = useState<Notification[] | null>(null);
  const [sides, setSides] = useState<Map<string, NotificationSide>>(new Map());
  const [opening, setOpening] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [failed, setFailed] = useState(false);
  const rowsShown = useRef(new Set<string>());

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
    return subscribeToNotifications(
      userId,
      (n) => {
        void notificationSides([n]).then((m) => setSides((cur) => new Map([...cur, ...m])));
        setAll((cur) => mergeById(cur ?? [], [n], (x) => x.created_at, 'newestFirst'));
        // A newer notice marks the older ones of its task read on the server: show that too.
        void load().catch(() => {});
      },
      // The connection came back after a drop: read the list again (what is on screen stays if that fails).
      () => void load().catch(() => {}),
    );
  }, [userId, load]);

  // Only this side's alerts (and the ones that belong to both).
  const rows = all === null ? null : all.filter((n) => inBell(n) && onSide(n.id, sides, mode));
  const setRows = setAll;

  const refresh = async () => {
    setRefreshing(true);
    await loadOrFail();
    setRefreshing(false);
  };

  const unread = (rows ?? []).filter((r) => !r.read_at);
  const byTab = tab === 0 ? unread : (rows ?? []);
  const shown = chip === 'all' ? byTab : byTab.filter((n) => chipOf(n.kind) === chip);
  const folded = foldAlerts(shown);
  const toggleRow = (key: string) =>
    setOpenRows((cur) => {
      const next = new Set(cur);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });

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
    // Quick routes need no spinner; the rest read the task first.
    const quick = !!n.ticket_id;
    if (!quick) setOpening(n.id);
    try {
      await openNotification(n, { userId, go, flash, setMode, setOpenTask });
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

  const gear = (
    <Pressable
      onPress={() => go('notificationSettings')}
      hitSlop={8}
      accessibilityRole="button"
      accessibilityLabel="Notification settings"
      testID="notification-settings"
      // Desktop: framed like the bell and messages buttons beside it (task 1.27).
      style={({ pressed }) => ({
        opacity: pressed ? 0.6 : 1,
        ...(desktop ? { width: 44, height: 44, borderRadius: 12, borderWidth: 1, borderColor: t.colors.line, backgroundColor: t.colors.surface, alignItems: 'center' as const, justifyContent: 'center' as const } : null),
      })}
    >
      <Icon name="settings" size={desktop ? 20 : 18} color={t.colors.ink} />
    </Pressable>
  );
  const markAllButton = (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 14 }}>
      {unread.length > 0 ? (
        <Pressable onPress={() => void markAll()} hitSlop={8} accessibilityRole="button">
          <RNText style={tx('700', 13, t.colors.accentDeep)}>Mark all read</RNText>
        </Pressable>
      ) : null}
      {gear}
    </View>
  );
  const chips = (
    <ScrollView horizontal showsHorizontalScrollIndicator={false} accessibilityLabel="Kinds of alerts" contentContainerStyle={{ gap: 8, paddingRight: 24 }}>
      {KIND_CHIPS.map((c) => (
        <Chip key={c.key} label={c.label} active={chip === c.key} onPress={() => setChip(c.key)} />
      ))}
    </ScrollView>
  );
  const sideNote = mode === 'worker' ? 'Alerts about work you sent an offer for or are doing' : 'Alerts about the tasks you posted';
  const refreshControl = <RefreshControl refreshing={refreshing} onRefresh={refresh} tintColor={t.colors.accent} />;

  const rowLabel = (n: Notification) => [n.read_at ? null : 'Unread', n.title, n.body, timeAgo(n.created_at)].filter(Boolean).join('. ');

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
    ) : shown.length === 0 && chip !== 'all' && byTab.length > 0 ? (
      <EmptyState icon="bell" title="None of this kind" body="Pick Any type to see the rest." />
    ) : shown.length === 0 ? (
      <EmptyState
        icon="bell"
        title={tab === 0 ? 'No unread notifications' : 'No notifications yet'}
        body={tab === 0 ? 'You’re all caught up. New ones will appear here.' : 'Offers, task changes and payments show up here.'}
      />
    ) : null;

  // A folded row: the count, the first task names and the time span; tap to open the alerts inside.
  const groupLabel = (r: AlertRow<Notification>) =>
    [r.items[0].read_at ? null : 'Unread', foldTitle(r.items), foldBody(r.items), foldWhen(r.items, timeAgo), openRows.has(r.key) ? 'Open' : 'Closed']
      .filter(Boolean)
      .join('. ');
  const chevron = (open: boolean) => (
    <View style={{ transform: [{ rotate: open ? '-90deg' : '90deg' }] }}>
      <Icon name="chevronRight" size={16} color={t.colors.muted} />
    </View>
  );

  if (desktop) {
    // Desktop: "Mark all read" is a 40 px outlined rectangle; the tabs are underline tabs; the list is one card of
    // single-line 52 px rows (icon, bold title, grey sentence cut with "...", time column, dot).
    const u = (n: number) => n / scale;
    const desktopMarkAll =
      unread.length > 0 ? (
        <Pressable
          onPress={() => void markAll()}
          accessibilityRole="button"
          style={{
            height: 40,
            paddingHorizontal: 16,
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
      ) : null;
    const desktopRight = (
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 14 }}>
        {desktopMarkAll}
        {gear}
      </View>
    );
    // One 52 px line of the card: a single alert, or (with `group`) the folded row's header.
    const deskLine = (n: Notification, first: boolean, group?: AlertRow<Notification>) => {
      const isOpen = group ? openRows.has(group.key) : false;
      return (
        <Pressable
          key={group ? `g-${group.key}` : n.id}
          onPress={() => (group ? toggleRow(group.key) : void open(n))}
          accessibilityRole="button"
          accessibilityLabel={group ? groupLabel(group) : rowLabel(n)}
          accessibilityState={group ? { expanded: isOpen } : undefined}
          style={({ pressed }) => ({
            flexDirection: 'row',
            alignItems: 'center',
            gap: 12,
            height: u(52),
            paddingHorizontal: 16,
            borderTopWidth: first ? 0 : 1,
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
              {group ? foldTitle(group.items) : n.title}
            </RNText>
            {(group ? foldBody(group.items) : n.body) ? (
              <RNText style={tx('400', 13, t.colors.muted, { flex: 1, minWidth: 0 })} numberOfLines={1}>
                {group ? foldBody(group.items) : n.body}
              </RNText>
            ) : (
              <View style={{ flex: 1 }} />
            )}
          </View>
          <RNText style={tx('400', 12, t.colors.muted, { width: u(110), textAlign: 'right' })} numberOfLines={1}>
            {group ? foldWhen(group.items, timeAgo) : timeAgo(n.created_at)}
          </RNText>
          {group ? (
            <View style={{ width: 16, marginLeft: u(18) - 16 }}>{chevron(isOpen)}</View>
          ) : (
            <View style={{ width: 8, height: 8, marginLeft: u(18) - 12, borderRadius: 999, backgroundColor: n.read_at ? 'transparent' : t.colors.accent }} />
          )}
        </Pressable>
      );
    };
    const deskTabs: { key: number; label: string; count?: number }[] = [
      { key: 0, label: 'Unread', count: unread.length },
      { key: 1, label: 'All' },
    ];
    return (
      <Screen padded={false}>
        <TopBar title="Notifications" subtitle={sideNote} onBack={back} right={desktopRight} />
        {/* Only the rows near the screen are drawn (review C9). The one card is made of its rows: each carries the
            card's sides, the first and last its corners. */}
        <FlatList
          style={{ flex: 1 }}
          contentContainerStyle={{ paddingTop: 8, paddingBottom: 28, paddingHorizontal: CONTENT_INSET }}
          refreshControl={refreshControl}
          data={stateBlock ? [] : folded}
          keyExtractor={(r) => r.key}
          extraData={[opening, openRows]}
          initialNumToRender={16}
          windowSize={11}
          ListHeaderComponent={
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
            <View style={{ marginBottom: 14 }}>{chips}</View>
            {stateBlock}
          </View>
          }
          renderItem={({ item: r, index: i }) => {
            const n = r.items[0];
            const last = i === folded.length - 1;
            return (
              <View style={{ width: '100%', maxWidth: FEED_MAX, alignSelf: 'center' }}>
                <View
                  style={{
                    backgroundColor: t.colors.surface,
                    borderColor: t.colors.line,
                    borderLeftWidth: 1,
                    borderRightWidth: 1,
                    borderTopWidth: i === 0 ? 1 : 0,
                    borderBottomWidth: last ? 1 : 0,
                    borderTopLeftRadius: i === 0 ? t.radius.lg : 0,
                    borderTopRightRadius: i === 0 ? t.radius.lg : 0,
                    borderBottomLeftRadius: last ? t.radius.lg : 0,
                    borderBottomRightRadius: last ? t.radius.lg : 0,
                    overflow: 'hidden',
                  }}
                >
                  <RowEnter id={r.key} index={i} shown={rowsShown}>
                    {r.items.length === 1 ? deskLine(n, i === 0) : deskLine(n, i === 0, r)}
                    {r.items.length > 1 && openRows.has(r.key) ? r.items.map((x) => deskLine(x, false)) : null}
                  </RowEnter>
                </View>
              </View>
            );
          }}
        />
      </Screen>
    );
  }

  return (
    <Screen padded={false}>
      <TopBar title="Notifications" onBack={back} right={markAllButton} />
      <RNText style={tx('500', 12, t.colors.muted, { paddingHorizontal: 20, marginBottom: 6 })}>{sideNote}</RNText>
      <UnderlineTabs tabs={[`Unread (${unread.length})`, 'All']} active={tab} onPick={setTab} />
      <View style={{ paddingHorizontal: 20, marginTop: 12, marginBottom: 2 }}>{chips}</View>
      <FlatList
        style={{ flex: 1 }}
        contentContainerStyle={{ paddingHorizontal: 20, paddingBottom: 24 }}
        refreshControl={refreshControl}
        data={stateBlock ? [] : folded.slice(0, feed.count)}
        ListFooterComponent={
          !stateBlock && folded.length > 8 ? (
            <ShowMore
              shown={Math.min(feed.count, folded.length)}
              total={folded.length}
              step={10}
              onMore={feed.more}
              onLess={feed.count > 8 ? feed.less : undefined}
            />
          ) : undefined
        }
        keyExtractor={(r) => r.key}
        extraData={[opening, openRows]}
        initialNumToRender={10}
        windowSize={11}
        ListHeaderComponent={stateBlock ? <>{stateBlock}</> : undefined}
        renderItem={({ item: r, index: i }) => {
          const card = (n: Notification, onPress: () => void, label: string, inner: ReactNode, top = 10, expanded?: boolean) => (
            <Pressable
              key={n.id}
              onPress={onPress}
              accessibilityRole="button"
              accessibilityLabel={label}
              accessibilityState={expanded === undefined ? undefined : { expanded }}
              style={({ pressed }) => ({
                flexDirection: 'row',
                gap: 12,
                marginTop: top,
                padding: 13,
                borderRadius: 14,
                borderWidth: 1,
                borderColor: n.read_at ? t.colors.line : t.colors.accentBorder,
                backgroundColor: n.read_at ? t.colors.surface : t.colors.accentSoft,
                opacity: pressed || opening === n.id ? 0.6 : 1,
              })}
            >
              {inner}
            </Pressable>
          );
          const n = r.items[0];
          if (r.items.length === 1) {
            return (
              <RowEnter id={r.key} index={i} shown={rowsShown}>
                {card(n, () => void open(n), rowLabel(n), rowInner(n))}
              </RowEnter>
            );
          }
          const isOpen = openRows.has(r.key);
          return (
            <RowEnter id={r.key} index={i} shown={rowsShown}>
              {card(
                n,
                () => toggleRow(r.key),
                groupLabel(r),
                <>
                  <View style={{ width: 34, height: 34, borderRadius: 999, backgroundColor: t.colors.surface2, alignItems: 'center', justifyContent: 'center' }}>
                    <Icon name={ICON[n.kind] ?? 'bell'} size={16} color={t.colors.accentDeep} strokeWidth={2} />
                  </View>
                  <View style={{ flex: 1 }}>
                    <RNText style={tx(n.read_at ? '600' : '800', 13, t.colors.ink)}>{foldTitle(r.items)}</RNText>
                    <RNText style={tx('400', 12, t.colors.muted, { marginTop: 3, lineHeight: 17 })} numberOfLines={2}>
                      {foldBody(r.items)}
                    </RNText>
                    <RNText style={tx('400', 11, t.colors.muted, { marginTop: 5 })}>{foldWhen(r.items, timeAgo)}</RNText>
                  </View>
                  {chevron(isOpen)}
                </>,
                10,
                isOpen,
              )}
              {isOpen ? (
                <View style={{ marginLeft: 14 }}>{r.items.map((x) => card(x, () => void open(x), rowLabel(x), rowInner(x), 6))}</View>
              ) : null}
            </RowEnter>
          );
        }}
      />
    </Screen>
  );
}
