import { useEffect, useRef } from 'react';
import { Platform, View, Text as RNText, Animated, type StyleProp, type ViewStyle } from 'react-native';
import { AppHeader } from '../../components/AppHeader';
import { Pressy, tx } from '../../components/primitives';
import { useTheme } from '../../providers/ThemeProvider';
import { useLayout } from '../../lib/layout';
import { DesktopPageHeader } from '../../navigation/DesktopPage';
import { useDesktopHeaderPortal } from '../../components/pageHeader';

/** How long a view takes to fade in; shorter, and without the small rise, under reduced motion. */
export const VIEW_FADE_MS = 180;
export const VIEW_FADE_REDUCED_MS = 120;
/**
 * The header of the list pages. The map fills the whole area beside the menu,
 * so the screen host draws no page header here; the lists bring their own.
 */
export function ExploreHeader({ title = true }: { title?: boolean }) {
  const { desktop } = useLayout();
  // `title={false}` when the page draws its own TabTitle, so desktop does not say "Explore" twice.
  return desktop ? <DesktopPageHeader screen="explore" showDefaultTitle={title} /> : <AppHeader />;
}

/** Desktop Find work: draws its title, search bar and List / Map switch into the page header (D31 board). */
export function FindWorkHeader({ search, onMap }: { search: React.ReactNode; onMap: () => void }) {
  const portal = useDesktopHeaderPortal({
    title: 'Find work',
    subtitle: 'Every open task, near you and online',
    center: search,
    right: <ViewSwitch onMap={onMap} />,
  });
  return <>{portal}</>;
}

/** The list page, built once and then only hidden, fading in each time it is shown. */
export function ViewSwap({ on, reduced, style, children }: { on: boolean; reduced: boolean; style: StyleProp<ViewStyle>; children: React.ReactNode }) {
  const opacity = useRef(new Animated.Value(0)).current;
  const rise = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    if (!on) return;
    const ms = reduced ? VIEW_FADE_REDUCED_MS : VIEW_FADE_MS;
    opacity.setValue(0);
    rise.setValue(reduced ? 0 : 8);
    const anim = Animated.parallel([
      Animated.timing(opacity, { toValue: 1, duration: ms, useNativeDriver: Platform.OS !== 'web' }),
      Animated.timing(rise, { toValue: 0, duration: ms, useNativeDriver: Platform.OS !== 'web' }),
    ]);
    anim.start();
    return () => anim.stop();
  }, [on, reduced, opacity, rise]);
  return (
    <Animated.View style={[{ flex: 1, display: on ? 'flex' : 'none' }, style, { opacity, transform: [{ translateY: rise }] }]}>
      {children}
    </Animated.View>
  );
}

/** The one List / Map switch (design D21): List is where you are, Map opens the full map. */
export function ViewSwitch({ onMap, view = 'list', onList }: { onMap?: () => void; view?: 'list' | 'map'; onList?: () => void }) {
  const t = useTheme();
  const seg = (label: string, on: boolean, onPress?: () => void) => (
    <Pressy
      key={label}
      onPress={onPress}
      label={on ? label + ' view, selected' : 'Show the ' + label.toLowerCase()}
      scaleTo={0.95}
      style={{
        height: 34,
        paddingHorizontal: 14,
        borderRadius: 11,
        justifyContent: 'center',
        backgroundColor: on ? t.colors.line : 'transparent',
      }}
    >
      <RNText style={tx(on ? '800' : '700', 13, on ? t.colors.ink : t.colors.muted)}>{label}</RNText>
    </Pressy>
  );
  return (
    <View
      accessibilityRole="tablist"
      style={{ flexDirection: 'row', padding: 3, borderRadius: 14, backgroundColor: t.colors.surface2, borderWidth: 1, borderColor: t.colors.line }}
    >
      {seg('List', view === 'list', view === 'list' ? undefined : onList)}
      {seg('Map', view === 'map', view === 'map' ? undefined : onMap)}
    </View>
  );
}
