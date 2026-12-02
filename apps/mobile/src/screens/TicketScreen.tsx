import { useCallback, useEffect, useRef, useState } from 'react';
import { View, Text as RNText, Pressable, TextInput, KeyboardAvoidingView } from 'react-native';
import { Image } from 'expo-image';
import { Screen } from '../components/ui';
import { Icon } from '../components/Icon';
import { KeyboardSafe } from '../components/KeyboardSafe';
import { KeyboardScrollView } from '../components/KeyboardScrollView';
import { Badge, Field, LoadFailed, PrimaryButton, Shimmer, TopBar, timeAgo } from '../components/kit';
import { FeedbackAttach } from '../components/FeedbackFiles';
import { PhotoViewer } from '../components/PhotoViewer';
import { FadeIn, tx } from '../components/primitives';
import { useTheme } from '../providers/ThemeProvider';
import { useLayout } from '../lib/layout';
import { useNav } from '../providers/NavProvider';
import { useActions } from '../providers/AppStateProvider';
import { getTicket, rateTicket, reopenTicket, replyTicket, resolveTicket, type Ticket, type TicketMessage } from '../data/extras';
import { imageSource, signedMediaUrls, type FeedbackFile } from '../lib/media';
import { onBackInFront } from '../lib/inFront';
import { REPLY_PROMISE, attachmentsOf, canReopen, categoryLabel, linkedTask, rating, reopenDaysLeft, ticketNumber, ticketSteps } from '../lib/supportTicket';

const STATUS: Record<string, { label: string; tone: 'gold' | 'accent' | 'neutral' }> = {
  waiting: { label: 'Waiting for support', tone: 'gold' },
  answered: { label: 'Support replied', tone: 'accent' },
  resolved: { label: 'Resolved', tone: 'neutral' },
};

/** How often an open ticket is asked for again while the screen is showing (milliseconds). */
const REFRESH_MS = 20_000;

/** The three steps: Sent, Support replied, Resolved. */
function Steps({ ticket }: { ticket: Ticket }) {
  const t = useTheme();
  const steps = ticketSteps(ticket);
  return (
    <View style={{ flexDirection: 'row', alignItems: 'flex-start', marginTop: 14 }} accessibilityLabel={`Progress: ${steps.filter((s) => s.done).map((s) => s.label).join(', ')}`}>
      {steps.map((s, i) => (
        <View key={s.key} style={{ flex: 1, alignItems: 'center' }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', width: '100%' }}>
            <View style={{ flex: 1, height: 2, backgroundColor: i === 0 ? 'transparent' : s.done ? t.colors.accent : t.colors.line }} />
            <View
              style={{
                width: 22,
                height: 22,
                borderRadius: 11,
                alignItems: 'center',
                justifyContent: 'center',
                backgroundColor: s.done ? t.colors.accent : t.colors.surface2,
                borderWidth: s.current && !s.done ? 2 : 0,
                borderColor: t.colors.accent,
              }}
            >
              {s.done ? <Icon name="check" size={13} color={t.colors.onAccent} strokeWidth={2.6} /> : null}
            </View>
            <View style={{ flex: 1, height: 2, backgroundColor: i === steps.length - 1 ? 'transparent' : steps[i + 1]!.done ? t.colors.accent : t.colors.line }} />
          </View>
          <RNText style={tx(s.done || s.current ? '700' : '500', 11, s.done || s.current ? t.colors.ink : t.colors.muted, { marginTop: 6, textAlign: 'center' })}>{s.label}</RNText>
        </View>
      ))}
    </View>
  );
}

/** Photos on a message: small tiles; a tap opens the full picture. */
function Photos({ paths }: { paths: string[] }) {
  const [urls, setUrls] = useState<Record<string, string>>({});
  const [viewing, setViewing] = useState<string | null>(null);
  const key = paths.join('|');
  useEffect(() => {
    if (!key) return;
    let alive = true;
    void signedMediaUrls(key.split('|'), 'thumb').then((u) => alive && setUrls(u)).catch(() => {});
    return () => {
      alive = false;
    };
  }, [key]);
  const t = useTheme();
  if (!paths.length) return null;
  return (
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 8 }}>
      {paths.map((p) => (
        <Pressable
          key={p}
          onPress={() => setViewing(p)}
          accessibilityRole="button"
          accessibilityLabel="Open photo"
          style={{ width: 72, height: 72, borderRadius: 10, overflow: 'hidden', borderWidth: 1, borderColor: t.colors.line, backgroundColor: t.colors.surface2, alignItems: 'center', justifyContent: 'center' }}
        >
          {urls[p] ? <Image source={imageSource(urls[p]!)} style={{ width: 72, height: 72 }} contentFit="cover" accessibilityIgnoresInvertColors /> : <Icon name="camera" size={20} color={t.colors.muted} />}
        </Pressable>
      ))}
      {viewing ? <PhotoViewer path={viewing} visible onClose={() => setViewing(null)} /> : null}
    </View>
  );
}

function RatingCard({ ticket, onRated }: { ticket: Ticket; onRated: () => void }) {
  const t = useTheme();
  const { flash } = useActions();
  const state = rating(ticket);
  const [stars, setStars] = useState(0);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  if (state === 'none') return null;
  const card = { marginTop: 16, padding: 14, borderRadius: 14, borderWidth: 1, borderColor: t.colors.line, backgroundColor: t.colors.surface } as const;
  if (state === 'thanks') {
    return (
      <View style={card}>
        <RNText style={tx('800', 14, t.colors.ink)}>Thanks for telling us</RNText>
        <RNText style={tx('400', 13, t.colors.muted, { marginTop: 4 })}>You rated this {ticket.rating} out of 5.</RNText>
      </View>
    );
  }
  const submit = async () => {
    setBusy(true);
    try {
      await rateTicket(ticket.id, stars, note);
      onRated();
    } catch (e) {
      flash(e instanceof Error ? e.message : 'Could not send that');
    } finally {
      setBusy(false);
    }
  };
  return (
    <View style={card}>
      <RNText style={tx('800', 14, t.colors.ink)}>Tell us how we did</RNText>
      <View style={{ flexDirection: 'row', gap: 6, marginTop: 10 }}>
        {[1, 2, 3, 4, 5].map((n) => (
          <Pressable key={n} onPress={() => setStars(n)} accessibilityRole="button" accessibilityLabel={`${n} star${n > 1 ? 's' : ''}`} accessibilityState={{ selected: stars === n }} hitSlop={4}>
            <Icon name="star" size={30} color={n <= stars ? t.colors.gold : t.colors.line} />
          </Pressable>
        ))}
      </View>
      {stars > 0 ? (
        <>
          <Field style={{ marginTop: 12 }} value={note} onChangeText={setNote} multiline maxLength={500} placeholder="Anything to add? (optional)" minHeight={64} />
          <PrimaryButton label="Send rating" onPress={() => void submit()} busy={busy} style={{ marginTop: 12 }} />
        </>
      ) : null}
    </View>
  );
}

/** One support conversation: number, linked task, progress, messages, photos, reply, reopen, rating. */
export function TicketScreen() {
  const t = useTheme();
  const { desktop } = useLayout();
  const { back, go, params } = useNav();
  const { flash } = useActions();
  const ticketId = typeof params.ticketId === 'string' ? params.ticketId : null;
  const [ticket, setTicket] = useState<Ticket | null>(null);
  const [messages, setMessages] = useState<TicketMessage[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [reply, setReply] = useState('');
  const [files, setFiles] = useState<FeedbackFile[]>([]);
  const [uploading, setUploading] = useState(false);
  const [attaching, setAttaching] = useState(false);
  const [busy, setBusy] = useState(false);
  const ticketRef = useRef<Ticket | null>(null);
  ticketRef.current = ticket;

  const load = useCallback(async () => {
    if (!ticketId) return;
    const r = await getTicket(ticketId);
    setTicket(r?.ticket ?? null);
    setMessages((r?.messages ?? []).filter((m) => !(m as { internal?: boolean }).internal));
    setFailed(false);
  }, [ticketId]);

  useEffect(() => {
    void load().catch(() => {
      setFailed(true);
      setMessages((m) => m ?? []);
    });
  }, [load]);

  // Fresh replies: when the app comes back in front, and every 20 seconds while the ticket is open and on screen.
  useEffect(() => {
    const quiet = () => void load().catch(() => {});
    const stop = onBackInFront(quiet);
    const timer = setInterval(() => {
      if (ticketRef.current && ticketRef.current.status === 'resolved') return;
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      quiet();
    }, REFRESH_MS);
    return () => {
      stop();
      clearInterval(timer);
    };
  }, [load]);

  const send = async () => {
    if (!ticketId || !reply.trim() || uploading) return;
    setBusy(true);
    try {
      await replyTicket(ticketId, reply, files.map((f) => f.path));
      setReply('');
      setFiles([]);
      setAttaching(false);
      await load();
    } catch (e) {
      flash(e instanceof Error ? e.message : 'Could not send that');
    } finally {
      setBusy(false);
    }
  };

  const resolve = async () => {
    if (!ticketId) return;
    try {
      await resolveTicket(ticketId);
      flash('Marked as resolved');
      await load();
    } catch (e) {
      flash(e instanceof Error ? e.message : 'Could not update that');
    }
  };

  const reopen = async () => {
    if (!ticketId) return;
    setBusy(true);
    try {
      await reopenTicket(ticketId);
      flash('Reopened. We will reply within 24 hours.');
      await load();
    } catch (e) {
      flash(e instanceof Error ? e.message : 'Could not reopen that');
    } finally {
      setBusy(false);
    }
  };

  // No badge until the ticket has loaded, so it never flashes a status it doesn't have.
  const s = ticket ? (STATUS[ticket.status] ?? STATUS.waiting!) : null;
  const number = ticket ? ticketNumber(ticket) : null;
  const task = ticket ? linkedTask(ticket) : null;
  const left = ticket ? reopenDaysLeft(ticket) : null;
  const open = ticket && ticket.status !== 'resolved';

  const header = ticket ? (
    <View>
      <RNText accessibilityRole="header" style={tx('800', 18, t.colors.ink, { letterSpacing: -0.3 })} numberOfLines={2}>
        {number ? `Ticket ${number}` : 'Your conversation'}
      </RNText>
      <RNText style={tx('400', 12, t.colors.muted, { marginTop: 4 })}>
        {categoryLabel(ticket.category)} · {timeAgo(ticket.created_at)}
      </RNText>
      {task ? (
        <Pressable
          onPress={() => go('taskDetail', { taskId: task.id })}
          accessibilityRole="button"
          accessibilityLabel={`Open task ${task.title}`}
          style={({ pressed }) => ({ marginTop: 12, flexDirection: 'row', alignItems: 'center', gap: 10, padding: 12, borderRadius: 12, borderWidth: 1, borderColor: t.colors.line, backgroundColor: t.colors.surface, opacity: pressed ? 0.8 : 1 })}
        >
          <Icon name="list" size={16} color={t.colors.accentDeep} />
          <View style={{ flex: 1 }}>
            <RNText style={tx('600', 11, t.colors.muted)}>About this task</RNText>
            <RNText style={tx('700', 14, t.colors.ink, { marginTop: 2 })} numberOfLines={1}>{task.title}</RNText>
          </View>
          <Icon name="chevronRight" size={16} color={t.colors.muted} />
        </Pressable>
      ) : null}
      <Steps ticket={ticket} />
      {open ? <RNText style={tx('400', 12, t.colors.muted, { marginTop: 12, textAlign: 'center' })}>{REPLY_PROMISE}</RNText> : null}
    </View>
  ) : null;

  return (
    <Screen padded={false}>
      <KeyboardAvoidingView style={{ flex: 1 }} behavior="padding">
        <TopBar title={number ? `Ticket ${number}` : 'Your conversation'} onBack={back} right={s ? <Badge label={s.label} tone={s.tone} /> : undefined} />
        <KeyboardScrollView
          style={{ flex: 1 }}
          contentContainerStyle={{ paddingHorizontal: 20, paddingBottom: 16, ...(desktop ? { maxWidth: 760, width: '100%', alignSelf: 'center' } : null) }}
        >
          {failed && !ticket ? <LoadFailed title="Couldn’t load this conversation" onRetry={() => void load().catch(() => setFailed(true))} style={{ paddingVertical: 24 }} /> : null}
          {header}
          {messages === null ? (
            <Shimmer height={80} style={{ marginTop: 12 }} />
          ) : (
            messages.map((m, i) => {
              const mine = !m.from_staff;
              const photos = attachmentsOf((m as { attachments?: unknown }).attachments);
              return (
                <FadeIn key={m.id} duration={260} delay={Math.min(i, 6) * 30}>
                  <View
                    style={{
                      alignSelf: mine ? 'flex-end' : 'flex-start',
                      maxWidth: '85%',
                      marginTop: 10,
                      backgroundColor: mine ? t.colors.accentSoft : t.colors.surface,
                      borderWidth: 1,
                      borderColor: mine ? t.colors.accentBorder : t.colors.line,
                      borderRadius: 14,
                      padding: 12,
                    }}
                  >
                    <RNText style={tx('700', 11, t.colors.accentDeep)}>{mine ? 'You' : 'TaskDrop support'}</RNText>
                    <RNText style={tx('400', 14, t.colors.ink, { marginTop: 4, lineHeight: 20 })}>{m.body}</RNText>
                    <Photos paths={photos} />
                    <RNText style={tx('400', 10, t.colors.muted, { marginTop: 6 })}>{timeAgo(m.created_at)}</RNText>
                  </View>
                </FadeIn>
              );
            })
          )}
          {ticket && ticket.status === 'resolved' ? (
            <>
              <RatingCard ticket={ticket} onRated={() => void load().catch(() => {})} />
              {canReopen(ticket) ? (
                <View style={{ marginTop: 16, alignItems: 'center' }}>
                  <PrimaryButton label="Reopen this ticket" tone="quiet" onPress={() => void reopen()} busy={busy} />
                  <RNText style={tx('400', 12, t.colors.muted, { marginTop: 8 })}>
                    Still not sorted? You can reopen it for {left === 0 ? 'one more day' : `${left} more day${left === 1 ? '' : 's'}`}.
                  </RNText>
                </View>
              ) : (
                <RNText style={tx('400', 12, t.colors.muted, { marginTop: 16, textAlign: 'center' })}>
                  This ticket can no longer be reopened. Contact support to start a new one.
                </RNText>
              )}
            </>
          ) : null}
        </KeyboardScrollView>
        {open ? (
          <KeyboardSafe style={{ paddingHorizontal: 20, paddingBottom: 14, paddingTop: 8, borderTopWidth: 1, borderTopColor: t.colors.line }}>
            {attaching ? <FeedbackAttach files={files} onChange={setFiles} onBusy={setUploading} photosOnly /> : null}
            <View style={{ flexDirection: 'row', alignItems: 'flex-end', gap: 8, marginTop: attaching ? 10 : 0 }}>
              <Pressable
                onPress={() => setAttaching((v) => !v)}
                accessibilityRole="button"
                accessibilityLabel="Add photos"
                style={{ width: 42, height: 42, borderRadius: 999, backgroundColor: t.colors.surface2, alignItems: 'center', justifyContent: 'center' }}
              >
                <Icon name="camera" size={18} color={t.colors.ink} />
              </Pressable>
              <TextInput
                value={reply}
                onChangeText={setReply}
                placeholder="Write a reply"
                placeholderTextColor={t.colors.muted}
                multiline
                style={tx('400', 14, t.colors.ink, {
                  flex: 1,
                  maxHeight: 110,
                  backgroundColor: t.colors.surface2,
                  borderRadius: 12,
                  paddingHorizontal: 12,
                  paddingVertical: 10,
                  borderWidth: 1,
                  borderColor: t.colors.line,
                })}
              />
              <Pressable
                onPress={() => void send()}
                disabled={busy || uploading || !reply.trim()}
                accessibilityRole="button"
                accessibilityLabel="Send reply"
                style={{ width: 42, height: 42, borderRadius: 999, backgroundColor: reply.trim() ? t.colors.accent : t.colors.surface2, alignItems: 'center', justifyContent: 'center' }}
              >
                <Icon name="send" size={18} color={reply.trim() ? t.colors.onAccent : t.colors.muted} />
              </Pressable>
            </View>
            <Pressable onPress={() => void resolve()} style={{ alignSelf: 'center', marginTop: 10 }} accessibilityRole="button">
              <RNText style={tx('700', 13, t.colors.accentDeep)}>Mark as resolved</RNText>
            </Pressable>
          </KeyboardSafe>
        ) : null}
      </KeyboardAvoidingView>
    </Screen>
  );
}
