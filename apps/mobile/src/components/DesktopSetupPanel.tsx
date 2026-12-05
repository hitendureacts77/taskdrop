import { View, Text as RNText, Pressable } from 'react-native';
import { useTheme } from '../providers/ThemeProvider';
import { useLayout } from '../lib/layout';
import { KeyboardScrollView } from './KeyboardScrollView';
import { tx } from './primitives';
import { desktopUi } from '../theme';

/**
 * The first-run forms on a desktop (task 1.27, professional UI pass): setting up the account, picking a username.
 * One 440 px column on a card, centred in the window, with the step's progress at the top of the card (aligned with
 * the form, not in a box beside it), labels above the fields and one full-width 48 px main button at the foot.
 * Sizes are screen px (`u`): the page is zoomed on a desktop. Phones and tablets never draw this.
 */

/** Screen px to layout px on the desktop page. */
export function useDeskPx() {
  const { scale } = useLayout();
  return (n: number) => n / scale;
}

/** The main button of a first-run form on a desktop: 48 tall, radius 12, no glow (task 1.27 standard). */
export function useDeskMainButton() {
  const u = useDeskPx();
  const b = desktopUi.button.lg;
  return { minHeight: u(b.height), borderRadius: u(b.radius), paddingVertical: 0, shadowOpacity: 0 } as const;
}

export function DesktopSetupPanel({
  step,
  total,
  onBack,
  actions,
  bare = false,
  children,
}: {
  /** 1-based step, with `total`, draws the progress row; leave both out for a one-step form. */
  step?: number;
  total?: number;
  /** Shown as "Back" at the right of the progress row. */
  onBack?: () => void;
  /** The button(s) at the foot of the card, full width. */
  actions?: React.ReactNode;
  /** Inside the signed-out frame (already a plain 440 px column on a white panel): no card of its own. */
  bare?: boolean;
  children: React.ReactNode;
}) {
  const t = useTheme();
  const u = useDeskPx();
  const progress = step !== undefined && total !== undefined && total > 1;
  return (
    <KeyboardScrollView
      style={{ flex: 1 }}
      contentContainerStyle={{ flexGrow: 1, alignItems: 'center', justifyContent: 'center', paddingVertical: u(24) }}
      keyboardShouldPersistTaps="handled"
    >
      <View
        style={
          bare
            ? { width: '100%', maxWidth: u(desktopUi.formMaxWidth) }
            : {
                width: '100%',
                maxWidth: u(desktopUi.formMaxWidth + 2 * 40),
                backgroundColor: t.colors.surface,
                borderRadius: u(desktopUi.radius.card),
                borderWidth: 1,
                borderColor: t.colors.line,
                paddingHorizontal: u(40),
                paddingVertical: u(36),
              }
        }
      >
        {progress ? (
          <View style={{ marginBottom: u(28) }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', minHeight: u(24) }}>
              <RNText style={tx('600', u(desktopUi.type.label.fontSize), t.colors.muted)}>{`Step ${step} of ${total}`}</RNText>
              {onBack ? (
                <Pressable onPress={onBack} accessibilityRole="button" accessibilityLabel="Back" hitSlop={10}>
                  <RNText style={tx('700', u(13), t.colors.accentDeep)}>Back</RNText>
                </Pressable>
              ) : null}
            </View>
            <View
              style={{ flexDirection: 'row', gap: u(6), marginTop: u(10) }}
              accessibilityRole="progressbar"
              accessibilityLabel={`Step ${step} of ${total}`}
            >
              {Array.from({ length: total }, (_, i) => (
                <View key={i} style={{ flex: 1, height: u(4), borderRadius: u(2), backgroundColor: i < step ? t.colors.accentDeep : t.colors.surface2 }} />
              ))}
            </View>
          </View>
        ) : null}
        {children}
        {actions ? <View style={{ marginTop: u(28), gap: u(8) }}>{actions}</View> : null}
      </View>
    </KeyboardScrollView>
  );
}
