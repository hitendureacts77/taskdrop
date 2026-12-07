import { useEffect, useState } from 'react';
import { Pressable, Text as RNText, View } from 'react-native';
import { cardSurface } from './ui';
import { tx } from './primitives';
import { useTheme } from '../providers/ThemeProvider';
import { useNav, useFocusTick } from '../providers/NavProvider';
import { listMyAssignments, listMyBids } from '../data/api';
import { listNotifications } from '../data/extras';
import { workerRows } from '../lib/taskRows';
import { workerLists, type NoticeLite } from '../lib/offerResults';
import { workTabParams, type ResultChipKey, type WorkTabKey } from '../lib/workTabs';

/**
 * "My offers" on the worker's own Profile (plan 1.40 B): what came of the offers they sent, in three numbers, each
 * opening the right tab of My work. These counts live here and nowhere else on the screen. It reads what My work
 * reads (live offers and hires, the first page of past offers, and the bell for declines and invites).
 */

/** `more`: older offers are still on the server, so Not accepted reads "14+". */
type Counts = { received: number; waiting: number; notAccepted: number; more: boolean };

export function MyOffersCard({ userId, desk }: { userId: string; desk: boolean }) {
  const t = useTheme();
  const { go } = useNav();
  const focusTick = useFocusTick();
  const [counts, setCounts] = useState<Counts | null>(null);

  useEffect(() => {
    let alive = true;
    void Promise.all([
      listMyBids(userId, { part: 'active' }),
      listMyBids(userId, { part: 'past', limit: 30 }),
      listMyAssignments(userId, { part: 'active' }),
      listNotifications(50).catch(() => [] as NoticeLite[]),
    ])
      .then(([live, past, hires, bell]) => {
        if (!alive) return;
        const seen = new Set<string>();
        const bids = [...live, ...past].filter((b) => (seen.has(b.id) ? false : (seen.add(b.id), true)));
        const l = workerLists(workerRows(hires, bids), bell);
        setCounts({ received: l.received.length, waiting: l.sent.length, notAccepted: l.notAccepted.length, more: past.length >= 30 });
      })
      .catch(() => {
        if (alive) setCounts(null);
      });
    return () => {
      alive = false;
    };
  }, [userId, focusTick]);

  const cell = (label: string, n: number | null, tab: WorkTabKey, chip?: ResultChipKey, plus = '') => (
    <Pressable
      key={label}
      onPress={() => go('myTasks', workTabParams(tab, chip))}
      accessibilityRole="button"
      accessibilityLabel={n === null ? `${label}, open` : `${label}: ${n}${plus}, open`}
      style={({ pressed }) => ({ flex: 1, alignItems: 'center', paddingVertical: 8, borderRadius: 12, opacity: pressed ? 0.7 : 1 })}
    >
      <RNText style={tx('800', 22, n ? t.colors.accentDeep : t.colors.muted, { fontVariant: ['tabular-nums'] })}>{n === null ? '–' : `${n}${plus}`}</RNText>
      <RNText style={tx('600', 12, t.colors.muted, { marginTop: 2 })}>{label}</RNText>
    </Pressable>
  );

  return (
    <View style={{ ...cardSurface(t, 18), padding: desk ? 20 : 14, marginTop: desk ? 0 : 16 }}>
      <RNText style={tx('800', 15, t.colors.ink)}>My offers</RNText>
      <View style={{ flexDirection: 'row', marginTop: 6 }}>
        {cell('Received', counts?.received ?? null, 'results', 'received')}
        {cell('Waiting', counts?.waiting ?? null, 'sent')}
        {cell('Not accepted', counts?.notAccepted ?? null, 'results', 'notAccepted', counts?.more ? '+' : '')}
      </View>
    </View>
  );
}
