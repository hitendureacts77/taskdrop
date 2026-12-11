import React from 'react';
import { View, Text as RNText, Pressable, Platform } from 'react-native';
import { useTheme } from '../../providers/ThemeProvider';
import { Icon } from '../Icon';
import { tx } from '../primitives';
import { useLayout } from '../../lib/layout';
import { NativeHeader } from '../NativeHeader';
import { useDesktopHeaderPortal } from '../pageHeader';
import { IconButton } from './IconButton';

/** True on the phone apps, where a pushed screen's header (back arrow, title, right-hand control) is the system's. */
export const systemHeader = Platform.OS !== 'web';

/**
 * The back arrow of a pushed screen that lays out its own title. Web: the in-page button. Phones: the system
 * header carries it, with the optional title and right-hand control, so nothing is drawn in the page.
 */
export function BackButton({
  onBack,
  title = '',
  right,
  titleView,
}: {
  onBack: () => void;
  title?: string;
  right?: React.ReactNode;
  titleView?: React.ReactNode;
}) {
  // Desktop web: only the back link moves, into the page header; the screen keeps its own title (and its own
  // right-hand control, which the web always drew in the page).
  const desktopHeader = useDesktopHeaderPortal({ onBack });
  const { desktop } = useLayout();
  if (systemHeader) return <NativeHeader title={title} right={right} titleView={titleView} />;
  if (desktopHeader !== undefined) return <>{desktopHeader}</>;
  // A desktop page with no page header keeps its boxed button.
  if (desktop) return <IconButton icon="back" label="Back" onPress={onBack} />;
  return <BackArrow onBack={onBack} />;
}

/** Website under desktop width: the plain arrow of the Android app's system header, not a boxed button. */
function BackArrow({ onBack }: { onBack: () => void }) {
  const t = useTheme();
  return (
    <Pressable
      onPress={onBack}
      accessibilityRole="button"
      accessibilityLabel="Back"
      // A 48 px target that takes only 24 px of the row (and 40 of its height).
      style={({ pressed }) => ({ width: 48, height: 48, marginHorizontal: -12, marginVertical: -4, alignItems: 'center', justifyContent: 'center', opacity: pressed ? 0.6 : 1 })}
    >
      <Icon name="arrowLeft" size={24} color={t.colors.ink} strokeWidth={2} />
    </Pressable>
  );
}

/** Back arrow + title row for pushed (non-tab) screens. */
export function TopBar({
  title,
  onBack,
  right,
  subtitle,
}: {
  title: string;
  onBack: () => void;
  right?: React.ReactNode;
  subtitle?: string;
}) {
  const t = useTheme();
  // Desktop web: the back link, title, subtitle and right-hand control go into the page header instead.
  const desktopHeader = useDesktopHeaderPortal({ title, subtitle, onBack, right });
  const { desktop } = useLayout();
  // Phones: the system header carries the back arrow, title and right-hand control; only the subtitle stays in the page.
  if (Platform.OS !== 'web') {
    return (
      <>
        <NativeHeader title={title} right={right} />
        {subtitle ? (
          <RNText style={tx('400', 12, t.colors.muted, { paddingHorizontal: 20, paddingBottom: 8 })} numberOfLines={1}>
            {subtitle}
          </RNText>
        ) : null}
      </>
    );
  }
  if (desktopHeader !== undefined) return <>{desktopHeader}</>;
  return (
    <View
      style={
        desktop
          ? { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 16, paddingTop: 8, paddingBottom: 12 }
          : { flexDirection: 'row', alignItems: 'center', gap: 20, paddingLeft: 16, paddingRight: 20, minHeight: 56, paddingVertical: 8 }
      }
    >
      {desktop ? <IconButton icon="back" label="Back" onPress={onBack} /> : <BackArrow onBack={onBack} />}
      <View style={{ flex: 1, minWidth: 0 }}>
        <RNText accessibilityRole="header" style={desktop ? tx('800', 20, t.colors.ink, { letterSpacing: -0.5 }) : tx('800', 18, t.colors.ink)} numberOfLines={1}>
          {title}
        </RNText>
        {subtitle ? (
          <RNText style={tx('400', 12, t.colors.muted, { marginTop: 2 })} numberOfLines={1}>
            {subtitle}
          </RNText>
        ) : null}
      </View>
      {right}
    </View>
  );
}
