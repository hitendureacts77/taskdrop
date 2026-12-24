import { Linking, Pressable, Text as RNText, View } from 'react-native';
import * as Clipboard from 'expo-clipboard';
import { useApp } from '../providers/AppStateProvider';
import { useTheme } from '../providers/ThemeProvider';
import type { ExactPlace } from '../lib/exactPlace';
import { Icon } from './Icon';
import { tx } from './primitives';

/** "Open in Google Maps" and Copy, for the place the hired worker has to go to. */
export function PlaceButtons({ place }: { place: ExactPlace }) {
  const t = useTheme();
  const { flash } = useApp();
  const box = { height: 44, borderRadius: 12, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 7 } as const;
  const open = () => void Linking.openURL(place.url).catch(() => flash('Could not open the map'));
  const copy = () =>
    void Clipboard.setStringAsync(place.copy)
      .then(() => flash(place.pinOnly ? 'Map link copied' : 'Address copied'))
      .catch(() => flash('Could not copy'));
  return (
    <View style={{ flexDirection: 'row', gap: 8, marginTop: 12, maxWidth: 420 }}>
      <Pressable
        onPress={open}
        accessibilityRole="link"
        accessibilityLabel="Open in Google Maps"
        style={({ pressed }) => ({ ...box, flex: 1, backgroundColor: t.colors.btn, opacity: pressed ? 0.85 : 1 })}
      >
        <Icon name="pin" size={15} color={t.colors.onBtn} />
        <RNText style={tx('700', 13.5, t.colors.onBtn)} numberOfLines={1}>Open in Google Maps</RNText>
      </Pressable>
      <Pressable
        onPress={copy}
        accessibilityRole="button"
        accessibilityLabel={place.pinOnly ? 'Copy the map link' : 'Copy the address'}
        style={({ pressed }) => ({ ...box, paddingHorizontal: 16, borderWidth: 1, borderColor: t.colors.line, backgroundColor: pressed ? t.colors.surface2 : t.colors.surface })}
      >
        <Icon name="copy" size={15} color={t.colors.ink} />
        <RNText style={tx('700', 13.5, t.colors.ink)}>Copy</RNText>
      </Pressable>
    </View>
  );
}

/** The strip under the task at the top of the chat: where the hired worker has to go. */
export function ChatPlace({ place }: { place: ExactPlace }) {
  const t = useTheme();
  return (
    <View
      testID="chat-place"
      style={{ backgroundColor: t.colors.surface, borderBottomWidth: 1, borderBottomColor: t.colors.line, paddingHorizontal: 16, paddingTop: 12, paddingBottom: 14 }}
    >
      <View style={{ flexDirection: 'row', gap: 11 }}>
        <View style={{ width: 34, height: 34, borderRadius: 10, backgroundColor: t.colors.accentSoft, alignItems: 'center', justifyContent: 'center' }}>
          <Icon name="pin" size={16} color={t.colors.accentDeep} />
        </View>
        <View style={{ flex: 1, minWidth: 0 }}>
          <RNText style={tx('600', 12, t.colors.muted)}>Where to go</RNText>
          <RNText selectable style={tx('700', 14, t.colors.ink, { lineHeight: 20, marginTop: 2 })} numberOfLines={4}>{place.text}</RNText>
          {place.pinOnly ? (
            <RNText style={tx('400', 12, t.colors.muted, { lineHeight: 17, marginTop: 2 })}>The exact spot opens in the map.</RNText>
          ) : null}
        </View>
      </View>
      <PlaceButtons place={place} />
    </View>
  );
}
