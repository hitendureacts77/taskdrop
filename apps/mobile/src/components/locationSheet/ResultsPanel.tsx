import { View, Text as RNText, Pressable, ScrollView } from 'react-native';
import { useTheme } from '../../providers/ThemeProvider';
import { tx } from '../primitives';
import { addressTagLabel, type PickedPlace } from '../../lib/location';
import { PinIcon } from './icons';

/** The results (or recent places) list floating over the map while the search is open. */
export function ResultsPanel({
  topInset,
  query,
  recents,
  results,
  searching,
  provider,
  chooseResult,
}: {
  topInset: number;
  query: string;
  recents: PickedPlace[];
  results: PickedPlace[] | null;
  searching: boolean;
  provider: string;
  chooseResult: (place: PickedPlace) => void;
}) {
  const t = useTheme();
  const tagOf = (place: PickedPlace) => addressTagLabel(place.details);

  const listRow = (place: PickedPlace, key: string, muted = false) => (
    <Pressable
      key={key}
      onPress={() => chooseResult(place)}
      accessibilityRole="button"
      accessibilityLabel={place.label}
      style={({ pressed }) => ({
        flexDirection: 'row',
        alignItems: 'center',
        gap: 12,
        paddingVertical: 14,
        paddingHorizontal: 16,
        backgroundColor: pressed ? t.colors.surface2 : 'transparent',
      })}
    >
      <PinIcon color={muted ? t.colors.muted : t.colors.accentDeep} />
      <View style={{ flex: 1 }}>
        {tagOf(place) && (
          <RNText style={tx('700', 13, t.colors.ink)}>{tagOf(place)}</RNText>
        )}
        <RNText
          style={tx('400', tagOf(place) ? 13 : 15, tagOf(place) ? t.colors.muted : t.colors.ink, {
            marginTop: tagOf(place) ? 2 : 0,
          })}
          numberOfLines={2}
        >
          {place.label}
        </RNText>
      </View>
    </Pressable>
  );

  return (
    <View
      style={{
        position: 'absolute',
        left: 12,
        right: 12,
        top: topInset + 62,
        maxHeight: '55%',
        backgroundColor: t.colors.bg,
        borderRadius: 14,
        borderWidth: 1,
        borderColor: t.colors.line,
        overflow: 'hidden',
        shadowColor: '#000',
        shadowOpacity: 0.16,
        shadowRadius: 12,
        shadowOffset: { width: 0, height: 4 },
        elevation: 4,
      }}
    >
      <ScrollView showsVerticalScrollIndicator={false} keyboardShouldPersistTaps="handled">
        {query.trim().length < 2 && recents.length > 0 && (
          <>
            <RNText
              style={tx('400', 11, t.colors.muted, {
                letterSpacing: 1.5,
                paddingHorizontal: 16,
                paddingTop: 14,
                paddingBottom: 4,
              })}
            >
              RECENT
            </RNText>
            {recents
              .filter((r) => r.lat != null && r.lng != null)
              .map((r, i) => listRow(r, `recent-${i}`, true))}
          </>
        )}

        {query.trim().length < 2 && recents.length === 0 && (
          <RNText style={tx('400', 13, t.colors.muted, { padding: 16, lineHeight: 19 })}>
            Type an area and pick it from the list — the map will move there, and you can
            still drag the pin to the exact spot.
          </RNText>
        )}

        {results?.map((r, i) => listRow(r, `hit-${i}`))}

        {results?.length === 0 && !searching && (
          <RNText style={tx('400', 13, t.colors.muted, { padding: 16, lineHeight: 19 })}>
            Nothing matched “{query.trim()}”. Close this and drag the map instead — the pin is
            what gets saved, not the text.
          </RNText>
        )}

        {(results?.length ?? 0) > 0 && (
          <RNText
            style={tx('400', 11, t.colors.muted, {
              paddingHorizontal: 16,
              paddingVertical: 10,
            })}
          >
            {provider === 'google' ? 'Results from Google Maps.' : 'Results from OpenStreetMap.'}
          </RNText>
        )}
      </ScrollView>
    </View>
  );
}
