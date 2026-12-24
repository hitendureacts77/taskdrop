import { createContext, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { localId, nearEnd, newClientId, settle, type SendState } from '../lib/chatThread';
import {
  View,
  Text as RNText,
  TextInput,
  FlatList,
  Pressable,
  KeyboardAvoidingView,
  ActivityIndicator,
  Linking,
  Platform,
  type ViewStyle,
} from 'react-native';
import { Screen, formatINR } from '../components/ui';
import { Icon } from '../components/Icon';
import { BackButton, BottomSheet, MenuRow, systemHeader } from '../components/kit';
import { AvatarPresence } from '../components/PresenceDot';
import { useTheme } from '../providers/ThemeProvider';
import { useFocusTick, useNav } from '../providers/NavProvider';
import { useMode } from '../providers/ModeProvider';
import { useApp } from '../providers/AppStateProvider';
import { useAuth } from '../providers/AuthProvider';
import { GuestScreen } from '../components/GuestBits';
import {
  CHAT_MEDIA_PREFIX,
  listMessages,
  sendMessage,
  chatState,
  subscribeToMessages,
  getTaskDetail,
  getTaskHold,
  taskContactPhone,
  type Message as DbMessage,
  type TaskHoldStatus,
  type Profile,
} from '../data/api';
import { markChatRead } from '../data/extras';
import { imageSource, pickMedia, signedMediaUrl, uploadMedia, MediaError } from '../lib/media';
import { Image } from 'expo-image';
import { findContactIssue } from '../lib/mask';
import { RECEIVER_NOTE, SENDER_WARNING, findOffPlatform, needsOffPlatformWarning, showReceiverNote } from '../lib/offPlatform';
import { ReportSheet } from '../components/ReportSheet';
import { PhotoViewer } from '../components/PhotoViewer';
import { fontFamilyFor, type Theme } from '../theme';
import { tx } from '../components/primitives';
import { KeyboardSafe } from '../components/KeyboardSafe';
import { closingLine, type ChatState } from '../lib/chatWindow';
import { ApiError } from '../lib/errors';
import { workerEarnsMinor } from '../lib/heldWords';
import { chatMoneyLine } from '../lib/chatMoney';
import { useFees } from '../lib/useFees';
import { useLayout } from '../lib/layout';
import { exactPlace, type ExactPlace } from '../lib/exactPlace';
import { roughPlace } from '../lib/place';
import { ChatPlace } from '../components/ExactPlaceBox';

/**
 * Per-task chat: header with the other person and a call button, the task
 * strip, the thread (text and photos), and the composer.
 *
 * The thread itself opens when a quote is locked (the database decides that).
 * Contact details -- phone numbers, emails, links, addresses -- stay locked
 * until the work starts, the same moment names unmask everywhere else; before
 * then a message that carries one is stopped with the reason rather than sent.
 */

/**
 * One bubble. My own messages also carry the phone's id for them (`clientId`) and where they stand (`state`):
 * a message shows at once as "sending" and turns into "not sent, tap to retry" if it fails (B4).
 */
type Message = { id: string; at: string; who: 'me' | 'them'; clientId?: string | null; state?: SendState } & (
  | { kind: 'text'; text: string }
  | { kind: 'image'; path: string }
);

/** Statuses from which contacts are unmasked for both sides. */
const OPEN_STATUSES = ['TASK_STARTED', 'OVERDUE', 'WORK_DONE', 'REVISION_REQUESTED', 'COMPLETED', 'AUTO_COMPLETED', 'DISPUTED'];

function bubbleShape(t: Theme, m: Message): { style: ViewStyle; textColor: string } {
  const mine = m.who === 'me';
  if (m.kind === 'image') {
    return {
      style: { alignSelf: mine ? 'flex-end' : 'flex-start', borderRadius: 16, overflow: 'hidden' },
      textColor: t.colors.muted,
    };
  }
  return {
    style: {
      alignSelf: mine ? 'flex-end' : 'flex-start',
      maxWidth: '78%',
      backgroundColor: mine ? t.colors.accent : t.colors.surface,
      borderWidth: mine ? 0 : 1,
      borderColor: t.colors.line,
      borderTopLeftRadius: 18,
      borderTopRightRadius: 18,
      borderBottomRightRadius: mine ? 6 : 18,
      borderBottomLeftRadius: mine ? 18 : 6,
      paddingVertical: 10,
      paddingHorizontal: 14,
    },
    textColor: mine ? t.colors.onAccent : t.colors.ink,
  };
}

/** The space between two bubbles. */
const BubbleGap = () => <View style={{ height: 8 }} />;

/** A photo in the thread, signed on demand like every other private file. */
function ChatPhoto({ path }: { path: string }) {
  const t = useTheme();
  const [url, setUrl] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  useEffect(() => {
    let alive = true;
    void signedMediaUrl(path).then((u) => alive && setUrl(u));
    return () => {
      alive = false;
    };
  }, [path]);
  return (
    <>
      <Pressable
        onPress={() => setOpen(true)}
        disabled={!url}
        accessibilityRole="imagebutton"
        accessibilityLabel="Open photo"
        style={{ width: 200, height: 150, backgroundColor: t.colors.surface2, alignItems: 'center', justifyContent: 'center' }}
      >
        {url ? (
          <Image source={imageSource(url)} style={{ width: 200, height: 150 }} contentFit="cover" accessibilityLabel="Photo" />
        ) : (
          <ActivityIndicator color={t.colors.accent} />
        )}
      </Pressable>
      <PhotoViewer path={path} visible={open} onClose={() => setOpen(false)} />
    </>
  );
}

/**
 * True inside the desktop Messages page's right-hand pane (InboxScreen, docs/design/desktop-web/PLAN.md package 12).
 * There the page header already carries the Messages title and its Back link, so the chat draws no back control of
 * its own. Never set on a phone or tablet.
 */
export const ChatPaneContext = createContext(false);

export function ChatScreen() {
  const t = useTheme();
  const { params, back, go, replace } = useNav();
  const inPane = useContext(ChatPaneContext);
  // Desktop web: a chat opened from anywhere (a notification, a task page) shows as Messages with that conversation
  // selected in the right pane. Replace, not push, so Back leaves to wherever the chat was opened from, as before.
  const { desktop } = useLayout();
  const toMessages = Platform.OS === 'web' && desktop && !inPane;
  const { mode } = useMode();
  const fees = useFees();
  const focusTick = useFocusTick();
  const { openTask, flash } = useApp();
  const { userId, guest } = useAuth();
  const taskId = typeof params.taskId === 'string' ? params.taskId : null;
  const title = typeof params.title === 'string' ? params.title : (openTask?.title ?? 'Task');

  const [messages, setMessages] = useState<Message[]>([]);
  const [draft, setDraft] = useState('');
  // Whether the chat may still be written to (task 1.19 row B); null until known, then the server decides.
  const [chat, setChat] = useState<ChatState | null>(null);
  const [other, setOther] = useState<Profile | null>(null);
  // The message being reported (long-press on one from the other person).
  const [reporting, setReporting] = useState<string | null>(null);
  const [escrowMinor, setEscrowMinor] = useState<number | null>(null);
  const [holdStatus, setHoldStatus] = useState<TaskHoldStatus | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  // Where the hired worker has to go; null for the customer, an online task, and outside the job (the server decides).
  const [place, setPlace] = useState<ExactPlace | null>(null);
  // While typing on a phone the place steps aside, so the keyboard leaves room for the messages.
  const [typing, setTyping] = useState(false);
  // Whether I posted this task, from the task itself (null until it loads). Chat opens from
  // notifications and Messages in either mode, so the Hire/Earn switch cannot say who the
  // other person is.
  const [iAmPoster, setIAmPoster] = useState<boolean | null>(null);
  const moneyLine = chatMoneyLine(
    holdStatus,
    iAmPoster,
    escrowMinor === null ? null : formatINR(iAmPoster === false ? workerEarnsMinor(escrowMinor, fees) : escrowMinor),
  );
  // The loader below, so a new message or coming back to the chat can refresh the task's status.
  const refreshDetail = useRef<(() => Promise<void>) | null>(null);
  const [attachOpen, setAttachOpen] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [calling, setCalling] = useState(false);
  const [warning, setWarning] = useState<string | null>(null);
  // The draft the payment-outside warning is showing for; sending that exact text again goes through.
  const [offAsk, setOffAsk] = useState<string | null>(null);
  // The thread is drawn bottom-up (inverted), so offset 0 is the newest message.
  const listRef = useRef<FlatList<Message>>(null);
  // Whether the reader is at the newest message; only then does a new one scroll the thread (B4).
  const atEnd = useRef(true);
  // Set when I send, so my own message always comes into view.
  const followNext = useRef(false);

  useLayoutEffect(() => {
    if (toMessages && !guest) replace('inbox', { openChat: params });
    // Only when the chat first shows on a desktop; the params belong to this one chat.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [toMessages, guest]);

  const contactsOpen = status !== null && OPEN_STATUSES.includes(status);
  // Until the task loads, fall back to the mode; after that the task decides.
  const meIsPoster = iAmPoster ?? mode !== 'worker';
  const counterpartyName = other?.display_name ?? (meIsPoster ? 'The worker' : 'The customer');
  const rating =
    other && (meIsPoster ? other.worker_rating_count : other.poster_rating_count) > 0
      ? Number(meIsPoster ? other.worker_rating_avg : other.poster_rating_avg).toFixed(1)
      : null;

  /** A bubble for a body; `id`, time and sender say whether it is saved (a server row) or still on its way. */
  const bubbleFor = (base: Omit<Message, 'kind' | 'text' | 'path'>, body: string): Message =>
    body.startsWith(CHAT_MEDIA_PREFIX)
      ? { ...base, kind: 'image', path: body.slice(CHAT_MEDIA_PREFIX.length) }
      : { ...base, kind: 'text', text: body };
  const toBubble = (m: DbMessage): Message =>
    bubbleFor({ id: m.id, at: m.created_at, who: m.sender_id === userId ? 'me' : 'them', clientId: m.client_id ?? null, state: 'sent' }, m.body);
  // What each of my unsent messages says, by clientId, so "tap to retry" sends exactly the same thing again.
  const pendingBodies = useRef(new Map<string, string>());

  useEffect(() => {
    if (!taskId || !userId) return;
    let alive = true;

    const statusNow = { current: null as string | null };
    const applyDetail = (detail: Awaited<ReturnType<typeof getTaskDetail>>) => {
      setIAmPoster(detail ? detail.task.poster_id === userId : null);
      setOther(detail ? (detail.task.poster_id === userId ? detail.worker : detail.poster) : null);
      setEscrowMinor(detail?.assignment?.escrow_minor ?? null);
      setStatus(detail?.task.status ?? null);
      setPlace(
        detail
          ? exactPlace({ worker: detail.task.poster_id !== userId, address: detail.address, pin: detail.pin, area: roughPlace(detail.task.loc_label) })
          : null,
      );
      statusNow.current = detail?.task.status ?? null;
    };

    // Whether the first load of the thread worked. When it failed, coming back to the chat loads it again,
    // so a failed load never stays a silent empty thread.
    let loaded = false;
    const loadThread = async () => {
      try {
        const [rows, detail, cs, hold] = await Promise.all([
          listMessages(taskId),
          getTaskDetail(taskId),
          chatState(taskId).catch(() => null), // a nicety here; the server still refuses a late send
          getTaskHold(taskId).catch(() => null), // decides "held safely": only a real hold may say it
        ]);
        if (!alive) return;
        setHoldStatus(hold?.status ?? null);
        if (cs) setChat(cs);
        // Merge, not replace: a message that arrived live, or one I am sending, while this was loading stays.
        setMessages((prev) => settle(prev, rows.map(toBubble)));
        applyDetail(detail);
        loaded = true;
      } catch (e) {
        if (alive) flash(e instanceof Error ? e.message : 'Could not open this chat');
      }
    };

    // The task alone, to pick up a status change (work started) while the chat stays open.
    refreshDetail.current = async () => {
      if (!loaded) return loadThread();
      const [detail, cs, hold] = await Promise.all([getTaskDetail(taskId), chatState(taskId).catch(() => null), getTaskHold(taskId).catch(() => null)]);
      if (!alive) return;
      setHoldStatus(hold?.status ?? null);
      applyDetail(detail);
      if (cs) setChat(cs);
    };

    void loadThread();

    // Opening the conversation reads it (the Messages dot clears), unless this is the desktop hop that
    // replaces itself with the Messages pane.
    const shown = !toMessages;
    if (shown) void markChatRead(taskId).catch(() => {});

    // A burst of incoming messages is marked read once, shortly after the last one lands (C7). The alert is
    // written with the message, so it is there by then.
    let readTimer: ReturnType<typeof setTimeout> | null = null;
    const readSoon = () => {
      if (readTimer) clearTimeout(readTimer);
      readTimer = setTimeout(() => {
        readTimer = null;
        if (alive) void markChatRead(taskId).catch(() => {});
      }, 600);
    };

    // Both sides see new messages without polling; the ping carries the message itself (migration 279).
    const unsubscribe = subscribeToMessages(taskId, (m) => {
      if (!alive) return;
      // A message that arrives while the chat is open is read as it lands.
      if (shown && m.sender_id !== userId) readSoon();
      setMessages((prev) => settle(prev, [toBubble(m)]));
      // Work may have started since the chat opened; once contacts are open there is nothing to wait for.
      if (statusNow.current === null || !OPEN_STATUSES.includes(statusNow.current)) {
        void refreshDetail.current?.().catch(() => {});
      }
    });

    return () => {
      alive = false;
      if (readTimer) clearTimeout(readTimer);
      refreshDetail.current = null;
      unsubscribe();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [taskId, userId]);

  // Coming back to the chat: the status may have moved on (work started, contacts unlocked).
  const lastFocusTick = useRef(focusTick);
  useEffect(() => {
    if (lastFocusTick.current === focusTick) return;
    lastFocusTick.current = focusTick;
    void refreshDetail.current?.().catch(() => {});
  }, [focusTick]);

  /** A send the server refused because the window shut: show its words and swap the box for the closed bar. */
  const closeFromError = (e: unknown) => {
    if (!(e instanceof ApiError) || e.code !== 'CHAT_CLOSED') return false;
    setChat({
      taskId: taskId ?? '',
      open: false,
      state: 'closed',
      reason: (e.details as ChatState['reason']) ?? null,
      message: e.message,
      closesAt: null,
      deleteAfter: null,
    });
    setDraft('');
    return true;
  };

  /**
   * Sends one message under its clientId. The bubble is already on screen as "sending"; it turns into the saved
   * message, or into "not sent, tap to retry". A retry sends the same clientId, so the server saves it once.
   */
  const deliver = async (clientId: string, body: string) => {
    if (!taskId || !userId) return;
    const id = localId(clientId);
    setMessages((prev) => prev.map((m) => (m.id === id ? { ...m, state: 'sending' } : m)));
    try {
      const saved = await sendMessage(taskId, userId, body, clientId);
      pendingBodies.current.delete(clientId);
      // The server echoes the clientId; an older server may not, so it is set here too.
      setMessages((prev) => settle(prev, [toBubble({ ...saved, client_id: clientId })]));
    } catch (e) {
      // Refusals that a retry cannot change take the bubble away; anything else leaves it to retry.
      // FORBIDDEN (42501 from servers before F15): the server's permission refusal the chat state does not explain (the other person blocked you):
      // a retry gets the same answer, so it is not offered.
      const refused = e instanceof ApiError && (e.code === 'CHAT_CLOSED' || e.code === 'CONTACT_DETAILS' || e.code === 'FORBIDDEN' || e.code === '42501');
      if (refused) {
        pendingBodies.current.delete(clientId);
        setMessages((prev) => prev.filter((m) => m.id !== id));
        if (closeFromError(e)) return;
        if (!body.startsWith(CHAT_MEDIA_PREFIX)) setDraft(body); // hand the text back rather than losing it
      } else {
        setMessages((prev) => prev.map((m) => (m.id === id ? { ...m, state: 'failed' } : m)));
      }
      flash(e instanceof Error ? e.message : 'Could not send that');
    }
  };

  /** Puts a message on screen at once and sends it. */
  const post = (body: string) => {
    if (!taskId || !userId) {
      flash('Open this chat from the task to send a message');
      return;
    }
    const clientId = newClientId();
    pendingBodies.current.set(clientId, body);
    followNext.current = true;
    setMessages((prev) => [
      ...prev,
      bubbleFor({ id: localId(clientId), at: new Date().toISOString(), who: 'me', clientId, state: 'sending' }, body),
    ]);
    void deliver(clientId, body);
  };

  const retry = (m: Message) => {
    const body = m.clientId ? pendingBodies.current.get(m.clientId) : undefined;
    if (!m.clientId || body === undefined || m.state !== 'failed') return;
    void deliver(m.clientId, body);
  };

  const send = () => {
    const text = draft.trim();
    if (!text) return;
    // Until the work starts, contact details stay inside TaskDrop.
    if (!contactsOpen) {
      const issue = findContactIssue(text);
      if (issue) {
        setWarning(
          issue === 'address'
            ? 'Addresses can’t be shared yet. The exact location unlocks when the work starts.'
            : 'Phone numbers, emails, links and chat handles can’t be shared until the work starts. Keep talking here — it keeps your payment protected.',
        );
        return;
      }
    }
    // Paying outside TaskDrop: warn once per draft, never block.
    if (needsOffPlatformWarning(text, offAsk, findOffPlatform(text) !== null)) {
      setOffAsk(text);
      return;
    }
    setWarning(null);
    setOffAsk(null);
    setDraft('');
    post(text);
  };

  const sendPhoto = async (source: 'camera' | 'library') => {
    setAttachOpen(false);
    try {
      const picked = await pickMedia('image', source);
      if (!picked) return;
      setUploading(true);
      const uploaded = await uploadMedia(picked, 'chat');
      post(CHAT_MEDIA_PREFIX + uploaded.path);
    } catch (e) {
      if (!closeFromError(e)) flash(e instanceof MediaError || e instanceof Error ? e.message : 'Could not send that photo');
    } finally {
      setUploading(false);
    }
  };

  const call = async () => {
    if (!taskId) return;
    if (!contactsOpen) {
      flash('Calling unlocks when the work starts. Until then, chat here.');
      return;
    }
    setCalling(true);
    try {
      const phone = await taskContactPhone(taskId);
      if (!phone) {
        flash(`${counterpartyName} signed up without a phone number. Chat here instead.`);
        return;
      }
      await Linking.openURL(`tel:${phone}`);
    } catch (e) {
      flash(e instanceof Error ? e.message : 'Could not start the call');
    } finally {
      setCalling(false);
    }
  };

  // The inverted list wants the newest first.
  const newestFirst = useMemo(() => [...messages].reverse(), [messages]);
  // The payment rules run once per message list, not on every redraw (security review: one long message must not slow the chat).
  const offFlagged = useMemo(
    () => new Set(messages.filter((m) => m.who === 'them' && m.kind === 'text' && findOffPlatform(m.text) !== null).map((m) => m.id)),
    [messages],
  );

  // A new message scrolls the thread only when the reader is at the newest one, or when I just sent it (B4).
  useEffect(() => {
    if (!followNext.current && !atEnd.current) return;
    followNext.current = false;
    listRef.current?.scrollToOffset({ offset: 0, animated: true });
  }, [messages.length]);

  const renderBubble = ({ item: m }: { item: Message }) => {
    const { style, textColor } = bubbleShape(t, m);
    // Anything the other person sent can be reported: press and hold.
    const report = m.who === 'them' ? () => setReporting(m.id) : undefined;
    const failed = m.who === 'me' && m.state === 'failed';
    const sendingNow = m.who === 'me' && m.state === 'sending';
    const tapRetry = failed ? () => retry(m) : undefined;
    return (
      <View style={{ opacity: sendingNow ? 0.75 : 1 }}>
        <Pressable
          style={style}
          onPress={tapRetry}
          onLongPress={report}
          delayLongPress={400}
          accessibilityRole={failed ? 'button' : undefined}
          accessibilityLabel={failed ? 'Message not sent. Tap to retry' : undefined}
          accessibilityHint={report ? `Press and hold to report this ${m.kind === 'image' ? 'photo' : 'message'}` : undefined}
        >
          {m.kind === 'image' ? (
            <ChatPhoto path={m.path} />
          ) : (
            <RNText style={tx(m.who === 'me' ? '500' : '400', 14, textColor, { lineHeight: 20 })}>{m.text}</RNText>
          )}
        </Pressable>
        {showReceiverNote(m, offFlagged.has(m.id)) ? (
          <View style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 5, marginTop: 4, maxWidth: 300, alignSelf: 'flex-start' }}>
            <Icon name="shield" size={12} color={t.colors.signalDeep} />
            <RNText style={tx('500', 11, t.colors.signalDeep, { lineHeight: 15, flexShrink: 1 })}>{RECEIVER_NOTE}</RNText>
          </View>
        ) : null}
        {failed || sendingNow ? (
          <Pressable
            onPress={tapRetry}
            disabled={!failed}
            hitSlop={8}
            accessibilityRole={failed ? 'button' : 'text'}
            accessibilityLabel={failed ? 'Not sent. Tap to retry' : 'Sending'}
            style={{ alignSelf: 'flex-end', flexDirection: 'row', alignItems: 'center', gap: 4, marginTop: 4 }}
          >
            <Icon name={failed ? 'refresh' : 'check'} size={11} color={failed ? t.colors.signalDeep : t.colors.muted} />
            <RNText style={tx('600', 11, failed ? t.colors.signalDeep : t.colors.muted)}>
              {failed ? 'Not sent · Tap to retry' : 'Sending'}
            </RNText>
          </Pressable>
        ) : null}
      </View>
    );
  };

  const round = {
    width: 40,
    height: 40,
    borderRadius: 999,
    alignItems: 'center',
    justifyContent: 'center',
  } as const;

  // The person and the call button: in the system header on phones, in the page's top row on the web.
  const person = (
  <Pressable
    onPress={() => other && go('publicProfile', { userId: other.id, role: meIsPoster ? 'worker' : 'poster' })}
    accessibilityRole="button"
    accessibilityLabel={`${counterpartyName}'s profile`}
    style={systemHeader ? { flexDirection: 'row', alignItems: 'center', gap: 10, maxWidth: 230 } : { flexDirection: 'row', alignItems: 'center', gap: 10, flex: 1, minWidth: 0 }}
  >
    <View>
      <View style={{ width: 40, height: 40, borderRadius: 999, backgroundColor: t.colors.purpleFill, alignItems: 'center', justifyContent: 'center' }}>
        <RNText style={tx('800', 16, '#FFFFFF')}>{counterpartyName.charAt(0).toUpperCase()}</RNText>
      </View>
      <AvatarPresence lastSeen={other?.last_seen_at} ring={t.colors.surface} />
    </View>
    <View style={systemHeader ? undefined : { flex: 1, minWidth: 0 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
        <RNText style={tx('800', 15, t.colors.ink, { flexShrink: 1 })} numberOfLines={1}>
          {counterpartyName}
        </RNText>
        {rating ? <RNText style={tx('600', 12, t.colors.goldInk)}>★ {rating}</RNText> : null}
      </View>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5, marginTop: 2 }}>
        <Icon name={contactsOpen ? 'check' : 'lock'} size={11} color={contactsOpen ? t.colors.accentDeep : t.colors.muted} />
        <RNText style={tx('600', 11, contactsOpen ? t.colors.accentDeep : t.colors.muted)} numberOfLines={1}>
          {contactsOpen ? 'Contacts unlocked' : 'Contacts unlock when work starts'}
        </RNText>
      </View>
    </View>
  </Pressable>
  );
  const callButton = (
  <Pressable
    onPress={() => void call()}
    accessibilityRole="button"
    accessibilityLabel={`Call ${counterpartyName}`}
    style={({ pressed }) => ({
      ...round,
      backgroundColor: contactsOpen ? t.colors.accentSoft : t.colors.surface2,
      transform: [{ scale: pressed ? 0.94 : 1 }],
    })}
  >
    {calling ? (
      <ActivityIndicator size="small" color={t.colors.accent} />
    ) : (
      <Icon name="phone" size={18} color={contactsOpen ? t.colors.accentDeep : t.colors.muted} />
    )}
  </Pressable>
  );

  if (toMessages && !guest) return null;

  if (guest) {
    return (
      <GuestScreen
        title="Chat"
        reason="chat"
        icon="chat"
        heading="Chat needs an account"
        body="Messages open once you hire someone, or someone hires you."
      />
    );
  }

  return (
    <Screen padded={false}>
      <KeyboardAvoidingView style={{ flex: 1 }} behavior="padding" keyboardVerticalOffset={0}>
        {/* ---- header ---- */}
        <View
          style={{
            backgroundColor: t.colors.surface,
            paddingHorizontal: 14,
            paddingTop: 6,
            paddingBottom: 12,
            flexDirection: 'row',
            alignItems: 'center',
            gap: 10,
            borderBottomWidth: 1,
            borderBottomColor: t.colors.line,
          }}
        >
          {inPane ? null : <BackButton onBack={back} titleView={person} right={callButton} />}
          {systemHeader ? null : (
            <>
              {person}
              {callButton}
            </>
          )}
        </View>

        {/* ---- the task this thread is about ---- */}
        <Pressable
          onPress={() => taskId && go('active', { ...params, taskId, title })}
          accessibilityRole="button"
          accessibilityLabel="Open the task"
          style={({ pressed }) => ({
            backgroundColor: pressed ? t.colors.surface2 : t.colors.surface,
            borderBottomWidth: 1,
            borderBottomColor: t.colors.line,
            paddingVertical: 11,
            paddingHorizontal: 16,
            flexDirection: 'row',
            alignItems: 'center',
            gap: 11,
          })}
        >
          <View style={{ width: 34, height: 34, borderRadius: 10, backgroundColor: t.colors.accentSoft, alignItems: 'center', justifyContent: 'center' }}>
            <Icon name="briefcase" size={16} color={t.colors.accentDeep} />
          </View>
          <View style={{ flex: 1, minWidth: 0 }}>
            <RNText style={tx('700', 13, t.colors.ink)} numberOfLines={1}>
              {title}
            </RNText>
            {moneyLine ? (
              <RNText style={tx('400', 11, t.colors.muted, { marginTop: 2, fontVariant: ['tabular-nums'] })}>{moneyLine}</RNText>
            ) : null}
          </View>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 2 }}>
            <RNText style={tx('700', 12, t.colors.accentDeep)}>View task</RNText>
            <Icon name="chevronRight" size={14} color={t.colors.accentDeep} />
          </View>
        </Pressable>

        {place && (desktop || !typing) ? <ChatPlace place={place} /> : null}

        {/* ---- thread: a virtualised list drawn bottom-up, so a long chat opens at the newest message (B4, C9) ---- */}
        <FlatList
          ref={listRef}
          inverted
          data={newestFirst}
          keyExtractor={(m) => m.id}
          renderItem={renderBubble}
          style={{ flex: 1, backgroundColor: t.colors.bg }}
          contentContainerStyle={{ paddingVertical: 16, paddingHorizontal: 16 }}
          ItemSeparatorComponent={BubbleGap}
          showsVerticalScrollIndicator={false}
          // Reading older messages: a new one arriving does not move what is on screen.
          maintainVisibleContentPosition={{ minIndexForVisible: 0 }}
          onScroll={(e) => {
            atEnd.current = nearEnd(e.nativeEvent.contentOffset.y);
          }}
          scrollEventThrottle={64}
          initialNumToRender={20}
          // Inverted: the header sits at the bottom, under the newest message.
          ListHeaderComponent={
            uploading ? (
              <View style={{ alignSelf: 'flex-end', flexDirection: 'row', alignItems: 'center', gap: 8, padding: 10 }}>
                <ActivityIndicator size="small" color={t.colors.accent} />
                <RNText style={tx('600', 12, t.colors.muted)}>Sending photo…</RNText>
              </View>
            ) : undefined
          }
          // ...and the footer at the top, above the oldest.
          ListFooterComponent={
            <View style={{ marginBottom: 14 }}>
              {/* The contacts note only matters while the chat is open. */}
              {chat?.state === 'closed' ? null : (
              <View
                style={{
                  alignSelf: 'center',
                  flexDirection: 'row',
                  alignItems: 'center',
                  gap: 8,
                  backgroundColor: contactsOpen ? t.colors.accentSoft : t.colors.surface,
                  borderWidth: 1,
                  borderColor: contactsOpen ? t.colors.accentBorder : t.colors.line,
                  borderRadius: 12,
                  paddingVertical: 9,
                  paddingHorizontal: 13,
                  maxWidth: '92%',
                }}
              >
                <Icon name="shield" size={14} color={contactsOpen ? t.colors.accentDeep : t.colors.muted} />
                <RNText style={tx('500', 11.5, contactsOpen ? t.colors.accentDeep : t.colors.text, { lineHeight: 16, flexShrink: 1 })}>
                  {contactsOpen
                    ? 'The work has started. Contacts are unlocked for both of you — you can call from the top.'
                    : 'Your offer was accepted. Phone numbers, emails and addresses unlock when the work starts, so your payment stays protected.'}
                </RNText>
              </View>
              )}

              {/* A closed chat with nothing in it: not locked yet, or its messages were already deleted. */}
              {chat?.state === 'closed' && messages.length === 0 ? (
                <RNText style={tx('500', 13, t.colors.muted, { textAlign: 'center', lineHeight: 19, marginTop: 32, paddingHorizontal: 24 })}>
                  {chat.reason === 'not_locked' || chat.reason === 'not_participant'
                    ? (chat.message ?? 'Chat opens once this task is locked with a worker.')
                    : chat.reason === 'blocked' ? 'No messages.' : 'No messages.\nChats are deleted 2 days after a task ends.'}
                </RNText>
              ) : null}
            </View>
          }
        />

        <ReportSheet
          visible={reporting !== null}
          onClose={() => {
            setReporting(null);
            // They may have been blocked from the sheet: the chat then closes at once.
            void refreshDetail.current?.().catch(() => {});
          }}
          targetType="message"
          targetId={reporting}
          personId={other?.id ?? null}
          personName={counterpartyName}
          taskStatus={status}
        />

        {warning ? (
          <View style={{ flexDirection: 'row', gap: 8, paddingHorizontal: 16, paddingVertical: 10, backgroundColor: t.colors.signalSoft }}>
            <Icon name="shield" size={15} color={t.colors.signalDeep} />
            <RNText style={tx('600', 12, t.colors.signalDeep, { flex: 1, lineHeight: 17 })}>{warning}</RNText>
            <Pressable onPress={() => setWarning(null)} hitSlop={8} accessibilityRole="button" accessibilityLabel="Dismiss">
              <Icon name="close" size={15} color={t.colors.signalDeep} />
            </Pressable>
          </View>
        ) : null}

        {offAsk !== null && offAsk === draft.trim() ? (
          <View style={{ gap: 8, paddingHorizontal: 16, paddingVertical: 10, backgroundColor: t.colors.signalSoft }}>
            <View style={{ flexDirection: 'row', gap: 8 }}>
              <Icon name="shield" size={15} color={t.colors.signalDeep} />
              <RNText style={tx('600', 12, t.colors.signalDeep, { flex: 1, lineHeight: 17 })}>{SENDER_WARNING}</RNText>
            </View>
            <View style={{ flexDirection: 'row', gap: 16, justifyContent: 'flex-end' }}>
              <Pressable onPress={() => setOffAsk(null)} hitSlop={8} accessibilityRole="button" accessibilityLabel="Edit message">
                <RNText style={tx('700', 12, t.colors.signalDeep)}>Edit</RNText>
              </Pressable>
              <Pressable onPress={send} hitSlop={8} accessibilityRole="button" accessibilityLabel="Send anyway">
                <RNText style={tx('700', 12, t.colors.signalDeep)}>Send anyway</RNText>
              </Pressable>
            </View>
          </View>
        ) : null}

        {chat?.state === 'closing' ? (
          <View style={{ flexDirection: 'row', gap: 8, paddingHorizontal: 16, paddingVertical: 8, backgroundColor: t.colors.surface2 }}>
            <Icon name="clock" size={14} color={t.colors.muted} />
            <RNText style={tx('600', 12, t.colors.muted, { flex: 1, lineHeight: 17 })}>{closingLine(chat.closesAt)}</RNText>
          </View>
        ) : null}

        {/* ---- composer (or, once the window has shut, the closed bar) ---- */}
        {chat?.state === 'closed' ? (
          <View
            style={{
              flexDirection: 'row',
              gap: 10,
              alignItems: 'center',
              backgroundColor: t.colors.surface,
              paddingHorizontal: 16,
              paddingTop: 14,
              paddingBottom: 22,
              borderTopWidth: 1,
              borderTopColor: t.colors.line,
            }}
          >
            <Icon name="lock" size={16} color={t.colors.muted} />
            <RNText style={tx('600', 13, t.colors.muted, { flex: 1, lineHeight: 19 })}>
              {chat.message ?? 'This chat is closed.'}
            </RNText>
          </View>
        ) : (
        <KeyboardSafe
          style={{
            backgroundColor: t.colors.surface,
            paddingHorizontal: 12,
            paddingTop: 10,
            paddingBottom: 18,
            borderTopWidth: 1,
            borderTopColor: t.colors.line,
            flexDirection: 'row',
            alignItems: 'flex-end',
            gap: 8,
          }}
        >
          <Pressable
            onPress={() => setAttachOpen(true)}
            accessibilityRole="button"
            accessibilityLabel="Attach a photo"
            style={({ pressed }) => ({ ...round, backgroundColor: t.colors.surface2, transform: [{ scale: pressed ? 0.94 : 1 }] })}
          >
            <Icon name="plus" size={20} color={t.colors.ink} />
          </Pressable>
          <TextInput
            value={draft}
            onChangeText={(v) => {
              setDraft(v);
              if (warning) setWarning(null);
            }}
            onFocus={() => setTyping(true)}
            onBlur={() => setTyping(false)}
            placeholder="Type a message"
            placeholderTextColor={t.colors.muted}
            multiline
            // On a computer, Enter sends and Shift+Enter makes a new line (it did nothing before).
            onKeyPress={
              Platform.OS === 'web'
                ? (e) => {
                    const k = e.nativeEvent as unknown as { key?: string; shiftKey?: boolean };
                    if (k.key === 'Enter' && !k.shiftKey && draft.trim()) {
                      e.preventDefault();
                      send();
                    }
                  }
                : undefined
            }
            style={{
              flex: 1,
              backgroundColor: t.colors.surface2,
              borderRadius: 20,
              paddingTop: 11,
              paddingBottom: 11,
              paddingHorizontal: 16,
              color: t.colors.ink,
              fontFamily: fontFamilyFor('400'),
              fontSize: 14,
              maxHeight: 110,
            }}
          />
          <Pressable
            onPress={send}
            disabled={!draft.trim()}
            accessibilityRole="button"
            accessibilityLabel="Send"
            style={({ pressed }) => ({
              ...round,
              backgroundColor: draft.trim() ? t.colors.accent : t.colors.surface2,
              transform: [{ scale: pressed ? 0.94 : 1 }],
            })}
          >
            <Icon name="send" size={18} color={draft.trim() ? t.colors.onAccent : t.colors.muted} />
          </Pressable>
        </KeyboardSafe>
        )}
      </KeyboardAvoidingView>

      <BottomSheet visible={attachOpen} onClose={() => setAttachOpen(false)} title="Send a photo" subtitle="Show the task, a part, or the finished work.">
        <MenuRow icon="eye" label="Take a photo" sub="Use the camera" onPress={() => void sendPhoto('camera')} />
        <MenuRow icon="copy" label="Choose from gallery" sub="Pick a photo you already have" onPress={() => void sendPhoto('library')} />
      </BottomSheet>
    </Screen>
  );
}
