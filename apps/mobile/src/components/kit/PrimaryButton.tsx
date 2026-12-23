import React from 'react';
import {
  View,
  Text as RNText,
  Pressable,
  ActivityIndicator,
  type ViewStyle,
  type StyleProp,
} from 'react-native';
import { useTheme } from '../../providers/ThemeProvider';
import { desktopButtonBox, hoverLighten, tx, type ButtonSize, type PressState } from '../primitives';
import { desktopUi } from '../../theme';
import { useLayout } from '../../lib/layout';
import { ActionBarContext } from '../FormPage';

/** The one filled call to action at the bottom of a form. */
export function PrimaryButton({
  label,
  onPress,
  busy,
  disabled,
  tone = 'accent',
  style,
  disabledReason,
  onDisabledPress,
  size = 'lg',
}: {
  label: string;
  onPress: () => void;
  busy?: boolean;
  disabled?: boolean;
  /** accent = the primary (jade on Hire, royal blue on Earn), quiet = secondary, link = text only, signal = danger,
   *  emergency = the coral-red Emergency style. */
  tone?: 'accent' | 'signal' | 'quiet' | 'link' | 'emergency';
  /** Desktop only: 48 tall ('lg') or 40 ('md'). */
  size?: ButtonSize;
  style?: StyleProp<ViewStyle>;
  /** Why the button is off, in plain words. The button keeps a readable outline, the reason sits right above it,
   *  and tapping it anyway calls onDisabledPress (scroll to the missing field). */
  disabledReason?: string;
  onDisabledPress?: () => void;
}) {
  const t = useTheme();
  // An off button with a reason stays readable: white fill, deep-accent text, a light accent outline.
  const explained = Boolean(disabled && !busy && disabledReason);
  // In a desktop ActionBar (FormPage) the button is its natural width, not full width.
  const inBar = React.useContext(ActionBarContext);
  const off = disabled || busy;
  const { desktop } = useLayout();
  // v2: a 52-tall pill on the deep shade (white text 4.5:1+), lifted by a
  // soft shadow of its own colour in light. Desktop: 48 or 40 tall, 12 or 10 corners, no glow.
  const look = {
    accent: { bg: t.colors.btn, fg: t.colors.onBtn, edge: null, filled: true },
    signal: { bg: t.colors.signalDeep, fg: t.colors.onSignal, edge: null, filled: true },
    quiet: { bg: t.colors.surface, fg: t.colors.ink, edge: t.colors.line, filled: false },
    emergency: { bg: t.colors.nowSoft, fg: t.colors.nowDeep, edge: `${t.colors.nowDeep}66`, filled: false },
    link: { bg: 'transparent', fg: t.colors.accentDeep, edge: null, filled: false },
  }[tone];
  const { bg, fg } = look;
  const button = (
    <Pressable
      onPress={explained ? onDisabledPress : off ? undefined : onPress}
      accessibilityRole="button"
      accessibilityLabel={explained ? `${label}. ${disabledReason}` : label}
      accessibilityState={{ disabled: Boolean(off) }}
      // On the website only this tells a screen reader it is off. Not while the reason shows: that button answers a tap.
      disabled={Boolean(off) && !explained}
      style={({ pressed, hovered }: PressState) => [
        {
          borderRadius: 999,
          minHeight: 54,
          paddingVertical: 15,
          paddingHorizontal: 20,
          alignItems: 'center',
          justifyContent: 'center',
          backgroundColor: explained ? t.colors.surface : disabled && tone !== 'link' ? t.colors.surface2 : bg,
          borderWidth: explained || look.edge ? 1.5 : 0,
          borderColor: explained ? t.colors.accentBorder : (look.edge ?? t.colors.line),
          shadowColor: bg,
          shadowOpacity: !desktop && !disabled && look.filled && !t.isDark ? 0.32 : 0,
          shadowRadius: 14,
          shadowOffset: { width: 0, height: 8 },
          transform: [{ scale: pressed && !off ? t.motion.pressScale : 1 }],
        },
        desktop ? desktopButtonBox(size) : null,
        desktop && (explained || look.edge) ? { borderWidth: 1 } : null,
        desktop && tone === 'link' ? { paddingHorizontal: 6 } : null,
        desktop && hovered && !off ? (look.filled || tone === 'emergency' ? hoverLighten : { backgroundColor: t.colors.surface2 }) : null,
        inBar ? { alignSelf: 'flex-end', minWidth: 160, paddingHorizontal: 24 } : null,
        style,
      ]}
    >
      {busy ? (
        <ActivityIndicator color={disabled ? t.colors.muted : fg} />
      ) : (
        <RNText style={tx('700', desktop ? desktopUi.button[size].fontSize : 15, explained ? t.colors.accentDeep : disabled ? t.colors.muted : fg, desktop ? { textAlign: 'center' } : undefined)}>
          {label}
        </RNText>
      )}
    </Pressable>
  );
  if (!explained) return button;
  const flex = (style as ViewStyle | undefined)?.flex;
  return (
    <View style={flex ? { flex } : undefined}>
      <RNText style={tx('600', desktop ? 13 : 12, t.colors.signalDeep, { textAlign: 'center', marginBottom: 8, lineHeight: desktop ? 19 : 17 })} accessibilityLiveRegion="polite">
        {disabledReason}
      </RNText>
      {button}
    </View>
  );
}
