import { useEffect, useState } from 'react';
import { View, Text as RNText, Pressable, ScrollView } from 'react-native';
import { Avatar, Screen, cardSurface } from '../components/ui';
import { ConfirmDialog, EmptyState, LoadFailed, Shimmer, TopBar, timeAgo } from '../components/kit';
import { Icon } from '../components/Icon';
import { FadeIn, tx } from '../components/primitives';
import { ShowMore, useShowMore } from '../components/ShowMore';
import { useTheme } from '../providers/ThemeProvider';
import { useNav } from '../providers/NavProvider';
import { loadMyRegulars, removeRegular, type Regular } from '../data/api';
import { useLayout } from '../lib/layout';
import { messageOf } from '../lib/errors';
import { RowCard } from '../components/RowCard';
import { CONTENT_INSET } from '../navigation/DesktopPage';
import { useActions } from '../providers/AppStateProvider';
import { NotifyHelperSheet, type NotifyHelper } from '../components/NotifyHelperSheet';

/**
 * The people this poster hired for finished jobs (Regulars, migration 134):
 * notify one about a task (owner, 27 Nov 2026: it replaced "Book again"), or all of them in one tap
 * ("Notify all about a task", owner 1 Dec 2026, row N, migration 294). They get one notification with the
 * link; the task stays open to everyone and nothing is reserved for them. The heart removes someone from the
 * list (after a confirm) until you finish another job with them.
 */
export function RegularsScreen() {
  const t = useTheme();
  const { back, go } = useNav();
  const { desktop } = useLayout();
  const { flash } = useActions();
  const [list, setList] = useState<Regular[] | null>(null);
  const regList = useShowMore(5, 5);
  const [notify, setNotify] = useState<NotifyHelper | null>(null);
  const [notifyAll, setNotifyAll] = useState(false);
  const [removing, setRemoving] = useState<Regular | null>(null);
  const [busy, setBusy] = useState(false);
  const count = list?.length ?? 0;
  const closeSheet = () => {
    setNotify(null);
    setNotifyAll(false);
  };
  const sheet = (
    <>
      <NotifyHelperSheet helper={notify} all={notifyAll ? { count } : null} onClose={closeSheet} flash={flash} />
      <ConfirmDialog
        visible={removing !== null}
        icon="heart"
        danger
        busy={busy}
        title={`Remove ${removing?.profile.display_name ?? ''} from regulars?`}
        message="They leave this list and won't get your one-tap task alerts. If you hire them again for a finished task, they come back."
        confirmLabel="Remove"
        onCancel={() => !busy && setRemoving(null)}
        onConfirm={() => void confirmRemove()}
      />
    </>
  );

  // A failed read is "Couldn't load", never "No regulars yet" (poster bug hunt): the quiet read answered [] on any error.
  const [failed, setFailed] = useState(false);
  const [reloadTick, setReloadTick] = useState(0);
  useEffect(() => {
    let alive = true;
    loadMyRegulars()
      .then((r) => {
        if (!alive) return;
        setList(r);
        setFailed(false);
      })
      .catch(() => alive && setFailed(true));
    return () => {
      alive = false;
    };
  }, [reloadTick]);

  const confirmRemove = async () => {
    if (!removing || busy) return;
    const who = removing;
    setBusy(true);
    try {
      await removeRegular(who.profile.id);
      setList((l) => (l ? l.filter((r) => r.profile.id !== who.profile.id) : l));
      flash(`${who.profile.display_name.split(' ')[0]} was removed from your regulars`);
      setRemoving(null);
    } catch (e) {
      flash(messageOf(e, 'Could not remove them. Try again'));
    } finally {
      setBusy(false);
    }
  };

  // The heart: filled = a regular; tap to remove (asks first).
  const heart = (r: Regular) => (
    <Pressable
      onPress={() => setRemoving(r)}
      accessibilityRole="button"
      accessibilityLabel={`Remove ${r.profile.display_name} from regulars`}
      hitSlop={8}
      style={({ pressed }) => ({
        width: 40,
        height: 40,
        borderRadius: 999,
        alignItems: 'center',
        justifyContent: 'center',
        backgroundColor: pressed ? t.colors.accentSoft : 'transparent',
      })}
    >
      <Icon name="heartFilled" size={20} color={t.colors.signal} />
    </Pressable>
  );

  // "Notify all about a task": pick the task once, every regular gets it.
  const notifyAllButton = (
    <Pressable
      onPress={() => setNotifyAll(true)}
      accessibilityRole="button"
      accessibilityLabel={`Notify all ${count} ${count === 1 ? 'regular' : 'regulars'} about a task`}
      style={({ pressed }) => ({
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'center',
        gap: 8,
        height: 46,
        paddingHorizontal: 22,
        borderRadius: 999,
        backgroundColor: t.colors.accentDeep,
        alignSelf: desktop ? 'flex-start' : 'stretch',
        transform: [{ scale: pressed ? 0.98 : 1 }],
      })}
    >
      <Icon name="users" size={16} color={t.colors.onAccent} />
      <RNText style={tx('800', 14, t.colors.onAccent)}>Notify all about a task ({count})</RNText>
    </Pressable>
  );
  const notifyAllBlock = (
    <View style={{ marginTop: 8, marginBottom: 4, gap: 6 }}>
      {notifyAllButton}
      <RNText style={tx('400', 12, t.colors.muted, desktop ? undefined : { textAlign: 'center' })}>
        Pick one of your open tasks. Each regular gets one notification with the link.
      </RNText>
    </View>
  );

  // Desktop: the regulars are rows on one centred card, "Notify about a task" at the right end of each row.
  if (desktop && list !== null && list.length > 0) {
    return (
      <Screen padded={false}>
        <TopBar title="My regulars" subtitle="People you liked working with, one tap away" onBack={back} />
        <ScrollView contentContainerStyle={{ paddingTop: 8, paddingBottom: 28, paddingHorizontal: CONTENT_INSET }}>
          <View style={{ marginBottom: 12 }}>{notifyAllBlock}</View>
          <RowCard>
            {list.map((r) => (
              <View key={r.profile.id} style={{ padding: 16 }}>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 16 }}>
                  <Pressable
                    onPress={() => go('publicProfile', { userId: r.profile.id, role: 'worker' })}
                    accessibilityRole="button"
                    accessibilityLabel={`${r.profile.display_name}, open profile`}
                    style={{ flex: 1, minWidth: 0, flexDirection: 'row', alignItems: 'center', gap: 12 }}
                  >
                    <Avatar name={r.profile.display_name} size={48} />
                    <View style={{ flex: 1 }}>
                      <RNText style={tx('800', 15, t.colors.ink)}>{r.profile.display_name}</RNText>
                      <RNText style={tx('400', 12, t.colors.muted, { marginTop: 2 })} numberOfLines={1}>
                        {r.jobs} task{r.jobs === 1 ? '' : 's'} with you
                        {r.categories.length ? ` · ${r.categories.slice(0, 2).join(', ')}` : ''}
                        {r.lastAt ? ` · ${timeAgo(r.lastAt)}` : ''}
                      </RNText>
                    </View>
                  </Pressable>
                  {heart(r)}
                  <Pressable
                    onPress={() => setNotify({ id: r.profile.id, name: r.profile.display_name })}
                    accessibilityRole="button"
                    accessibilityLabel={`Notify ${r.profile.display_name} about a task`}
                    style={({ pressed }) => ({
                      minWidth: 160,
                      paddingHorizontal: 24,
                      height: 42,
                      borderRadius: 999,
                      backgroundColor: t.colors.accentSoft,
                      alignItems: 'center',
                      justifyContent: 'center',
                      opacity: pressed ? 0.8 : 1,
                    })}
                  >
                    <RNText style={tx('800', 13, t.colors.accentDeep)}>Notify about a task</RNText>
                  </Pressable>
                </View>
                <RNText style={tx('400', 11, t.colors.muted, { marginTop: 8, marginLeft: 60 })}>
                  They get a notification with the link. Your task stays open to everyone.
                </RNText>
              </View>
            ))}
          </RowCard>
        </ScrollView>
        {sheet}
      </Screen>
    );
  }

  return (
    <Screen padded={false}>
      <TopBar title="My regulars" subtitle="People you liked working with, one tap away" onBack={back} />
      <ScrollView
        contentContainerStyle={
          desktop
            ? { paddingHorizontal: CONTENT_INSET, paddingBottom: 28 }
            : { paddingHorizontal: 20, paddingBottom: 28, width: '100%', maxWidth: 680, alignSelf: 'center' }
        }
      >
        {list === null && failed ? (
          <LoadFailed
            title="Couldn’t load your regulars"
            onRetry={() => {
              setFailed(false);
              setReloadTick((n) => n + 1);
            }}
          />
        ) : list === null ? (
          <Shimmer height={120} />
        ) : list.length === 0 ? (
          <EmptyState
            icon="heart"
            title="No regulars yet"
            body="Everyone you hire for a finished task shows up here, so you can tell them about your next task."
            actionLabel="Post a task"
            onAction={() => go('aiPost')}
          />
        ) : (
          <>
            {notifyAllBlock}
            {list.slice(0, regList.count).map((r, i) => (
              <FadeIn key={r.profile.id} translateY={10} delay={Math.min(i, t.motion.staggerMax) * t.motion.stagger}>
                <View style={{ ...cardSurface(t, 18), padding: 15, marginTop: 12 }}>
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                    <Pressable
                      onPress={() => go('publicProfile', { userId: r.profile.id, role: 'worker' })}
                      accessibilityRole="button"
                      accessibilityLabel={`${r.profile.display_name}, open profile`}
                      style={{ flex: 1, minWidth: 0, flexDirection: 'row', alignItems: 'center', gap: 12 }}
                    >
                      <Avatar name={r.profile.display_name} size={48} />
                      <View style={{ flex: 1 }}>
                        <RNText style={tx('800', 15, t.colors.ink)}>{r.profile.display_name}</RNText>
                        <RNText style={tx('400', 12, t.colors.muted, { marginTop: 2 })} numberOfLines={1}>
                          {r.jobs} task{r.jobs === 1 ? '' : 's'} with you
                          {r.categories.length ? ` · ${r.categories.slice(0, 2).join(', ')}` : ''}
                          {r.lastAt ? ` · ${timeAgo(r.lastAt)}` : ''}
                        </RNText>
                      </View>
                    </Pressable>
                    {heart(r)}
                  </View>
                  <Pressable
                    onPress={() => setNotify({ id: r.profile.id, name: r.profile.display_name })}
                    accessibilityRole="button"
                    accessibilityLabel={`Notify ${r.profile.display_name} about a task`}
                    style={({ pressed }) => ({
                      marginTop: 12,
                      height: 42,
                      borderRadius: 999,
                      backgroundColor: t.colors.accentSoft,
                      alignItems: 'center',
                      justifyContent: 'center',
                      opacity: pressed ? 0.8 : 1,
                    })}
                  >
                    <RNText style={tx('800', 13, t.colors.accentDeep)}>Notify about a task</RNText>
                  </Pressable>
                  <RNText style={tx('400', 11, t.colors.muted, { marginTop: 8, textAlign: 'center' })}>
                    They get a notification with the link. Your task stays open to everyone.
                  </RNText>
                </View>
              </FadeIn>
            ))}
            {list.length > 5 ? (
              <ShowMore
                shown={Math.min(regList.count, list.length)}
                total={list.length}
                step={5}
                onMore={regList.more}
                onLess={regList.count > 5 ? regList.less : undefined}
              />
            ) : null}
          </>
        )}
      </ScrollView>
      {sheet}
    </Screen>
  );
}
