import React, { useEffect, useRef } from 'react';
import { Pressable, Animated, Dimensions, Platform, View, type TextStyle, type ViewStyle, type StyleProp } from 'react-native';
import { desktopUi, fontFamilyFor } from '../theme';
import { DESKTOP_MIN_WIDTH } from '../lib/layout';
import { isShortScreen } from '../lib/widthClass';

/**
 * The three helpers every ported screen needs.
 *
 * These were copy-pasted into two dozen screen files during the port from
 * docs/design/. The timings and press scales here are the design's own — don't
 * tune them without changing the design first.
 */

/**
 * True on the website at desktop width: the same answer as `useLayout().desktop`, for code that cannot call a
 * hook (style helpers). It reads the window when called, so a component picks up a resize on its next render.
 */
export function isDesktopWeb(): boolean {
  if (Platform.OS !== 'web') return false;
  const { width, height } = Dimensions.get('window');
  return width >= DESKTOP_MIN_WIDTH && !isShortScreen(height);
}

/**
 * Shorthand for the design's {font-weight, size, color, ...rest} text styles. On desktop web nothing is drawn
 * under 12 px (task 1.27); phones keep the size asked for.
 */
export function tx(weight: string, size: number, color: string, extra?: TextStyle): TextStyle {
  const style: TextStyle = { fontFamily: fontFamilyFor(weight), fontSize: size, color, ...extra };
  const tooSmall = typeof style.fontSize === 'number' && style.fontSize < desktopUi.minFontSize && isDesktopWeb();
  return tooSmall ? { ...style, fontSize: desktopUi.minFontSize } : style;
}

/** What a Pressable's style callback gets: the website also says when the mouse is over it. */
export type PressState = { pressed: boolean; hovered?: boolean };

/** The desktop hover of a filled control: a touch lighter. */
export const hoverLighten = { filter: `brightness(${desktopUi.hoverBrightness})` } as unknown as ViewStyle;

/** The two desktop button heights (task 1.27): `lg` 48 with 12 corners, `md` 40 with 10. */
export type ButtonSize = keyof typeof desktopUi.button;

/** The box of a desktop button; add it over the phone's pill. */
export function desktopButtonBox(size: ButtonSize): ViewStyle {
  const b = desktopUi.button[size];
  return { minHeight: b.height, borderRadius: b.radius, paddingHorizontal: b.padX, paddingVertical: 6 };
}

/** Scale-down press feedback, matching the markup's style-active="{{press}}". */
export function Pressy({
  onPress,
  scaleTo = 0.96,
  style,
  children,
  label,
  disabled,
  containsControls,
  testID,
  hoverStyle,
}: {
  onPress?: () => void;
  scaleTo?: number;
  style?: StyleProp<ViewStyle>;
  children: React.ReactNode;
  /** What a screen reader announces. Defaults to the text inside. */
  label?: string;
  disabled?: boolean;
  /**
   * Set on a Pressy that contains other Pressys. HTML forbids a button inside a
   * button, and react-native-web renders accessibilityRole="button" as a real
   * <button> — so a tappable card wrapping its own actions must not claim the
   * role, or the markup is invalid and the inner controls stop behaving.
   */
  containsControls?: boolean;
  testID?: string;
  /** Added while the mouse is over it (website only; phones have no hover). */
  hoverStyle?: StyleProp<ViewStyle>;
}) {
  return (
    <Pressable
      testID={testID}
      onPress={onPress}
      disabled={disabled}
      // Without these every control in the app is an unlabelled div to a screen
      // reader, and none of them are reachable by keyboard on the web build.
      accessibilityRole={containsControls ? undefined : 'button'}
      accessibilityLabel={label}
      accessibilityState={{ disabled: Boolean(disabled) }}
      style={({ pressed, hovered }: PressState) => [
        style,
        hovered && !disabled ? hoverStyle : null,
        { transform: [{ scale: pressed && !disabled ? scaleTo : 1 }] },
      ]}
    >
      {children}
    </Pressable>
  );
}

/**
 * An invisible bigger tap area for a small control, without changing how it looks (B172). Put it inside the
 * Pressable, which must not clip (no overflow hidden). On the web, where hitSlop does nothing, it is a
 * see-through box reaching `x` / `y` px past the control, so a click there still lands on it; the phones use
 * the Pressable's own hitSlop instead (give it the same x / y).
 */
export function HitArea({ x = 0, y = 0 }: { x?: number; y?: number }) {
  if (Platform.OS !== 'web') return null;
  return <View pointerEvents="auto" aria-hidden style={{ position: 'absolute', top: -y, bottom: -y, left: -x, right: -x }} />;
}

/**
 * Fades + slides content in on mount, ~ the markup's tdFade/tdIn keyframes.
 * Runs once on mount by design — re-running it on every prop change would make
 * list rows flicker as their data refreshes. Stops the animation on unmount.
 */
export function FadeIn({
  children,
  duration = 260,
  delay = 0,
  translateY = 0,
  style,
}: {
  children: React.ReactNode;
  duration?: number;
  delay?: number;
  translateY?: number;
  style?: StyleProp<ViewStyle>;
}) {
  const opacity = useRef(new Animated.Value(0)).current;
  const ty = useRef(new Animated.Value(translateY)).current;
  useEffect(() => {
    const anim = Animated.parallel([
      Animated.timing(opacity, { toValue: 1, duration, delay, useNativeDriver: Platform.OS !== 'web' }),
      Animated.timing(ty, { toValue: 0, duration, delay, useNativeDriver: Platform.OS !== 'web' }),
    ]);
    anim.start();
    return () => anim.stop();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return (
    <Animated.View style={[style, { opacity, transform: [{ translateY: ty }] }]}>
      {children}
    </Animated.View>
  );
}
