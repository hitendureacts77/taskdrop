import { useState, type RefObject } from 'react';
import { StyleSheet, Text, TextInput, View, type TextInputInstance, type TextStyle, type StyleProp } from 'react-native';
import { useTheme } from '../providers/ThemeProvider';
import { fitAmountSize, typingDisplay, wholeDigits, wholeText } from '../lib/rupeeInput';

/** Width the big prefixed amount may use: the post flow's price box is 230 px. */
const PREFIX_ROOM = 226;

/**
 * A rupee amount the user can either step with +/− or type directly.
 *
 * While focused it shows raw digits so the keypad is easy to use; when blurred
 * it reformats to "₹1,200". Works in whole rupees — callers holding paise should
 * convert at the boundary.
 *
 * `rupees` may be null for "not set yet", which renders the placeholder instead
 * of a number. A screen that pre-fills an amount is deciding for the user, so
 * the amount they publish should start empty.
 *
 * `prefix` draws the ₹ beside the box instead of inside the text (the post flow's Budget step, owner video
 * 2 Dec 2026): the typed text is then only digits, so Android never has a ₹ added in front of what was just
 * typed, which moved the cursor and made taps and keys seem to do nothing.
 */
export function AmountField({
  rupees,
  onChangeRupees,
  style,
  min = 0,
  max,
  align = 'center',
  placeholder = '₹0',
  prefix = false,
  inputRef,
  accessibilityLabel,
}: {
  rupees: number | null;
  onChangeRupees: (next: number | null) => void;
  style?: StyleProp<TextStyle>;
  min?: number;
  /** The most that can be typed; a bigger number becomes this. Leave out when the screen explains the limit itself. */
  max?: number;
  align?: TextStyle['textAlign'];
  placeholder?: string;
  /** Draw the ₹ outside the editable text. */
  prefix?: boolean;
  inputRef?: RefObject<TextInputInstance | null>;
  accessibilityLabel?: string;
}) {
  const t = useTheme();
  const [draft, setDraft] = useState<string | null>(null);

  // The typed digits show only while they still are the amount. A chip or a
  // slider that sets it from outside wins, even with the keypad open.
  const typing = draft !== null && (draft === '' ? rupees === null : Number(wholeDigits(draft)) === rupees);
  const display = prefix
    ? typing
      ? (draft ?? '')
      : rupees === null
        ? ''
        : rupees.toLocaleString('en-IN')
    : typing
      ? typingDisplay(draft ?? '')
      : rupees === null
        ? ''
        : `₹${rupees.toLocaleString('en-IN')}`;

  const input = (extra?: TextStyle) => (
    <TextInput
      ref={inputRef}
      value={display}
      onFocus={() => setDraft(rupees === null ? '' : String(rupees))}
      onChangeText={(text) => {
        const kept = wholeText(text, 10);
        setDraft(kept);
        const digits = wholeDigits(kept);
        const typed = digits === '' ? null : Math.min(Number(digits), max ?? Infinity);
        if (typed !== null && max !== undefined && typed === max) setDraft(String(max));
        onChangeRupees(typed);
      }}
      onBlur={() => {
        setDraft(null);
        // Only enforce the floor on an amount the user actually entered;
        // clamping an empty field would silently invent a value.
        if (rupees !== null && rupees < min) onChangeRupees(min);
      }}
      keyboardType="number-pad"
      inputMode="numeric"
      // Selecting on focus is left off with the prefix: on Android it fought the first key typed.
      selectTextOnFocus={!prefix}
      placeholder={placeholder}
      accessibilityLabel={accessibilityLabel}
      style={[{ padding: 0, textAlign: align, color: t.colors.ink }, style, extra]}
      placeholderTextColor={t.colors.muted}
    />
  );

  if (!prefix) return input();

  // Sized to what it holds, so "₹" and the digits sit together in the middle of the line.
  const look = StyleSheet.flatten(style) ?? {};
  const baseSize = typeof look.fontSize === 'number' ? look.fontSize : 16;
  const chars = Math.max(1, (display || placeholder).length);
  // Shrinks with the character count so 8 and 9 digit amounts stay whole inside the 230 px field (390 and 320 px phones).
  const size = fitAmountSize(baseSize, chars, PREFIX_ROOM);
  const { width: _w, ...textLook } = look;
  return (
    <View
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: align === 'center' ? 'center' : align === 'right' ? 'flex-end' : 'flex-start',
        width: '100%',
      }}
    >
      <Text style={[textLook, { fontSize: size, color: display ? t.colors.ink : t.colors.muted }]} accessible={false}>
        ₹
      </Text>
      {input({ fontSize: size, width: Math.ceil(chars * size * 0.66) + 8, textAlign: 'left' })}
    </View>
  );
}
