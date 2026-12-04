import { useEffect, useRef } from 'react';
import { ActivityIndicator, Animated, Keyboard, Modal, Pressable, ScrollView, Text as RNText, View } from 'react-native';
import { TIMING, posterEscrowCharge } from '@taskdrop/rules';
import { useTheme } from '../providers/ThemeProvider';
import { Icon } from './Icon';
import { tx } from './primitives';
import { formatINR } from './ui';
import { FeeBreakdown } from './FeeBreakdown';

/**
 * How the money works, for a layman (owner video notes, 4 Dec 2026, V05): four numbered steps that show
 * TaskDrop as the middleman. Every sentence is what the server does today:
 * - the customer pays when hiring and the money is held (Plan B: Razorpay holds it; wallet: locked in the task);
 * - the worker is paid only on approval, or automatically when the review window (3 days, TIMING) runs out;
 * - cancelling before the worker starts gives everything back; after the start the fine applies (hireFineNote,
 *   cancel_task in migration 195);
 * - a reported problem keeps the money held until TaskDrop's team decides (admin_resolve_dispute).
 * One component for every place a customer picks and pays: the hire dialog on the task page and the
 * "Pay for this task" screen (where hiring from the offers list, auto-hire and old unpaid hires all pay).
 */

/** "Ritika" from "Ritika Siddiqui"; an @handle or a one-word name stays as it is. */
export function firstName(name: string | null | undefined): string {
  const n = (name ?? '').trim();
  if (!n) return 'the worker';
  if (n.startsWith('@')) return n;
  return n.split(/\s+/)[0]!;
}

const cap = (s: string) => (s ? s.charAt(0).toUpperCase() + s.slice(1) : s);

export type MoneyFlowProps = {
  /** The worker's first name, or "the worker". */
  name: string;
  /** Plan B: paid by UPI or card and held by Razorpay. Wallet: taken from the TaskDrop wallet. */
  planB: boolean;
  /** hireFineNote(...) for this offer: what cancelling costs before and after the start. */
  fineNote: string;
};

/** The four steps, numbered, joined by a thin line. Step 1 (paying TaskDrop) is the one that stands out. */
export function MoneyFlowSteps({ name, planB, fineNote }: MoneyFlowProps) {
  const t = useTheme();
  const who = name;
  const Who = cap(name);
  const days = TIMING.REVIEW_WINDOW_DAYS;
  const steps: { title: string; body: string }[] = [
    {
      title: `You pay TaskDrop, not ${who}`,
      body: planB
        ? `Your money is held safely by Razorpay, our payment partner. ${Who} does not get it yet.`
        : `It is taken from your wallet and held for this task. ${Who} does not get it yet.`,
    },
    { title: `${Who} does the work`, body: 'Phone numbers are shared once the work starts.' },
    {
      title: 'You check and approve',
      body: `Only then is ${who} paid. If you neither approve nor report a problem within ${days} days of the work being sent, it is approved automatically.`,
    },
    {
      title: 'Not going ahead? You get it back',
      // One short line per case (before the start, after it, work not right), so it reads at a glance.
      body: `${fineNote.replace('. Once ', '.\nOnce ')}\nIf the work is not right, report a problem: the money stays held until TaskDrop decides.`,
    },
  ];
  return (
    <View accessibilityRole="list" accessibilityLabel="How paying works">
      {steps.map((s, i) => {
        const first = i === 0;
        const last = i === steps.length - 1;
        return (
          <View key={s.title} accessible accessibilityLabel={`Step ${i + 1}. ${s.title}. ${s.body}`} style={{ flexDirection: 'row', gap: 12 }}>
            <View style={{ alignItems: 'center', width: 26 }}>
              <View
                style={{
                  width: 26,
                  height: 26,
                  borderRadius: 13,
                  alignItems: 'center',
                  justifyContent: 'center',
                  backgroundColor: first ? t.colors.btn : t.colors.accentSoft,
                  borderWidth: first ? 0 : 1,
                  borderColor: t.colors.accentBorder,
                }}
              >
                <RNText style={tx('800', 12.5, first ? t.colors.onBtn : t.colors.accentDeep, { fontVariant: ['tabular-nums'] })}>{i + 1}</RNText>
              </View>
              {last ? null : <View style={{ width: 2, flex: 1, minHeight: 10, backgroundColor: t.colors.accentBorder, marginVertical: 3, borderRadius: 1 }} />}
            </View>
            <View style={{ flex: 1, paddingBottom: last ? 0 : 14, paddingTop: 3 }}>
              <RNText style={tx('800', 14, t.colors.ink, { lineHeight: 19 })}>{s.title}</RNText>
              <RNText style={tx('400', 12.5, t.colors.muted, { marginTop: 3, lineHeight: 18 })}>{s.body}</RNText>
            </View>
          </View>
        );
      })}
    </View>
  );
}

/**
 * The hire question on the task page: "Hire Ritika?", the price, the four steps, then one full-width Pay button
 * with Go back under it. "Questions before you pay?" and "Report this offer" stay, quietly. Scrolls on small
 * screens; the buttons stay in view.
 */
export function HireConfirm({
  visible,
  name,
  priceMinor,
  feeRate,
  planB,
  fineNote,
  newDate,
  busy,
  onConfirm,
  onCancel,
  onHelp,
  onReport,
}: {
  visible: boolean;
  /** The worker's name as shown on the offer. */
  name: string;
  /** The offer price in paise. */
  priceMinor: number;
  /** The live service fee rate (useFees().posterFee). */
  feeRate: number;
  planB: boolean;
  fineNote: string;
  /** The task's new date when the offer asks for more time. */
  newDate?: string;
  busy: boolean;
  onConfirm: () => void;
  onCancel: () => void;
  onHelp: () => void;
  /** Absent when the worker's account is not known. */
  onReport?: () => void;
}) {
  const t = useTheme();
  const pop = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    if (!visible) {
      pop.setValue(0);
      return;
    }
    Keyboard.dismiss();
    const anim = Animated.spring(pop, { toValue: 1, useNativeDriver: true, friction: 8, tension: 110 });
    anim.start();
    return () => anim.stop();
  }, [visible, pop]);
  const scale = pop.interpolate({ inputRange: [0, 1], outputRange: [0.94, 1] });
  const first = firstName(name);
  const total = posterEscrowCharge(priceMinor, feeRate);
  const payLabel = planB ? `Pay ${formatINR(total)} to start` : `Pay ${formatINR(total)} from wallet`;

  return (
    <Modal visible={visible} transparent animationType="none" onRequestClose={busy ? () => {} : onCancel} statusBarTranslucent>
      <Animated.View style={{ flex: 1, backgroundColor: 'rgba(8,10,12,0.5)', justifyContent: 'center', alignItems: 'center', padding: 16, opacity: pop }}>
        <Pressable accessibilityRole="button" accessibilityLabel="Close" style={{ position: 'absolute', left: 0, right: 0, top: 0, bottom: 0 }} onPress={busy ? undefined : onCancel} />
        <Animated.View
          accessibilityViewIsModal
          style={{
            backgroundColor: t.colors.bg,
            borderRadius: 26,
            width: '100%',
            maxWidth: 460,
            maxHeight: '92%',
            overflow: 'hidden',
            transform: [{ scale }],
            shadowColor: '#000',
            shadowOpacity: 0.25,
            shadowRadius: 24,
            shadowOffset: { width: 0, height: 10 },
            elevation: 12,
          }}
        >
          {/* flexShrink: the list scrolls inside the 92% box and the buttons below stay in view. */}
          <ScrollView style={{ flexShrink: 1 }} contentContainerStyle={{ padding: 20, paddingBottom: 8 }} showsVerticalScrollIndicator={false}>
            <RNText accessibilityRole="header" style={tx('800', 21, t.colors.ink, { letterSpacing: -0.4 })}>
              Hire {first}?
            </RNText>
            <RNText style={tx('400', 13, t.colors.muted, { marginTop: 4, lineHeight: 19 })}>
              {planB ? 'You pay by UPI or card now. TaskDrop keeps it safe until the work is done.' : 'Paid from your TaskDrop wallet now and kept safe until the work is done.'}
            </RNText>

            <View style={{ marginTop: 16, backgroundColor: t.colors.surface2, borderRadius: 16, paddingHorizontal: 14, paddingVertical: 12 }}>
              <FeeBreakdown offerMinor={priceMinor} feeRate={feeRate} heldMinor={total} note={false} />
            </View>

            <RNText style={tx('800', 14, t.colors.ink, { marginTop: 20, marginBottom: 12 })}>How paying works</RNText>
            <MoneyFlowSteps name={first} planB={planB} fineNote={fineNote} />

            {newDate ? (
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 14, backgroundColor: t.colors.goldSoft, borderRadius: 12, padding: 11 }}>
                <Icon name="calendar" size={15} color={t.colors.goldInk} />
                <RNText style={tx('600', 12.5, t.colors.goldInk, { flex: 1, lineHeight: 18 })}>The task’s date moves to {newDate}.</RNText>
              </View>
            ) : null}

            <View style={{ flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', justifyContent: 'center', columnGap: 16, rowGap: 4, marginTop: 16 }}>
              <Pressable onPress={onHelp} accessibilityRole="link" accessibilityLabel="Questions before you pay? Get help with this task" hitSlop={8} style={{ paddingVertical: 6 }}>
                <RNText style={tx('600', 12.5, t.colors.muted)}>
                  Questions before you pay? <RNText style={tx('700', 12.5, t.colors.accentDeep)}>Get help</RNText>
                </RNText>
              </Pressable>
              {onReport ? (
                <Pressable onPress={onReport} accessibilityRole="button" accessibilityLabel="Report this offer" hitSlop={8} style={{ paddingVertical: 6 }}>
                  <RNText style={tx('600', 12.5, t.colors.signalDeep)}>Report this offer</RNText>
                </Pressable>
              ) : null}
            </View>
          </ScrollView>

          <View style={{ paddingHorizontal: 20, paddingTop: 12, paddingBottom: 18, borderTopWidth: 1, borderTopColor: t.colors.line }}>
            <Pressable
              onPress={onConfirm}
              disabled={busy}
              accessibilityRole="button"
              accessibilityLabel={payLabel}
              style={({ pressed }) => ({
                minHeight: 52,
                borderRadius: 999,
                alignItems: 'center',
                justifyContent: 'center',
                backgroundColor: t.colors.btn,
                opacity: busy ? 0.7 : 1,
                transform: [{ scale: pressed ? 0.98 : 1 }],
              })}
            >
              {busy ? <ActivityIndicator color={t.colors.onBtn} /> : <RNText style={tx('800', 15, t.colors.onBtn, { fontVariant: ['tabular-nums'] })}>{payLabel}</RNText>}
            </Pressable>
            <Pressable
              onPress={onCancel}
              disabled={busy}
              accessibilityRole="button"
              style={({ pressed }) => ({ minHeight: 44, marginTop: 4, alignItems: 'center', justifyContent: 'center', opacity: pressed ? 0.6 : 1 })}
            >
              <RNText style={tx('700', 14, t.colors.ink)}>Go back</RNText>
            </Pressable>
          </View>
        </Animated.View>
      </Animated.View>
    </Modal>
  );
}
