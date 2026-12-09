import { useEffect, useState } from 'react';
import { View, Text as RNText, ScrollView } from 'react-native';
import { Screen } from '../components/ui';
import { Icon, type IconName } from '../components/Icon';
import { TopBar } from '../components/kit';
import { tx } from '../components/primitives';
import { useTheme } from '../providers/ThemeProvider';
import { useNav } from '../providers/NavProvider';
import { useMode } from '../providers/ModeProvider';
import { platformFees, type Fees } from '../data/extras';
import { TIMING } from '@taskdrop/rules';

/**
 * How fees work, in plain words and from the live settings. There is one way
 * to use TaskDrop and it costs nothing until money moves; this page says what
 * is taken when it does, for whichever side the person is on.
 */
export function PricingScreen() {
  const t = useTheme();
  const { back } = useNav();
  const { mode } = useMode();
  const [fees, setFees] = useState<Fees | null>(null);

  useEffect(() => {
    void platformFees().then(setFees);
  }, []);

  const pct = (n: number) => `${Math.round(n * 1000) / 10}%`;
  const worker = mode === 'worker';

  const rows: { icon: IconName; title: string; body: string; highlight?: boolean }[] = fees
    ? [
        {
          icon: 'briefcase',
          title: `${pct(fees.posterFee)} when you hire`,
          body: 'Added on top of the offer you accept, and paid together with it. Nothing is charged for posting.',
          highlight: !worker,
        },
        {
          icon: 'wallet',
          title: `${pct(fees.commission)} when you earn`,
          body: 'Taken from the task’s price when the customer releases payment. Making offers is always free.',
          highlight: worker,
        },
        {
          icon: 'lock',
          title: 'Safe payment on every task',
          body: 'TaskDrop holds the customer’s money until they approve the work, then the worker’s share is released.',
        },
        {
          icon: 'send',
          title: worker ? 'TaskDrop sends it to your UPI or bank' : 'TaskDrop sends the worker’s share',
          body: `When the customer approves the work, or does not answer within ${TIMING.REVIEW_WINDOW_DAYS} days. Usually within one working day after that.`,
        },
        {
          icon: 'close',
          title: `${pct(fees.cancelFine ?? 0.05)} if you cancel after work starts`,
          body: `Paid to the worker for the time they already put in; the rest of what was paid goes back to the card or UPI it came from. Cancelling before work starts, or when the worker is late, costs nothing.`,
        },
      ]
    : [];

  return (
    <Screen padded={false}>
      <TopBar title="How fees work" onBack={back} />
      <ScrollView style={{ flex: 1 }} contentContainerStyle={{ paddingHorizontal: 20, paddingBottom: 28 }}>
        <RNText style={tx('400', 14, t.colors.muted, { lineHeight: 21 })}>
          TaskDrop is free to join and free to use. You only pay when money moves.
        </RNText>
        <View style={{ gap: 10, marginTop: 16 }}>
          {rows.map((r) => (
            <View
              key={r.title}
              style={{
                flexDirection: 'row',
                gap: 12,
                backgroundColor: r.highlight ? t.colors.accentSoft : t.colors.surface,
                borderWidth: 1,
                borderColor: r.highlight ? t.colors.accentBorder : t.colors.line,
                borderRadius: 14,
                padding: 14,
              }}
            >
              <View style={{ width: 36, height: 36, borderRadius: 10, backgroundColor: t.colors.surface2, alignItems: 'center', justifyContent: 'center' }}>
                <Icon name={r.icon} size={18} color={t.colors.accentDeep} />
              </View>
              <View style={{ flex: 1 }}>
                <RNText style={tx('800', 15, t.colors.ink)}>{r.title}</RNText>
                <RNText style={tx('400', 13, t.colors.muted, { marginTop: 4, lineHeight: 19 })}>{r.body}</RNText>
              </View>
            </View>
          ))}
        </View>
      </ScrollView>
    </Screen>
  );
}
