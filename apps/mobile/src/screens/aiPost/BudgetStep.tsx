import { View, Text as RNText, Pressable, TextInput, Platform } from 'react-native';
import { ShakeView } from '../../components/ShakeView';
import { Icon } from '../../components/Icon';
import { AmountField } from '../../components/AmountField';
import { rupees } from '../../components/kit';
import { PRICE_UNIT_CHOICES, cleanQty, isCounted, priceUnitFromLabel, priceUnitLabel, qtyMax, unitSum } from '../../lib/priceUnit';
import { SelectField } from '../../components/SelectField';
import { tx } from '../../components/primitives';
import { MAX_PRICE_INR, MIN_PRICE_INR, maxPriceNote } from '../../lib/limits';
import { indianDigits } from '@taskdrop/rules';
import type { CtxG } from './useAiPostChrome';

export function renderBudgetStep(s: CtxG) {
  const { t, priceUnit, setPriceUnit, priceQty, setPriceQty, budget, setBudget, split, setSplit, amountRef, topUpPct, counted, qtyNeeded, price, baseTotal, budgetLow, budgetHigh, budgetOk, milestones, budgetPulse, fieldY, heading, chip, card } = s;
  // The milestone split below works on what is posted, top-up included.
  const amount = price;

  return (
    <>
      {heading('What will you pay?', 'Your price. TaskDrop holds it until you approve the work.')}
      {/* For the whole task, or a rate per hour, day or month times how many (owner, 2 Dec 2026). A drop-down that
          starts on "Whole task" (owner video, 4 Dec 2026), not four chips. */}
      <SelectField
        label="Price is for"
        style={{ marginTop: 18 }}
        value={priceUnitLabel(priceUnit)}
        options={PRICE_UNIT_CHOICES.map((u) => u.label)}
        onChange={(picked) => {
          const unit = priceUnitFromLabel(picked);
          if (unit === priceUnit) return;
          setPriceUnit(unit);
          // A count typed for days may be too many months: kept only while it still fits.
          setPriceQty((q) => (isCounted(unit) && q !== null ? Math.min(q, qtyMax(unit)) : null));
        }}
      />
      <View style={{ marginTop: 14 }}>
        {card(
          // The whole card opens the keypad: on Android a tap just off the digits did nothing (owner video, 2 Dec).
          <View style={{ alignItems: 'center', paddingVertical: 6 }}>
            <Pressable onPress={() => amountRef.current?.focus()} accessible={false} style={{ alignItems: 'center', alignSelf: 'stretch' }}>
            <RNText style={tx('700', 11, t.colors.muted, { letterSpacing: 0.9 })}>
              {isCounted(priceUnit) ? `PRICE PER ${priceUnit.toUpperCase()}` : 'PRICE FOR THE WHOLE TASK'}
            </RNText>
            {/* Fixed width: a web <input> otherwise sizes itself to ~20ch and pushes the box off the screen. */}
            <ShakeView pulse={budgetPulse} radius={8} style={{ width: 230, marginTop: 8 }} onLayout={(e) => (fieldY.current.budget = e.nativeEvent.layout.y)}>
            <View style={{ borderBottomWidth: 2, borderBottomColor: budgetOk || budget === null || budget === 0 ? t.colors.accent : t.colors.signal, paddingBottom: 4 }}>
              <AmountField
                inputRef={amountRef}
                rupees={budget}
                onChangeRupees={setBudget}
                prefix
                align="center"
                placeholder="0"
                accessibilityLabel={isCounted(priceUnit) ? `Price per ${priceUnit}, in rupees` : 'Price for the whole task, in rupees'}
                style={tx('800', 44, t.colors.ink, { padding: 0 })}
              />
            </View>
            </ShakeView>
            </Pressable>
            {isCounted(priceUnit) ? (
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, marginTop: 16 }}>
                <RNText style={tx('600', 14, t.colors.text)}>How many {priceUnit}s?</RNText>
                <TextInput
                  value={priceQty === null ? '' : String(priceQty)}
                  onChangeText={(v) => setPriceQty(cleanQty(v, priceUnit))}
                  keyboardType="number-pad"
                  inputMode="numeric"
                  maxLength={3}
                  placeholder="0"
                  placeholderTextColor={t.colors.muted}
                  accessibilityLabel={`How many ${priceUnit}s`}
                  style={tx('800', 20, t.colors.ink, {
                    width: 72,
                    height: 44,
                    textAlign: 'center',
                    borderRadius: 12,
                    borderWidth: 1.5,
                    borderColor: priceQty === null ? t.colors.line : t.colors.accent,
                    backgroundColor: t.colors.surface,
                    fontVariant: ['tabular-nums'],
                    padding: 0,
                    ...(Platform.OS === 'web' ? ({ outlineStyle: 'none' } as object) : null),
                  })}
                />
              </View>
            ) : null}
            <RNText
              style={tx('600', 12, budget !== null && budget > 0 && !budgetOk ? t.colors.signalDeep : t.colors.muted, { marginTop: 12, textAlign: 'center' })}
              accessibilityLiveRegion="polite"
            >
              {budget === null || budget === 0
                ? isCounted(priceUnit)
                  ? `Type the price for one ${priceUnit}`
                  : 'Type any amount'
                : qtyNeeded
                  ? `Say how many ${priceUnit}s, up to ${isCounted(priceUnit) ? qtyMax(priceUnit) : ''}`
                  : budgetHigh
                    ? `${maxPriceNote()}${counted ? ' in all' : ''}${topUpPct > 0 && baseTotal <= MAX_PRICE_INR ? ' with the top-up. Lower the top-up or the price' : ''}`
                    : budgetLow
                      ? `The lowest price is ${rupees(MIN_PRICE_INR)}${counted ? ' in all' : ''}`
                      : isCounted(priceUnit)
                        ? (unitSum(priceUnit, budget, priceQty) ?? '')
                        : `From ${rupees(MIN_PRICE_INR)} up to ₹${indianDigits(MAX_PRICE_INR)}`}
            </RNText>
          </View>,
        )}
      </View>

      <Pressable
        onPress={() => setSplit(split === 0 ? 2 : 0)}
        style={{ flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 18 }}
        accessibilityRole="button"
      >
        <Icon name="list" size={15} color={t.colors.accentDeep} />
        <RNText style={tx('700', 13, t.colors.accentDeep)}>{split ? 'Remove steps' : 'Split the task into steps'}</RNText>
      </Pressable>
      {split ? (
        <View style={{ marginTop: 10 }}>
          {card(
            <>
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
                {([2, 3, 4, 5, 6] as const).map((n) => chip(`${n} steps`, split === n, () => setSplit(n)))}
              </View>
              {milestones.map((m, i) => (
                <View key={m.title} style={{ flexDirection: 'row', alignItems: 'center', marginTop: 10 }}>
                  <RNText style={tx('600', 13, t.colors.ink, { flex: 1 })}>
                    {i + 1}. {m.title}
                  </RNText>
                  <RNText style={tx('700', 13, t.colors.accentDeep)}>
                    {m.pct}% · {rupees((amount * m.pct) / 100)}
                  </RNText>
                </View>
              ))}
              <RNText style={tx('400', 11, t.colors.muted, { marginTop: 10, lineHeight: 16 })}>
                Steps are a checklist you and the worker share. The payment is released once, when you approve the
                finished work.
              </RNText>
            </>,
          )}
        </View>
      ) : null}
    </>
  );
}
