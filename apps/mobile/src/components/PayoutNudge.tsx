import { useEffect, useState } from 'react';
import { Pressable, Text as RNText } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { useTheme } from '../providers/ThemeProvider';
import { useAuth } from '../providers/AuthProvider';
import { getMoneyMode } from '../data/api';
import { afterAppSheet, subscribeOfferSent } from '../lib/appPrompt';
import { needsPayoutAsk } from '../lib/payoutAsk';
import { BottomSheet, PrimaryButton } from './kit';
import { GetPaidSheet } from './GetPaidSheet';
import { tx } from './primitives';

/** Remembered per account on this device, so the question comes once. Nothing about the details is kept. */
const KEY = (userId: string) => `taskdrop.payoutAsked.${userId}`;
/** Long enough for the "Offer sent" moment to be seen first. */
const DELAY_MS = 1800;

/**
 * At the moment of the first offer, ask where the money should go (review B2), so a helper does not learn only
 * after winning that payment details are needed. Skippable; the offer has already gone. The details go into the
 * existing "Get paid" sheet, which sends them straight to Razorpay.
 */
export function PayoutNudge() {
  const t = useTheme();
  const { userId } = useAuth();
  const [step, setStep] = useState<'closed' | 'ask' | 'form'>('closed');

  useEffect(() => {
    setStep('closed');
    if (!userId) return;
    let alive = true;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let cancelWait = () => {};
    const check = async () => {
      const asked = await AsyncStorage.getItem(KEY(userId)).catch(() => null);
      if (asked !== null) return;
      // A failed read asks nothing now; the next offer tries again.
      const mode = await getMoneyMode().catch(() => null);
      if (!alive || !needsPayoutAsk(mode, false)) return;
      cancelWait = afterAppSheet(() => {
        void AsyncStorage.setItem(KEY(userId), '1').catch(() => {});
        setStep('ask');
      });
    };
    const unsubscribe = subscribeOfferSent((workerId) => {
      if (workerId !== userId || timer) return;
      timer = setTimeout(() => {
        timer = null;
        void check();
      }, DELAY_MS);
    });
    return () => {
      alive = false;
      unsubscribe();
      cancelWait();
      if (timer) clearTimeout(timer);
    };
  }, [userId]);

  const close = () => setStep('closed');

  return (
    <>
      <BottomSheet
        visible={step === 'ask'}
        onClose={close}
        title="Add where to send your money"
        subtitle="Takes about a minute."
        footer={<PrimaryButton label="Add bank or UPI" onPress={() => setStep('form')} />}
      >
        <RNText style={tx('500', 14, t.colors.ink, { lineHeight: 20 })}>
          Your offer is sent. A customer can hire you once your bank or UPI is added.
        </RNText>
        <Pressable onPress={close} accessibilityRole="button" hitSlop={8} style={{ alignSelf: 'center', paddingVertical: 12, marginTop: 6 }}>
          <RNText style={tx('700', 14, t.colors.muted)}>Later, from Wallet</RNText>
        </Pressable>
      </BottomSheet>
      {/* Mounted only while open: nothing typed outlives the sheet, even if the account changes under it. */}
      {step === 'form' ? <GetPaidSheet visible onClose={close} /> : null}
    </>
  );
}
