import { ActivityIndicator, Pressable, Text as RNText, View } from 'react-native';
import { useTheme } from '../providers/ThemeProvider';
import { tx } from './primitives';
import { Icon } from './Icon';

/**
 * The Google-Maps-style "My location" button, one for every TaskDrop map (plan 1.30 D).
 * Round, white, soft shadow. Outline target normally; solid blue target while the map is centred on you.
 * Lives in the map's bottom-right corner; the caller passes where.
 */
export function LocateButton({
  on,
  busy,
  note,
  onPress,
  right,
  bottom,
  size = 44,
  blue,
}: {
  on: boolean;
  busy: boolean;
  note: string | null;
  onPress: () => void;
  right: number;
  bottom: number;
  size?: number;
  blue: string;
}) {
  const t = useTheme();
  return (
    <View pointerEvents="box-none" style={{ position: 'absolute', right, bottom, alignItems: 'flex-end', gap: 8, zIndex: 20 }}>
      {note ? (
        <View accessibilityLiveRegion="polite" style={{ backgroundColor: t.colors.ink, borderRadius: 999, paddingHorizontal: 12, paddingVertical: 6 }}>
          <RNText style={tx('600', 12, t.colors.bg)}>{note}</RNText>
        </View>
      ) : null}
      <Pressable
        onPress={onPress}
        accessibilityRole="button"
        accessibilityLabel="My location"
        accessibilityState={{ busy, selected: on }}
        style={{
          width: size,
          height: size,
          borderRadius: size / 2,
          backgroundColor: t.colors.bg,
          alignItems: 'center',
          justifyContent: 'center',
          shadowColor: '#000',
          shadowOpacity: 0.28,
          shadowRadius: 8,
          shadowOffset: { width: 0, height: 3 },
          elevation: 5,
        }}
      >
        {busy ? <ActivityIndicator size="small" color={blue} /> : <Icon name={on ? 'locateOn' : 'locate'} size={22} color={on ? blue : t.colors.ink} />}
      </Pressable>
    </View>
  );
}
