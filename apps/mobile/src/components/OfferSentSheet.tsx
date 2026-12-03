import { useEffect, useRef } from 'react';
import { Animated, Text as RNText, View } from 'react-native';
import { BottomSheet, PrimaryButton } from './kit';
import { Icon } from './Icon';
import { Pressy, tx } from './primitives';
import { formatINR } from './ui';
import { useTheme } from '../providers/ThemeProvider';
import { LOOP_NATIVE, useReducedMotion } from '../lib/motion';
import type { AutoHire } from '../lib/offerWords';
import { offerSentCopy } from '../lib/offerSentCopy';

export type OfferSent = { priceMinor: number; poster: string; counter?: boolean; autoHire?: AutoHire };

/**
 * The one ending of both offer forms (review B6): a sheet that rises with an "Offer sent" pill (popping once, not at
 * all under reduced motion), what was sent and to whom, what happens next, and two choices: see it in My work, or keep
 * browsing where they were.
 */
export function OfferSentSheet({
  sent,
  onSeeIt,
  onClose,
}: {
  sent: OfferSent | null;
  onSeeIt: () => void;
  onClose: () => void;
}) {
  const t = useTheme();
  const reduced = useReducedMotion();
  const pop = useRef(new Animated.Value(reduced ? 1 : 0)).current;
  useEffect(() => {
    if (!sent) {
      pop.setValue(reduced ? 1 : 0);
      return;
    }
    if (reduced) return;
    const anim = Animated.spring(pop, { toValue: 1, useNativeDriver: LOOP_NATIVE, friction: 5, tension: 160, delay: 180 });
    anim.start();
    return () => anim.stop();
  }, [sent, pop, reduced]);
  const copy = sent ? offerSentCopy(sent.poster, formatINR(sent.priceMinor), sent.counter, sent.autoHire) : null;
  return (
    <BottomSheet visible={sent !== null} onClose={onClose}>
      {copy ? (
        <View style={{ alignItems: 'center', paddingTop: 4 }} testID="offer-sent-sheet">
          <Animated.View
            style={{
              flexDirection: 'row',
              alignItems: 'center',
              gap: 6,
              paddingVertical: 5,
              paddingHorizontal: 12,
              borderRadius: 999,
              backgroundColor: t.colors.accentSoft,
              transform: [{ scale: pop.interpolate({ inputRange: [0, 1], outputRange: [0.6, 1] }) }],
              opacity: pop.interpolate({ inputRange: [0, 1], outputRange: [0, 1] }),
            }}
          >
            <Icon name="check" size={13} color={t.colors.accentDeep} strokeWidth={3} />
            <RNText style={tx('700', 13, t.colors.accentDeep)}>{copy.pill}</RNText>
          </Animated.View>
          <RNText style={tx('800', 24, t.colors.ink, { marginTop: 12, textAlign: 'center', letterSpacing: -0.4 })}>{copy.title}</RNText>
          <RNText style={tx('400', 14, t.colors.muted, { marginTop: 8, lineHeight: 21, textAlign: 'center' })}>{copy.body}</RNText>
          <PrimaryButton label="See it in My work · Pending" onPress={onSeeIt} style={{ marginTop: 18, alignSelf: 'stretch' }} />
          <Pressy
            onPress={onClose}
            label="Keep browsing"
            style={{ marginTop: 10, alignSelf: 'stretch', alignItems: 'center', paddingVertical: 14, borderRadius: 999, borderWidth: 1, borderColor: t.colors.accentBorder }}
          >
            <RNText style={tx('700', 14, t.colors.accentDeep)}>Keep browsing</RNText>
          </Pressy>
        </View>
      ) : null}
    </BottomSheet>
  );
}
