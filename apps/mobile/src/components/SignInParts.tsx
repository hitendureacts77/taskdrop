import { useEffect, useRef, useState, type ReactNode } from 'react';
import { ActivityIndicator, Animated, Easing, Pressable, Text as RNText, TextInput, View, type TextInputInstance, type TextInputProps } from 'react-native';
import Svg, { Path } from 'react-native-svg';
import { useReducedMotion } from '../lib/motion';
import { useLayout } from '../lib/layout';
import { useTheme } from '../providers/ThemeProvider';
import { motion } from '../theme';
import { Icon, type IconName } from './Icon';
import { RevealWhen } from './KeyboardScrollView';
import { hoverLighten, tx, type PressState } from './primitives';

/** The pieces of the sign-in page (screens/AccessScreen). Sizes are screen px; the desktop page is zoomed, so they go through `u`. */
function useScreenPx() {
  const { desktop, scale } = useLayout();
  return (n: number) => (desktop ? n / scale : n);
}

/** Google's own four-colour G. Its colours are Google's, the same in both themes. */
export function GoogleLogo({ size }: { size: number }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 48 48" aria-hidden>
      <Path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z" />
      <Path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z" />
      <Path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z" />
      <Path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z" />
    </Svg>
  );
}

/** One full-width way in: WhatsApp (green) or Google (dark on light, light on dark). */
export function WayButton({ way, label, onPress, busy, hint }: { way: 'whatsapp' | 'google'; label: string; onPress: () => void; busy?: boolean; hint?: string }) {
  const t = useTheme();
  const u = useScreenPx();
  const wa = way === 'whatsapp';
  const fg = wa ? t.colors.onWaBtn : t.colors.surface;
  return (
    <Pressable
      onPress={onPress}
      disabled={busy}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityHint={hint}
      style={({ pressed, hovered }: PressState) => [
        {
          flexDirection: 'row',
          alignItems: 'center',
          justifyContent: 'center',
          height: u(52),
          borderRadius: u(14),
          paddingHorizontal: u(48),
          backgroundColor: wa ? t.colors.waBtn : t.colors.ink,
          opacity: busy ? 0.7 : 1,
          transform: [{ scale: pressed ? motion.pressScale : 1 }],
        },
        hovered ? hoverLighten : null,
      ]}
    >
      {busy ? (
        <ActivityIndicator color={fg} />
      ) : (
        <>
          <View style={{ position: 'absolute', left: u(18) }}>
            {wa ? <Icon name="chat" size={u(21)} color={fg} strokeWidth={2.2} /> : <GoogleLogo size={u(21)} />}
          </View>
          <RNText numberOfLines={1} style={tx('700', u(16), fg)}>{label}</RNText>
        </>
      )}
    </Pressable>
  );
}

/** A line with a few words in the middle. */
export function OrLine({ children }: { children: string }) {
  const t = useTheme();
  const u = useScreenPx();
  const line = <View style={{ flex: 1, height: 1, backgroundColor: t.colors.line }} />;
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: u(12), marginTop: u(16), marginBottom: u(14) }}>
      {line}
      <RNText style={tx('500', u(13), t.colors.muted)}>{children}</RNText>
      {line}
    </View>
  );
}

/** A one-line box with its icon inside. A password box gets an eye to show what is typed. */
export function SignInBox({ icon, label, inputRef, bad, ...input }: TextInputProps & { icon: IconName; label: string; inputRef?: React.RefObject<TextInputInstance | null>; bad?: boolean }) {
  const t = useTheme();
  const u = useScreenPx();
  const own = useRef<TextInputInstance>(null);
  const ref = inputRef ?? own;
  const [focused, setFocused] = useState(false);
  const [shown, setShown] = useState(false);
  const secure = Boolean(input.secureTextEntry);
  return (
    <RevealWhen when={focused}>
      <Pressable
        accessible={false}
        tabIndex={-1}
        onPress={() => ref.current?.focus()}
        style={{
          flexDirection: 'row',
          alignItems: 'center',
          gap: u(12),
          height: u(50),
          paddingHorizontal: u(16),
          borderRadius: u(14),
          borderWidth: 1.5,
          borderColor: bad ? t.colors.signal : focused ? t.colors.accent : t.colors.line,
          backgroundColor: t.colors.bg,
        }}
      >
        <Icon name={icon} size={u(20)} color={t.colors.accentDeep} strokeWidth={2} />
        <TextInput
          ref={ref}
          autoCapitalize="none"
          autoCorrect={false}
          placeholder={label}
          accessibilityLabel={label}
          placeholderTextColor={t.colors.muted}
          {...input}
          secureTextEntry={secure && !shown}
          onFocus={() => setFocused(true)}
          onBlur={() => setFocused(false)}
          style={tx('500', u(16), t.colors.ink, { flex: 1, minWidth: 0, padding: 0 })}
        />
        {secure ? (
          <Pressable onPress={() => setShown((v) => !v)} hitSlop={12} accessibilityRole="button" accessibilityLabel={shown ? 'Hide password' : 'Show password'}>
            <Icon name="eye" size={u(20)} color={shown ? t.colors.accentDeep : t.colors.muted} strokeWidth={2} />
          </Pressable>
        ) : null}
      </Pressable>
    </RevealWhen>
  );
}

/** Rises 12 px into place once, a beat after the one before it. Reduce Motion: simply there. */
export function Rise({ order, children }: { order: number; children: ReactNode }) {
  const reduced = useReducedMotion();
  const v = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    if (reduced) {
      v.setValue(1);
      return;
    }
    const anim = Animated.timing(v, { toValue: 1, duration: motion.ui, delay: order * motion.stagger, easing: Easing.out(Easing.quad), useNativeDriver: false });
    anim.start();
    return () => anim.stop();
  }, [v, reduced, order]);
  return (
    <Animated.View style={{ opacity: v, transform: [{ translateY: v.interpolate({ inputRange: [0, 1], outputRange: [12, 0] }) }] }}>
      {children}
    </Animated.View>
  );
}

/** Three quiet rings behind the desktop form: they spread once, then rest. */
export function RestingRings() {
  const t = useTheme();
  const u = useScreenPx();
  const reduced = useReducedMotion();
  const v = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    if (reduced) {
      v.setValue(1);
      return;
    }
    const anim = Animated.timing(v, { toValue: 1, duration: motion.celebrate, easing: Easing.out(Easing.cubic), useNativeDriver: false });
    anim.start();
    return () => anim.stop();
  }, [v, reduced]);
  return (
    <View pointerEvents="none" aria-hidden style={{ position: 'absolute', top: 0, bottom: 0, left: 0, right: 0, overflow: 'hidden', alignItems: 'center', justifyContent: 'center' }}>
      {([[760, 0.3], [980, 0.18], [1200, 0.1]] as const).map(([size, peak]) => (
        <Animated.View
          key={size}
          style={{
            position: 'absolute',
            width: u(size),
            height: u(size),
            borderRadius: u(size),
            borderWidth: 1.5,
            borderColor: t.colors.accent,
            opacity: v.interpolate({ inputRange: [0, 1], outputRange: [0, peak] }),
            transform: [{ scale: v.interpolate({ inputRange: [0, 1], outputRange: [0.6, 1] }) }],
          }}
        />
      ))}
    </View>
  );
}
