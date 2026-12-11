import type { ReactNode } from 'react';
import { View, Text as RNText } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTheme } from '../../providers/ThemeProvider';
import { JobsMap } from '../JobsMap';
import { FadeIn, Pressy, tx } from '../primitives';
import { useReducedMotion } from '../../lib/motion';
import { INDIA_CENTRE, INDIA_ZOOM, noPick } from './shared';

/** No area yet: a real map of the whole country (no pins, nothing fetched), with a card that asks for an area. */
export function NoAreaMap({
  mode,
  header,
  leading,
  hasTabHeader,
  bottomInset,
  onUseLocation,
  onChooseArea,
}: {
  mode: 'jobs' | 'people';
  /** The tab header box above the map (null on the route). */
  header: ReactNode;
  /** The close X (route) or List pill (tab) control, drawn over the map when there is no tab header. */
  leading: ReactNode;
  hasTabHeader: boolean;
  bottomInset: number;
  onUseLocation?: () => void;
  onChooseArea?: () => void;
}) {
  const t = useTheme();
  const insets = useSafeAreaInsets();
  const reduced = useReducedMotion();
  return (
    <View style={{ flex: 1, backgroundColor: t.colors.surface2 }}>
      {header}
      <View style={{ flex: 1, marginBottom: bottomInset }}>
        <JobsMap
          me={null}
          pins={[]}
          selectedId={null}
          onSelect={noPick}
          tone={mode}
          startAt={INDIA_CENTRE}
          startZoom={INDIA_ZOOM}
          // Keeps the country in the part the "List" pill above and the card below leave uncovered.
          fill={{ top: (hasTabHeader ? 0 : insets.top) + (hasTabHeader ? 16 : 70), bottom: 190 + insets.bottom }}
        />
        {hasTabHeader ? null : <View style={{ position: 'absolute', left: 16, top: insets.top + 10 }}>{leading}</View>}
        <View pointerEvents="box-none" style={{ position: 'absolute', left: 16, right: 16, bottom: insets.bottom + 24, alignItems: 'center' }}>
          <FadeIn {...(reduced ? { duration: 120 } : { duration: 280, translateY: 24 })} style={{ width: '100%', maxWidth: 360 }}>
            <View
              style={{
                width: '100%',
                borderRadius: 24,
                backgroundColor: t.colors.surface,
                borderWidth: 1,
                borderColor: t.colors.line,
                padding: 24,
                gap: 16,
                alignItems: 'center',
                shadowColor: '#000',
                shadowOpacity: 0.2,
                shadowRadius: 16,
                shadowOffset: { width: 0, height: 6 },
                elevation: 6,
              }}
            >
              <RNText accessibilityRole="header" style={tx('800', 18, t.colors.ink, { textAlign: 'center', letterSpacing: -0.3 })}>
                Turn on location to see what's around you
              </RNText>
              {onUseLocation ? (
                <Pressy onPress={onUseLocation} label="Use my location" style={{ height: 46, paddingHorizontal: 22, borderRadius: 23, backgroundColor: t.colors.btn, alignItems: 'center', justifyContent: 'center' }}>
                  <RNText style={tx('800', 14, t.colors.onBtn)}>Use my location</RNText>
                </Pressy>
              ) : null}
              {onChooseArea ? (
                <Pressy onPress={onChooseArea} label="Type my area" style={{ height: 46, paddingHorizontal: 22, borderRadius: 23, borderWidth: 1.5, borderColor: t.colors.line, alignItems: 'center', justifyContent: 'center' }}>
                  <RNText style={tx('800', 14, t.colors.ink)}>Type my area</RNText>
                </Pressy>
              ) : null}
            </View>
          </FadeIn>
        </View>
      </View>
    </View>
  );
}
