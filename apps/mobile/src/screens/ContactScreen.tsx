import { useEffect, useMemo, useRef, useState } from 'react';
import { View, Text as RNText, Pressable } from 'react-native';
import { Screen } from '../components/ui';
import { Icon } from '../components/Icon';
import { Field, PrimaryButton, Pill, TopBar } from '../components/kit';
import { FeedbackAttach } from '../components/FeedbackFiles';
import { ActionBar, FormPage, FormSection } from '../components/FormPage';
import { tx } from '../components/primitives';
import { useTheme } from '../providers/ThemeProvider';
import { useNav } from '../providers/NavProvider';
import { useAuth } from '../providers/AuthProvider';
import { useActions } from '../providers/AppStateProvider';
import { lengthHint } from '../lib/fieldHint';
import { openTicket, listSupportTasks, TICKET_CATEGORIES, type SupportTask, type TicketCategory } from '../data/extras';
import { suggestArticles } from '../lib/helpArticles';
import { REPLY_PROMISE, ticketNumber } from '../lib/supportTicket';
import type { FeedbackFile } from '../lib/media';

const TOPICS = new Set<string>(TICKET_CATEGORIES.map((c) => c.key));

/**
 * Contact support (support top-notch, Piece A). One page, in the order people think:
 * what is it about, is it about a task, what happened, photos. While they type,
 * up to three help articles that match show up. After sending, the new ticket opens.
 * Params: topic (a TicketCategory) and taskId / taskTitle, so a link from a task
 * or from the Wallet arrives with the choices already made.
 */
export function ContactScreen() {
  const t = useTheme();
  const { back, go, replace, params } = useNav();
  const { userId } = useAuth();
  const { flash, celebrate } = useActions();
  const paramTopic = typeof params.topic === 'string' && TOPICS.has(params.topic) ? (params.topic as TicketCategory) : null;
  const paramTask = typeof params.taskId === 'string' ? params.taskId : null;
  const paramTitle = typeof params.taskTitle === 'string' ? params.taskTitle : null;

  const [category, setCategory] = useState<TicketCategory | null>(paramTopic ?? (paramTask ? 'task' : null));
  const [taskId, setTaskId] = useState<string | null>(paramTask);
  const [tasks, setTasks] = useState<SupportTask[] | null>(null);
  const [body, setBody] = useState('');
  const [files, setFiles] = useState<FeedbackFile[]>([]);
  const [uploading, setUploading] = useState(false);
  const [busy, setBusy] = useState(false);
  // Taken on the tap itself: two taps in the same instant both still see busy=false.
  const sendingRef = useRef(false);

  useEffect(() => {
    if (!userId) return setTasks([]);
    let alive = true;
    void listSupportTasks(userId).then((r) => alive && setTasks(r)).catch(() => alive && setTasks([]));
    return () => {
      alive = false;
    };
  }, [userId]);

  // A task the screen was opened with stays in the list even when it is older than the recent ones.
  const choices = useMemo(() => {
    const list = tasks ?? [];
    if (paramTask && !list.some((x) => x.id === paramTask)) {
      return [{ id: paramTask, title: paramTitle || 'This task', role: 'posted' as const, at: '' }, ...list];
    }
    return list;
  }, [tasks, paramTask, paramTitle]);

  const suggestions = useMemo(() => (body.trim().length >= 8 ? suggestArticles(body) : []), [body]);
  const ready = category !== null && body.trim().length >= 5 && !uploading;

  const send = async () => {
    if (!category || sendingRef.current) return;
    sendingRef.current = true;
    setBusy(true);
    try {
      const ticket = await openTicket(category, body, 'help', { taskId, attachments: files.map((f) => f.path) });
      const n = ticketNumber(ticket);
      celebrate(`Sent.${n ? ` Ticket ${n}.` : ''} ${REPLY_PROMISE} We will notify you.`);
      replace('ticket', { ticketId: ticket.id });
    } catch (e) {
      flash(e instanceof Error ? e.message : 'Could not send that');
    } finally {
      sendingRef.current = false;
      setBusy(false);
    }
  };

  const label = (text: string, first?: boolean) => (
    <RNText style={tx('700', 13, t.colors.ink, { marginTop: first ? 0 : 22 })}>{text}</RNText>
  );

  const form = (
    <>
      <RNText accessibilityRole="header" style={tx('800', 20, t.colors.ink, { letterSpacing: -0.4 })}>Contact support</RNText>
      <RNText style={tx('400', 13, t.colors.muted, { marginTop: 4, lineHeight: 19 })}>{REPLY_PROMISE} We will notify you.</RNText>

      {label('1. What is it about?')}
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 8 }}>
        {TICKET_CATEGORIES.map((c) => (
          <Pill key={c.key} label={c.label} active={category === c.key} onPress={() => setCategory(c.key)} />
        ))}
      </View>

      {label('2. Is this about a task?')}
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 8 }}>
        <Pill label="Not about a task" active={taskId === null} onPress={() => setTaskId(null)} />
        {choices.map((x) => (
          <Pill key={x.id} label={x.title.length > 28 ? `${x.title.slice(0, 27)}…` : x.title} active={taskId === x.id} onPress={() => setTaskId(x.id)} />
        ))}
      </View>
      {tasks === null ? <RNText style={tx('400', 12, t.colors.muted, { marginTop: 8 })}>Loading your recent tasks…</RNText> : null}
      {tasks !== null && choices.length > 0 ? (
        <RNText style={tx('400', 12, t.colors.muted, { marginTop: 8 })}>Your recent tasks, posted and worked on.</RNText>
      ) : null}

      {label('3. What happened?')}
      <Field
        style={{ marginTop: 8 }}
        value={body}
        onChangeText={setBody}
        multiline
        maxLength={4000}
        placeholder="Tell us what happened"
        hint={lengthHint(body, 5, 'your message') ?? 'Include the amount if it is about a payment.'}
      />

      {suggestions.length ? (
        <View style={{ marginTop: 14, padding: 12, borderRadius: 12, borderWidth: 1, borderColor: t.colors.accentBorder, backgroundColor: t.colors.accentSoft }}>
          <RNText style={tx('700', 12, t.colors.accentDeep)}>These might help</RNText>
          {suggestions.map((a) => (
            <Pressable key={a.id} onPress={() => go('helpArticle', { articleId: a.id })} accessibilityRole="link" style={{ flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 8 }}>
              <Icon name="help" size={14} color={t.colors.accentDeep} />
              <RNText style={tx('600', 13, t.colors.ink, { flex: 1 })}>{a.title}</RNText>
              <Icon name="chevronRight" size={14} color={t.colors.muted} />
            </Pressable>
          ))}
        </View>
      ) : null}

      {label('4. Photos')}
      <FeedbackAttach files={files} onChange={setFiles} onBusy={setUploading} photosOnly note="Only our support team sees them." />
    </>
  );

  const sendButton = (
    <PrimaryButton label="Send" onPress={() => void send()} busy={busy} disabled={!ready} style={{ marginTop: 22 }} />
  );

  return (
    <Screen padded={false}>
      <TopBar title="Contact support" onBack={back} />
      <FormPage
        scrollProps={{ style: { flex: 1 }, contentContainerStyle: { paddingHorizontal: 20, paddingBottom: 28 }, keyboardShouldPersistTaps: 'handled' }}
        actions={<ActionBar>{sendButton}</ActionBar>}
      >
        <FormSection first>{form}</FormSection>
      </FormPage>
    </Screen>
  );
}
