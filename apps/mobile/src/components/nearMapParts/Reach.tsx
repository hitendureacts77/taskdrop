import { useState } from 'react';
import { View, Text as RNText, Pressable, TextInput } from 'react-native';
import { useTheme } from '../../providers/ThemeProvider';
import { Pressy, tx } from '../primitives';
import { wholeText } from '../../lib/rupeeInput';

/** How far: 5 / 10 / 25 (and the saved custom one), the one in use showing "km", then "Custom". */
export function ReachControl({
  choices,
  onPick,
  onCustom,
  customOn,
}: {
  choices: { km: number; on: boolean }[];
  onPick: (km: number) => void;
  onCustom: () => void;
  /** The editor is open. */
  customOn: boolean;
}) {
  const t = useTheme();
  const cell = (on: boolean) => ({ height: 30, paddingHorizontal: 10, borderRadius: 11, alignItems: 'center' as const, justifyContent: 'center' as const, backgroundColor: on ? t.colors.line : 'transparent' });
  return (
    <View accessibilityLabel="How far" style={{ flexDirection: 'row', padding: 3, borderRadius: 14, backgroundColor: t.colors.surface2 }}>
      {choices.map((o) => (
        <Pressable key={o.km} onPress={() => onPick(o.km)} accessibilityRole="button" accessibilityLabel={`${o.km} km`} accessibilityState={{ selected: o.on }} style={cell(o.on)}>
          <RNText style={tx(o.on ? '800' : '700', 12, o.on ? t.colors.ink : t.colors.muted)} numberOfLines={1}>
            {o.on ? `${o.km} km` : String(o.km)}
          </RNText>
        </Pressable>
      ))}
      <Pressable onPress={onCustom} accessibilityRole="button" accessibilityLabel="Custom distance" accessibilityState={{ selected: customOn }} style={cell(customOn)}>
        <RNText style={tx(customOn ? '800' : '700', 12, customOn ? t.colors.ink : t.colors.muted)} numberOfLines={1}>
          Custom
        </RNText>
      </Pressable>
    </View>
  );
}

/** "Set your distance": a whole number of km. Opens under the reach control (desktop) or under the top bar (phone). */
export function ReachEditor({
  initial,
  onSet,
  onCancel,
  minKm,
  maxKm,
  parse,
  plain = false,
}: {
  initial: number | null;
  onSet: (km: number) => void;
  onCancel: () => void;
  minKm: number;
  maxKm: number;
  parse: (s: string) => number | null;
  /** Inside a sheet that already has a title and a card: no box and no heading of its own. */
  plain?: boolean;
}) {
  const t = useTheme();
  // Starts on the last custom distance, else 45 (the example), already selected: type to replace it. An empty box looked
  // like it held a number (a faint "45") and Set then refused it.
  const [text, setText] = useState(String(initial ?? 45));
  const [bad, setBad] = useState(false);
  const submit = () => {
    const km = parse(text);
    if (km === null) return setBad(true);
    onSet(km);
  };
  return (
    <View
      style={
        plain
          ? { gap: 10 }
          : { gap: 10, padding: 14, borderRadius: 16, backgroundColor: t.colors.surface, borderWidth: 1, borderColor: t.colors.line, shadowColor: '#000', shadowOpacity: 0.25, shadowRadius: 16, shadowOffset: { width: 0, height: 6 }, elevation: 6 }
      }
    >
      {plain ? null : (
        <RNText accessibilityRole="header" style={tx('800', 14, t.colors.ink)}>
          Set your distance
        </RNText>
      )}
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
        <TextInput
          value={text}
          onChangeText={(v) => {
            setText(wholeText(v, 3));
            setBad(false);
          }}
          onSubmitEditing={submit}
          autoFocus
          selectTextOnFocus
          keyboardType="number-pad"
          inputMode="numeric"
          maxLength={3}
          returnKeyType="done"
          placeholder="km"
          placeholderTextColor={t.colors.muted}
          accessibilityLabel="Distance in kilometres"
          style={{ width: 84, height: 42, borderRadius: 12, borderWidth: 1, borderColor: bad ? t.colors.signalDeep : t.colors.line, backgroundColor: t.colors.surface2, paddingHorizontal: 12, textAlign: 'center', ...tx('800', 16, t.colors.ink, { fontVariant: ['tabular-nums'] }) }}
        />
        <RNText style={tx('700', 13, t.colors.muted)}>km</RNText>
        <View style={{ flex: 1 }} />
        <Pressy onPress={onCancel} label="Cancel" style={{ height: 40, paddingHorizontal: 14, borderRadius: 12, borderWidth: 1, borderColor: t.colors.line, alignItems: 'center', justifyContent: 'center' }}>
          <RNText style={tx('700', 13, t.colors.text)}>Cancel</RNText>
        </Pressy>
        <Pressy onPress={submit} label="Set distance" style={{ height: 40, paddingHorizontal: 18, borderRadius: 12, backgroundColor: t.colors.btn, alignItems: 'center', justifyContent: 'center' }}>
          <RNText style={tx('800', 13, t.colors.onBtn)}>Set</RNText>
        </Pressy>
      </View>
      <RNText style={tx('600', 11.5, bad ? t.colors.signalDeep : t.colors.muted)}>
        {bad ? `Enter a whole number from ${minKm} to ${maxKm}.` : `e.g. 45 or 50. A whole number from ${minKm} to ${maxKm} km.`}
      </RNText>
    </View>
  );
}
