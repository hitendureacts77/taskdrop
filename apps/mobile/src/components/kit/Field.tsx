import React, { useRef, useState } from 'react';
import {
  View,
  Text as RNText,
  Pressable,
  TextInput,
  Platform,
  type TextInputProps,
  type ViewStyle,
  type StyleProp,
  type ViewInstance,
  type TextInputInstance,
} from 'react-native';
import { useTheme } from '../../providers/ThemeProvider';
import { tx } from '../primitives';
import { desktopUi } from '../../theme';
import { useLayout } from '../../lib/layout';
import { useReveal } from '../KeyboardScrollView';

/** Label-over-input field with the app's bordered box. */
export function Field({
  label,
  hint,
  error,
  style,
  left,
  right,
  minHeight = 84,
  ...input
}: TextInputProps & {
  /** Multiline only: the smallest the box gets. */
  minHeight?: number;
  label?: string;
  hint?: string;
  error?: string | null;
  style?: StyleProp<ViewStyle>;
  left?: React.ReactNode;
  right?: React.ReactNode;
}) {
  const t = useTheme();
  const [focused, setFocused] = useState(false);
  // A password box gets its own Show / Hide (P1-24), unless the caller passes its own `right`.
  const [shown, setShown] = useState(false);
  const secure = Boolean(input.secureTextEntry);
  // Multiline boxes grow with their text, so the whole thing is always
  // visible instead of hiding behind a scrollbar inside the box.
  const [contentH, setContentH] = useState(0);
  const inputRef = useRef<TextInputInstance>(null);
  // Inside a KeyboardScrollView, getting focus (or growing while typed in) scrolls the whole box into view.
  const boxRef = useRef<ViewInstance>(null);
  const reveal = useReveal();
  const { desktop } = useLayout();
  // Desktop (task 1.27): the label sits above a 48 tall box with 16 px text, and focus is a 2 px edge.
  const deskEdge = focused || error ? desktopUi.field.focusWidth : 1;
  // v2 field (phones): the label sits inside the box, over the value; tapping
  // anywhere in the box puts the cursor in the input.
  return (
    <View ref={boxRef} style={style}>
      {desktop && label ? (
        <RNText style={tx('600', desktopUi.type.label.fontSize, t.colors.muted, { marginBottom: 6 })}>{label}</RNText>
      ) : null}
      <Pressable
        onPress={() => inputRef.current?.focus()}
        accessible={false}
        style={{
          backgroundColor: t.colors.surface,
          borderRadius: 14,
          borderWidth: 1.5,
          borderColor: error ? t.colors.signal : focused ? t.colors.accent : t.colors.line,
          paddingVertical: label ? 11 : input.multiline ? 12 : 13,
          paddingHorizontal: 14,
          // The v2 focus ring (web): a soft halo of the accent around the box.
          ...(Platform.OS === 'web' && !desktop && (focused || error)
            ? ({ boxShadow: `0 0 0 4px ${error ? t.colors.signalSoft : t.colors.accentSoft}` } as object)
            : null),
          ...(desktop
            ? {
                minHeight: desktopUi.field.height,
                justifyContent: 'center' as const,
                borderRadius: desktopUi.field.radius,
                borderWidth: deskEdge,
                // The padding gives back what the thicker edge takes, so nothing moves on focus.
                paddingHorizontal: desktopUi.field.padX + 1 - deskEdge,
                paddingVertical: input.multiline ? 13 - deskEdge : 4,
              }
            : null),
        }}
      >
        {label && !desktop ? (
          <RNText style={tx('700', 11, focused ? t.colors.accentDeep : t.colors.muted, { letterSpacing: 1, marginBottom: 5 })}>
            {label.toUpperCase()}
          </RNText>
        ) : null}
        <View style={{ flexDirection: 'row', alignItems: input.multiline ? 'flex-start' : 'center', gap: 10 }}>
        {left}
        <TextInput
          ref={inputRef}
          accessibilityLabel={input.accessibilityLabel ?? label}
          placeholderTextColor={t.colors.muted}
          {...input}
          secureTextEntry={secure && !shown}
          onFocus={(e) => {
            setFocused(true);
            reveal(boxRef.current);
            input.onFocus?.(e);
          }}
          onBlur={(e) => {
            setFocused(false);
            input.onBlur?.(e);
          }}
          onContentSizeChange={(e) => {
            if (input.multiline) {
              setContentH(e.nativeEvent.contentSize.height);
              if (focused) reveal(boxRef.current);
            }
            input.onContentSizeChange?.(e);
          }}
          style={[
            tx('400', desktop ? desktopUi.field.fontSize : 15, t.colors.ink, { flex: 1, padding: 0 }),
            input.multiline
              ? { minHeight, height: Math.max(minHeight, Math.ceil(contentH)), textAlignVertical: 'top' }
              : null,
          ]}
        />
        {right ??
          (secure ? (
            <Pressable
              onPress={() => setShown((v) => !v)}
              hitSlop={10}
              accessibilityRole="button"
              accessibilityLabel={shown ? 'Hide password' : 'Show password'}
            >
              <RNText style={tx('700', 13, t.colors.accentDeep)}>{shown ? 'Hide' : 'Show'}</RNText>
            </Pressable>
          ) : null)}
        </View>
      </Pressable>
      {error ? (
        <RNText style={tx('500', desktop ? 13 : 12, t.colors.signalDeep, { marginTop: 6 })}>{error}</RNText>
      ) : hint ? (
        <RNText style={tx('400', desktop ? 13 : 12, t.colors.muted, { marginTop: 6, lineHeight: desktop ? 19 : 17 })}>{hint}</RNText>
      ) : null}
    </View>
  );
}
