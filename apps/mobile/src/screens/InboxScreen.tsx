import { useEffect, useMemo, useRef, useState } from 'react';
import { View, Text as RNText, FlatList, Pressable, TextInput } from 'react-native';
import { Screen, cardSurface } from '../components/ui';
import { Icon } from '../components/Icon';
import { EmptyState, LoadFailed, Shimmer, TopBar, timeAgo } from '../components/kit';
import { tx } from '../components/primitives';
import { RowEnter } from '../components/RowEnter';
import { useTheme, ring } from '../providers/ThemeProvider';
import { ScreenScope, useFocusTick, useNav, useScreenActive, type NavParams } from '../providers/NavProvider';
import { useLayout } from '../lib/layout';
import { ChatPaneContext, ChatScreen } from './ChatScreen';
import { listThreads, markStrayChatAlertsRead, subscribeToChatPings, type Thread } from '../data/extras';
import { useAuth } from '../providers/AuthProvider';
import { GuestScreen } from '../components/GuestBits';
import { reportError } from '../lib/errors';

/** Several messages close together cost one re-read. */
const CHAT_COALESCE_MS = 600;

/**
 * Messages: every task conversation this person is in, newest first. A
 * thread opens on the task's own chat page, which is where replies happen.
 */
export function InboxScreen() {
  const t = useTheme();
  const { back, go, params } = useNav();
  const { guest } = useAuth();
  // Desktop: a chat opened from elsewhere arrives here (ChatScreen replaces itself) with its own params, and opens
  // selected in the right pane, even before it shows up in the list.
  const asked = params.openChat && typeof params.openChat === 'object' ? (params.openChat as NavParams) : null;
  const askedId = asked && typeof asked.taskId === 'string' ? asked.taskId : null;
  const focusTick = useFocusTick();
  const [threads, setThreads] = useState<Thread[] | null>(null);
  // True when the last load failed (offline, server hiccup): an empty list is then
  // "could not load", not "no messages".
  const [failed, setFailed] = useState(false);
  const [q, setQ] = useState('');
  // Desktop (W6): the inbox on the left and the open conversation beside it.
  // A phone keeps opening the conversation as its own page.
  const { desktop } = useLayout();
  const [openId, setOpenId] = useState<string | null>(askedId);
  useEffect(() => {
    if (askedId) setOpenId(askedId);
  }, [askedId]);
  // Bumped by "Try again" to run the load once more.
  const [retry, setRetry] = useState(0);
  // Goes up when a new chat message is pinged, so the list updates by itself (review B13).
  const [chatPing, setChatPing] = useState(0);
  useEffect(() => {
    if (guest) return;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const off = subscribeToChatPings(() => {
      if (timer) return;
      timer = setTimeout(() => {
        timer = null;
        setChatPing((n) => n + 1);
      }, CHAT_COALESCE_MS);
    });
    return () => {
      off();
      if (timer) clearTimeout(timer);
    };
  }, [guest]);
  // Out of view the list keeps the number it last saw and reads once when it is in front again.
  const active = useScreenActive();
  const seenChat = useRef(chatPing);
  if (active) seenChat.current = chatPing;
  const chatTick = seenChat.current;
  const rowsShown = useRef(new Set<string>());
  const straysCleared = useRef(false);

  useEffect(() => {
    if (guest) return;
    let alive = true;
    listThreads()
      .then((r) => {
        if (!alive) return;
        setThreads(r);
        setFailed(false);
        if (!straysCleared.current) {
          straysCleared.current = true;
          void markStrayChatAlertsRead(r.map((x) => x.taskId)).catch(() => {});
        }
      })
      .catch((e) => {
        if (!alive) return;
        reportError(e, 'inbox.load');
        // Keep whatever is already on screen; with nothing yet, show the retry card.
        setThreads((prev) => prev ?? []);
        setFailed(true);
      });
    return () => {
      alive = false;
    };
  }, [guest, focusTick, retry, chatTick]);

  const shown = useMemo(() => {
    const needle = q.trim().toLowerCase();
    if (!threads || !needle) return threads;
    return threads.filter((x) => (x.title + ' ' + x.lastBody).toLowerCase().includes(needle));
  }, [threads, q]);

  const split = desktop && ((threads?.length ?? 0) > 0 || askedId !== null);
  // Nothing opens until a thread is picked (or a chat was asked for). The pane runs the same ChatScreen, with the
  // same loads, as the phone's chat page.
  const found = split ? (threads?.find((x) => x.taskId === openId) ?? null) : null;
  const open: { taskId: string; params: NavParams } | null = found
    ? { taskId: found.taskId, params: found.taskId === askedId && asked ? { ...asked, title: found.title } : { taskId: found.taskId, title: found.title } }
    : split && openId !== null && openId === askedId && asked
      ? { taskId: openId, params: asked }
      : null;

  if (guest) {
    return (
      <GuestScreen
        title="Messages"
        reason="chat"
        icon="chat"
        heading="Messages need an account"
        body="Chats open once you hire someone, or someone hires you."
      />
    );
  }

  const list = (
    <>
      <TopBar title="Messages" subtitle="Open a thread to read and reply" onBack={back} />
      <View {...ring}
        style={{
          flexDirection: 'row',
          alignItems: 'center',
          gap: 8,
          marginHorizontal: split ? 12 : 20,
          marginTop: split ? 12 : 0,
          ...cardSurface(t, 14),
          paddingHorizontal: 12,
        }}
      >
        <Icon name="search" size={16} color={t.colors.muted} />
        <TextInput
          value={q}
          onChangeText={setQ}
          placeholder="Search tasks or messages"
          placeholderTextColor={t.colors.muted}
          style={tx('400', 14, t.colors.ink, { flex: 1, paddingVertical: 11 })}
        />
      </View>
      {/* Only the rows near the screen are drawn (review C9). */}
      <FlatList
        style={{ flex: 1 }}
        contentContainerStyle={{ paddingHorizontal: split ? 8 : 20, paddingBottom: split ? 12 : 24 }}
        data={shown ?? []}
        keyExtractor={(th) => th.taskId}
        extraData={open?.taskId}
        initialNumToRender={12}
        windowSize={11}
        ListEmptyComponent={
          shown === null ? (
            <View>
              {[0, 1, 2].map((i) => <Shimmer key={i} height={64} style={{ marginTop: 12 }} />)}
            </View>
          ) : failed && (threads?.length ?? 0) === 0 ? (
            <LoadFailed onRetry={() => setRetry((n) => n + 1)} />
          ) : q.trim() ? (
            <EmptyState icon="search" title={`No matches for “${q.trim()}”`} body="Try a different word, or clear the search." />
          ) : (
            <EmptyState
              icon="chat"
              title="No messages yet"
              body="A conversation opens here as soon as you hire someone, or someone hires you."
            />
          )
        }
        renderItem={({ item: th, index: i }) => {
          const last =
            th.chat?.state === 'closed'
              ? 'Chat closed' + (th.lastBody ? ' · ' + th.lastBody : '')
              : th.lastBody ? (th.lastFromMe ? 'You: ' : '') + th.lastBody : 'No messages yet · say hello';
          return (
            <RowEnter id={th.taskId} index={i} shown={rowsShown}>
              <Pressable
                onPress={() => (split ? setOpenId(th.taskId) : go('chat', { taskId: th.taskId, title: th.title }))}
                accessibilityRole="button"
                accessibilityLabel={`${th.title}. ${last}. ${timeAgo(th.lastAt)}`}
                accessibilityState={split ? { selected: open?.taskId === th.taskId } : undefined}
                style={({ pressed, hovered }: { pressed: boolean; hovered?: boolean }) => ({
                  flexDirection: 'row',
                  gap: 12,
                  alignItems: 'center',
                  paddingVertical: 13,
                  paddingHorizontal: split ? 12 : 0,
                  borderRadius: split ? 16 : 0,
                  borderBottomWidth: split ? 0 : 1,
                  borderBottomColor: t.colors.line,
                  marginTop: split ? 4 : 0,
                  backgroundColor:
                    split && open?.taskId === th.taskId ? t.colors.accentSoft : split && hovered ? t.colors.surface2 : 'transparent',
                  opacity: pressed ? 0.7 : 1,
                })}
              >
                <View style={{ width: 42, height: 42, borderRadius: 999, backgroundColor: t.colors.accentSoft, alignItems: 'center', justifyContent: 'center' }}>
                  <Icon name="chat" size={18} color={t.colors.accentDeep} />
                </View>
                <View style={{ flex: 1 }}>
                  <View style={{ flexDirection: 'row' }}>
                    <RNText style={tx('700', 14, t.colors.ink, { flex: 1 })} numberOfLines={1}>{th.title}</RNText>
                    <RNText style={tx('400', 11, t.colors.muted)}>{timeAgo(th.lastAt)}</RNText>
                  </View>
                  <RNText
                    style={tx(th.lastBody ? '400' : '600', 12, th.lastBody ? t.colors.muted : t.colors.accentDeep, { marginTop: 3 })}
                    numberOfLines={1}
                  >
                    {last}
                  </RNText>
                </View>
              </Pressable>
            </RowEnter>
          );
        }}
      />
    </>
  );

  if (split) {
    // Desktop (PLAN package 12): the conversation list on its own card, the open conversation on a second card.
    const card = {
      backgroundColor: t.colors.surface,
      borderWidth: 1,
      borderColor: t.colors.line,
      borderRadius: 18,
      overflow: 'hidden',
    } as const;
    return (
      <Screen padded={false}>
        <View style={{ flex: 1, flexDirection: 'row', gap: 20, paddingHorizontal: 20, paddingTop: 16, paddingBottom: 20 }}>
          <View style={{ width: 360, ...card }}>{list}</View>
          <View style={{ flex: 1, minWidth: 0, ...card }}>
            {open ? (
              <ChatPaneContext.Provider value>
                <ScreenScope key={open.taskId} params={open.params} focus={0}>
                  <ChatScreen />
                </ScreenScope>
              </ChatPaneContext.Provider>
            ) : (
              <EmptyState icon="chat" title="Messages" body="Open a thread to read and reply" style={{ flex: 1, justifyContent: 'center' }} />
            )}
          </View>
        </View>
      </Screen>
    );
  }
  return <Screen padded={false}>{list}</Screen>;
}
