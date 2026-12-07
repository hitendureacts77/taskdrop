import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { View, Text as RNText, Switch } from 'react-native';
import { Chip, Screen, cardSurface } from '../components/ui';
import { Icon } from '../components/Icon';
import { LoadFailed, Shimmer, TopBar } from '../components/kit';
import { tx } from '../components/primitives';
import { Drop } from '../components/Ripples';
import { PersonTheme, useTheme } from '../providers/ThemeProvider';
import { useNav } from '../providers/NavProvider';
import { useApp } from '../providers/AppStateProvider';
import { useAuth } from '../providers/AuthProvider';
import { GuestScreen } from '../components/GuestBits';
import {
  getNotificationSettings,
  setNotificationSettings,
  type NotificationSettings,
  type NotificationSettingsChange,
} from '../data/extras';
import { messageOf } from '../lib/errors';
import { useLayout } from '../lib/layout';

type PushKey = 'offers' | 'messages' | 'updates';

const PUSH_ROWS: { key: PushKey; title: string; note?: string }[] = [
  { key: 'offers', title: 'Offers on your tasks' },
  { key: 'messages', title: 'Messages and questions', note: 'At most one per task every 10 min' },
  { key: 'updates', title: 'Task updates', note: 'Started, work sent, late, cancelled' },
];

const PER_DAY = [1, 3, 5] as const;

/** "Paused until 5 Dec, 9:30 am". */
function untilText(iso: string): string {
  const d = new Date(iso);
  return `Paused until ${d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })}, ${d
    .toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' })
    .toLowerCase()}`;
}

/**
 * What reaches the phone (review fix B12) and the worker's task alerts (I13). The server decides: every push
 * checks these switches (migration 322) and only the important kinds are sent at all (336). The bell list does not
 * follow the switches. Money and safety cannot be switched off. The old "Tips and ideas" switch is gone from here
 * because nothing follows it now; the server still takes the field from installed apps.
 */
export function NotificationSettingsScreen() {
  const t = useTheme();
  const { back } = useNav();
  const { guest } = useAuth();
  const { flash } = useApp();
  // Desktop: the cards fill the page column, so they line up with the page title.
  const { desktop: desk } = useLayout();
  const [s, setS] = useState<NotificationSettings | null>(null);
  const [failed, setFailed] = useState(false);

  const load = useCallback(async () => {
    try {
      setS(await getNotificationSettings());
      setFailed(false);
    } catch {
      setFailed(true);
    }
  }, []);

  useEffect(() => {
    if (!guest) void load();
  }, [load, guest]);

  /** Shows the change at once, saves it, and puts it back if saving fails. */
  const change = async (next: NotificationSettings, ask: NotificationSettingsChange) => {
    const before = s;
    setS(next);
    try {
      setS(await setNotificationSettings(ask));
    } catch (e) {
      setS(before);
      flash(messageOf(e, 'Could not change that'));
    }
  };

  if (guest) {
    return (
      <GuestScreen
        title="Notification settings"
        reason="chat"
        icon="bell"
        heading="Settings need an account"
        body="Choose what reaches your phone once your account is made."
      />
    );
  }

  const cap = (text: string, style?: object) => (
    <RNText style={tx('800', 11, t.colors.muted, { letterSpacing: 1.3, textTransform: 'uppercase', ...style })}>{text}</RNText>
  );
  const row = (first: boolean, title: string, note: string | undefined, right: ReactNode) => (
    <View
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        gap: 12,
        paddingHorizontal: 16,
        paddingVertical: 13,
        borderTopWidth: first ? 0 : 1,
        borderTopColor: t.colors.line,
      }}
    >
      <View style={{ flex: 1 }}>
        <RNText style={tx('700', 14, t.colors.ink)}>{title}</RNText>
        {note ? <RNText style={tx('400', 12, t.colors.muted, { marginTop: 2 })}>{note}</RNText> : null}
      </View>
      {right}
    </View>
  );

  let body: ReactNode;
  if (!s) {
    body = failed ? <LoadFailed onRetry={() => void load()} /> : [0, 1].map((i) => <Shimmer key={i} height={180} style={{ marginTop: 14 }} />);
  } else {
    const a = s.alerts;
    body = (
      <>
        {cap('What reaches your phone', { marginTop: 8 })}
        <View style={{ ...cardSurface(t, 16), marginTop: 10, overflow: 'hidden' }}>
          {PUSH_ROWS.map((r, i) =>
            row(
              i === 0,
              r.title,
              r.note,
              <Switch
                key={r.key}
                value={s[r.key]}
                onValueChange={(v) => void change({ ...s, [r.key]: v }, { [r.key]: v })}
                trackColor={{ true: t.colors.accent, false: t.colors.line }}
                thumbColor={t.colors.surface}
                accessibilityLabel={r.title}
              />,
            ),
          )}
          {row(
            false,
            'Money and safety',
            'Payments, refunds, reports',
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }} accessibilityLabel="Always on">
              <Icon name="lock" size={14} color={t.colors.muted} />
              <RNText style={tx('600', 12, t.colors.muted)}>Always on</RNText>
            </View>,
          )}
        </View>

        <View style={{ marginTop: 22 }}>
          {cap('Task alerts · Earn')}
          <RNText style={tx('400', 12, t.colors.muted, { marginTop: 6 })}>What one looks like:</RNText>
          {/* The lock-screen preview keeps the brand jade whatever the mode. */}
          <PersonTheme role="poster">
            <AlertPreview />
          </PersonTheme>
          <PersonTheme role="worker">
            <TaskAlertsCard
              s={s}
              onSwitch={(v) => void change({ ...s, alerts: { ...a, on: v } }, { alertsOn: v })}
              onPerDay={(n) => void change({ ...s, alerts: { ...a, per_day: n } }, { alertsPerDay: n })}
              onPause={(days) =>
                void change(
                  { ...s, alerts: { ...a, paused_until: days ? new Date(Date.now() + days * 86400000).toISOString() : null } },
                  { pauseDays: days },
                )
              }
            />
          </PersonTheme>
        </View>
      </>
    );
  }

  return (
    <Screen scroll padded={false} onRefresh={() => void load()}>
      <TopBar title="Notification settings" onBack={back} />
      <View style={{ paddingHorizontal: 20, paddingBottom: 30, width: '100%', maxWidth: desk ? undefined : 640, alignSelf: 'center' }}>{body}</View>
    </Screen>
  );
}

function AlertPreview() {
  const t = useTheme();
  return (
    <View
      accessibilityLabel="Example alert: New task near you. Fix a leaking kitchen tap, 2 km away. Open it to send your offer."
      style={{ ...cardSurface(t, 20), marginTop: 8, padding: 12, flexDirection: 'row', gap: 10, alignItems: 'flex-start' }}
    >
      <View style={{ width: 38, height: 38, borderRadius: 10, backgroundColor: t.colors.accentDeep, alignItems: 'center', justifyContent: 'center' }}>
        <Drop size={22} fill={t.colors.onBtn} tick={t.colors.accentDeep} />
      </View>
      <View style={{ flex: 1 }}>
        <View style={{ flexDirection: 'row' }}>
          <RNText style={tx('500', 11, t.colors.muted, { flex: 1 })}>TaskDrop</RNText>
          <RNText style={tx('500', 11, t.colors.muted)}>now</RNText>
        </View>
        <RNText style={tx('700', 13, t.colors.ink, { marginTop: 1 })}>New task near you</RNText>
        <RNText style={tx('400', 13, t.colors.text, { marginTop: 1, lineHeight: 18 })}>
          Fix a leaking kitchen tap, 2 km away. Open it to send your offer.
        </RNText>
      </View>
    </View>
  );
}

function TaskAlertsCard({
  s,
  onSwitch,
  onPerDay,
  onPause,
}: {
  s: NotificationSettings;
  onSwitch: (on: boolean) => void;
  onPerDay: (n: 1 | 3 | 5) => void;
  onPause: (days: 0 | 1 | 7) => void;
}) {
  const t = useTheme();
  const a = s.alerts;
  const paused = a.paused_until && new Date(a.paused_until).getTime() > Date.now() ? a.paused_until : null;
  const line = (children: ReactNode) => (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 14 }}>{children}</View>
  );
  return (
    <View style={{ ...cardSurface(t, 16), marginTop: 12, padding: 16 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
        <RNText style={tx('700', 14, t.colors.ink, { flex: 1 })}>Tell me about new tasks</RNText>
        <Switch
          value={a.on}
          onValueChange={onSwitch}
          trackColor={{ true: t.colors.accent, false: t.colors.line }}
          thumbColor={t.colors.surface}
          accessibilityLabel="Tell me about new tasks"
        />
      </View>
      <RNText style={tx('400', 12, t.colors.muted, { marginTop: 4, lineHeight: 17 })}>
        Kinds of work you&apos;ve done, within 10 km, or online.
        {!a.on && !a.finished_task ? ' Off until you switch it on, or until you finish your first task.' : ''}
      </RNText>
      {!a.available ? (
        <RNText style={tx('600', 12, t.colors.signalDeep, { marginTop: 8 })}>
          Task alerts are paused for everyone right now. Your choices are kept.
        </RNText>
      ) : null}
      {line(
        <>
          <RNText style={tx('700', 13, t.colors.ink, { flex: 1 })}>How many a day</RNText>
          {[...PER_DAY].map((n) => (
            <Chip key={n} label={String(n)} active={a.per_day === n} onPress={() => onPerDay(n)} />
          ))}
        </>,
      )}
      {line(
        <>
          <Icon name="clock" size={16} color={t.colors.ink} />
          <RNText style={tx('700', 13, t.colors.ink, { flex: 1 })}>Quiet hours</RNText>
          <RNText style={tx('400', 13, t.colors.muted)}>10 pm to 8 am</RNText>
        </>,
      )}
      {line(
        <>
          <RNText style={tx('700', 13, t.colors.ink, { flex: 1 })}>{paused ? untilText(paused) : 'Pause for'}</RNText>
          {paused ? (
            <Chip label="Resume" onPress={() => onPause(0)} />
          ) : (
            <>
              <Chip label="1 day" onPress={() => onPause(1)} />
              <Chip label="7 days" onPress={() => onPause(7)} />
            </>
          )}
        </>,
      )}
    </View>
  );
}
