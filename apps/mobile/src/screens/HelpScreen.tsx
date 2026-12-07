import { useCallback, useEffect, useState } from 'react';
import { View, Text as RNText, Pressable, Linking } from 'react-native';
import { Screen } from '../components/ui';
import { Icon, type IconName } from '../components/Icon';
import { Badge, LoadFailed, PrimaryButton, Shimmer, TopBar, timeAgo } from '../components/kit';
import { bugReportsOn, showBugReport } from '../lib/monitoring';
import { tx } from '../components/primitives';
import { useTheme } from '../providers/ThemeProvider';
import { useLayout } from '../lib/layout';
import { useNav } from '../providers/NavProvider';
import { ActionBar, FormPage, FormSection } from '../components/FormPage';
import { HelpCentre } from '../components/HelpCentre';
import { categoryLabel, REPLY_PROMISE, ticketNumber } from '../lib/supportTicket';
import { listTickets, type Ticket } from '../data/extras';

const STATUS: Record<string, { label: string; tone: 'gold' | 'accent' | 'neutral' }> = {
  waiting: { label: 'Waiting for support', tone: 'gold' },
  answered: { label: 'Support replied', tone: 'accent' },
  resolved: { label: 'Resolved', tone: 'neutral' },
};

/**
 * Help & support: a safety line first, then search and articles, then a way to
 * write to the team (ContactScreen) and the conversations already open.
 * Replies from the team arrive as a notification and in the ticket
 * (reply_support_ticket, from an admin account).
 */
export function HelpScreen() {
  const t = useTheme();
  // Desktop: the help centre is a form card (FormPage) with the help links beside it, the conversations in two columns under the contact bar.
  const { desktop, columns } = useLayout();
  const { back, go } = useNav();
  const [tickets, setTickets] = useState<Ticket[] | null>(null);
  const [more, setMore] = useState(false);
  const [failed, setFailed] = useState(false);

  const load = useCallback(async () => {
    setTickets(await listTickets());
    setFailed(false);
  }, []);
  const loadOrFail = useCallback(
    () =>
      load().catch(() => {
        setFailed(true);
        setTickets((prev) => prev ?? []);
      }),
    [load],
  );
  useEffect(() => {
    void loadOrFail();
  }, [loadOrFail]);

  const open = (tickets ?? []).filter((x) => x.status !== 'resolved');
  const done = (tickets ?? []).filter((x) => x.status === 'resolved');

  const groupStyle = { borderRadius: 14, borderWidth: 1, borderColor: t.colors.line, backgroundColor: t.colors.surface, overflow: 'hidden' } as const;
  // B21: signed-in help opens the in-app ticket (the task can be attached there), never the signed-out Support page.
  const contactButton = (
    <View>
      <PrimaryButton label="Ask us in the app" onPress={() => go('contact')} style={{ marginTop: desktop ? 0 : 10 }} />
      <RNText style={tx('400', 12, t.colors.muted, { textAlign: 'center', marginTop: 8 })}>Opens a chat with our team, with your task attached.</RNText>
    </View>
  );

  // Safety first: the one line that matters most if someone is in trouble.
  const safety = (
    <View style={{ padding: 14, borderRadius: 14, borderWidth: 1, borderColor: t.colors.signalDeep, backgroundColor: t.colors.signalSoft }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
        <Icon name="shield" size={18} color={t.colors.signalDeep} />
        <RNText style={tx('800', 14, t.colors.ink)}>In danger right now?</RNText>
      </View>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 16, marginTop: 8 }}>
        <Pressable onPress={() => void Linking.openURL('tel:112').catch(() => {})} accessibilityRole="link" accessibilityLabel="Call 112" hitSlop={8}>
          <RNText style={tx('800', 15, t.colors.signalDeep)}>Call 112</RNText>
        </Pressable>
        <Pressable onPress={() => go('contact', { topic: 'safety' })} accessibilityRole="button" hitSlop={8}>
          <RNText style={tx('700', 13, t.colors.signalDeep)}>Report a safety problem ›</RNText>
        </Pressable>
      </View>
    </View>
  );

  const centre = (
    <>
      {desktop ? null : <RNText accessibilityRole="header" style={tx('800', 20, t.colors.ink, { letterSpacing: -0.4, marginBottom: 12 })}>How can we help?</RNText>}
      {safety}
      <View style={{ marginTop: 16 }}>
        <HelpCentre onOpen={(a) => go('helpArticle', { articleId: a.id })} />
      </View>
      <RNText style={tx('400', 12, t.colors.muted, { marginTop: 18 })}>Can’t find it? {REPLY_PROMISE}</RNText>
      {desktop ? null : contactButton}
    </>
  );
  const links = (
    <>
      <RNText style={tx('700', 11, t.colors.muted, { letterSpacing: 1.2, marginBottom: 8, marginTop: desktop ? 0 : 24 })}>MORE WAYS TO HELP</RNText>
      <View style={groupStyle}>
        <LinkRow icon="card" label="How fees work" sub="What TaskDrop takes, and when" onPress={() => go('pricing')} />
        <LinkRow icon="sparkle" label="How TaskDrop works" sub="A short animated tour" onPress={() => go('intro', { replay: true })} divider />
        <LinkRow icon="send" label="Ideas and feedback" sub="Suggest a feature, or vote" onPress={() => go('ideas')} divider />
        <LinkRow icon="dots" label="More" sub={more ? 'Legal pages and reports' : 'Legal pages, bugs, takedowns'} onPress={() => setMore((v) => !v)} divider expanded={more} />
        {more ? (
          <View style={{ backgroundColor: t.colors.surface2 }}>
            <LinkRow icon="flag" label="Copyright and takedowns" onPress={() => go('copyright')} />
            <LinkRow icon="lock" label="Security reports and contact" onPress={() => go('support')} divider />
            {bugReportsOn() ? <LinkRow icon="help" label="Report a bug" onPress={showBugReport} divider /> : null}
            <LinkRow icon="file" label="Terms of Service" onPress={() => go('terms')} divider />
            <LinkRow icon="shield" label="Privacy Policy" onPress={() => go('privacy')} divider />
            <LinkRow icon="card" label="Cancellation and Refunds" onPress={() => go('refunds')} divider />
            <LinkRow icon="send" label="Shipping and Delivery" onPress={() => go('shipping')} divider />
            <LinkRow icon="help" label="Contact Us" onPress={() => go('contact-us')} divider />
          </View>
        ) : null}
      </View>
    </>
  );
  const convos = (
    <>
      {desktop ? null : <RNText style={tx('800', 16, t.colors.ink, { marginTop: 28 })}>Your conversations</RNText>}
      {tickets === null ? (
        <Shimmer height={64} style={{ marginTop: 12 }} />
      ) : tickets.length === 0 && failed ? (
        <LoadFailed title="Couldn’t load your conversations" onRetry={() => void loadOrFail()} style={{ paddingVertical: 24 }} />
      ) : tickets.length === 0 ? (
        <RNText style={tx('400', 13, t.colors.muted, { marginTop: 8 })}>Nothing yet. Your messages to the team show up here.</RNText>
      ) : (
        <>
          {open.length ? <RNText style={tx('600', 12, t.colors.muted, { marginTop: 12 })}>In progress ({open.length})</RNText> : null}
          <TicketList rows={open} cols={desktop ? Math.min(2, columns) : 1} onOpen={(id) => go('ticket', { ticketId: id })} />
          {done.length ? <RNText style={tx('600', 12, t.colors.muted, { marginTop: 16 })}>Resolved ({done.length})</RNText> : null}
          <TicketList rows={done} cols={desktop ? Math.min(2, columns) : 1} onOpen={(id) => go('ticket', { ticketId: id })} />
        </>
      )}
    </>
  );

  return (
    <Screen padded={false}>
      <TopBar title="Help & support" onBack={back} />
      <FormPage
        scrollProps={{ style: { flex: 1 }, contentContainerStyle: { paddingHorizontal: 20, paddingBottom: 28 }, keyboardShouldPersistTaps: 'handled' }}
        aside={links}
        // Wider than a form: this is a list to read, with conversations side by side.
        formWidth={640}
        actions={
          desktop ? (
            <>
              <ActionBar>{contactButton}</ActionBar>
              <FormSection title="Your conversations">{convos}</FormSection>
            </>
          ) : undefined
        }
      >
        {desktop ? (
          <FormSection first title="How can we help?">
            {centre}
          </FormSection>
        ) : (
          <>
            {centre}
            {links}
            {convos}
          </>
        )}
      </FormPage>
    </Screen>
  );
}

/** One row in the help list: icon, a short name, at most one line under it. */
function LinkRow({ icon, label, sub, onPress, divider, expanded }: { icon: IconName; label: string; sub?: string; onPress: () => void; divider?: boolean; expanded?: boolean }) {
  const t = useTheme();
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityState={expanded === undefined ? undefined : { expanded }}
      style={({ pressed }) => ({
        paddingVertical: 13,
        paddingHorizontal: 14,
        flexDirection: 'row',
        alignItems: 'center',
        gap: 12,
        borderTopWidth: divider ? 1 : 0,
        borderTopColor: t.colors.line,
        opacity: pressed ? 0.8 : 1,
      })}
    >
      <Icon name={icon} size={18} color={t.colors.accentDeep} />
      <View style={{ flex: 1 }}>
        <RNText style={tx('700', 14, t.colors.ink)} numberOfLines={1}>{label}</RNText>
        {sub ? <RNText style={tx('400', 12, t.colors.muted, { marginTop: 2 })} numberOfLines={1}>{sub}</RNText> : null}
      </View>
      <View style={expanded ? { transform: [{ rotate: '90deg' }] } : undefined}>
        <Icon name="chevronRight" size={16} color={t.colors.muted} />
      </View>
    </Pressable>
  );
}

/** Support conversations in a column, or two or three side by side on a wide desktop. */
function TicketList({ rows, cols, onOpen }: { rows: Ticket[]; cols: number; onOpen: (id: string) => void }) {
  if (cols < 2) return <>{rows.map((x) => <TicketRow key={x.id} ticket={x} onPress={() => onOpen(x.id)} />)}</>;
  return (
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', marginHorizontal: -5 }}>
      {rows.map((x) => (
        <View key={x.id} style={{ width: `${100 / cols}%`, paddingHorizontal: 5 }}>
          <TicketRow ticket={x} onPress={() => onOpen(x.id)} />
        </View>
      ))}
    </View>
  );
}

function TicketRow({ ticket, onPress }: { ticket: Ticket; onPress: () => void }) {
  const t = useTheme();
  const s = STATUS[ticket.status] ?? STATUS.waiting!;
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      style={({ pressed }) => ({
        marginTop: 10,
        padding: 13,
        borderRadius: 12,
        borderWidth: 1,
        borderColor: t.colors.line,
        backgroundColor: t.colors.surface,
        opacity: pressed ? 0.8 : 1,
      })}
    >
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
        <RNText style={tx('600', 13, t.colors.ink, { flex: 1 })} numberOfLines={1}>{ticket.subject}</RNText>
        <Badge label={s.label} tone={s.tone} />
      </View>
      <RNText style={tx('400', 11, t.colors.muted, { marginTop: 5 })}>
        {ticketNumber(ticket) ? `${ticketNumber(ticket)} · ` : ''}{categoryLabel(ticket.category)} · updated {timeAgo(ticket.updated_at)}
      </RNText>
    </Pressable>
  );
}
