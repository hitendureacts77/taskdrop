import { View, Text as RNText } from 'react-native';
import { posterEscrowCharge, posterServiceFee } from '@taskdrop/rules';
import { useTheme } from '../providers/ThemeProvider';
import { tx } from './primitives';
import { formatINR } from './ui';
import { pctWords } from '../lib/heldWords';

/**
 * The poster's money, in two names only: the offer they pick, the "Service fee" they add (the poster's fee,
 * 3% today), and what is held until they approve. The helper's cut is the "TaskDrop fee" and never shows here.
 * Numbers come from packages/rules and the live admin rate (useFees().posterFee); nothing is typed in.
 */
export function FeeBreakdown({
  offerMinor,
  feeRate,
  feeMinor,
  heldMinor,
  heldValue,
  note = true,
  extra,
  totalLabel = 'Held until you approve',
  offerLabel = 'Offer you pick',
}: {
  offerMinor: number;
  /** The live poster fee rate (0.03 = 3%). */
  feeRate: number;
  /** Override when the server already priced it (a due amount). Defaults to the rules maths. */
  feeMinor?: number;
  heldMinor?: number;
  /** Text for the held row when it is not a plain amount ("Not paid yet"). */
  heldValue?: string;
  /** The small "Nothing is paid now. Workers see ₹X." line. Off where the money is being paid. */
  note?: boolean;
  /** Extra rows between the fee and the held row (e.g. "Complete by"). */
  extra?: { label: string; value: string }[];
  /** The last row's label: "Total" where the same screen already explains how the money is held. */
  totalLabel?: string;
  /** The first row's label: "Accepted offer" once someone is hired. */
  offerLabel?: string;
}) {
  const t = useTheme();
  const fee = feeMinor ?? posterServiceFee(offerMinor, feeRate);
  const held = heldMinor ?? posterEscrowCharge(offerMinor, feeRate);
  const row = (label: string, value: string) => (
    <View key={label} style={{ flexDirection: 'row', alignItems: 'center', marginTop: 6 }}>
      <RNText style={tx('400', 13, t.colors.muted, { flex: 1 })}>{label}</RNText>
      <RNText style={tx('700', 13, t.colors.ink)}>{value}</RNText>
    </View>
  );
  return (
    <View accessible accessibilityLabel={`Offer ${formatINR(offerMinor)}. Service fee ${formatINR(fee)}. ${totalLabel} ${heldValue ?? formatINR(held)}.`}>
      <View style={{ marginTop: -6 }}>
        {row(offerLabel, formatINR(offerMinor))}
        {row(`Service fee (${pctWords(feeRate)})`, formatINR(fee))}
        {(extra ?? []).map((r) => row(r.label, r.value))}
      </View>
      <View style={{ flexDirection: 'row', alignItems: 'center', marginTop: 8, paddingTop: 8, borderTopWidth: 1, borderTopColor: t.colors.line }}>
        <RNText style={tx('800', 14, t.colors.ink, { flex: 1 })}>{totalLabel}</RNText>
        <RNText style={tx('800', 15, t.colors.ink)}>{heldValue ?? formatINR(held)}</RNText>
      </View>
      {note ? (
        <RNText style={tx('400', 11, t.colors.muted, { marginTop: 6, lineHeight: 16 })}>
          Nothing is paid now. Workers see {formatINR(offerMinor)}.
        </RNText>
      ) : null}
    </View>
  );
}
