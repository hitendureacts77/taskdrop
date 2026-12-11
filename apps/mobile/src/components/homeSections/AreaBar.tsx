import { View, Text as RNText, Pressable, Platform } from 'react-native';
import { useTheme } from '../../providers/ThemeProvider';
import { Icon } from '../Icon';
import { pickedPlaceName, roughPlace } from '../../lib/place';
import { tx } from '../primitives';

/**
 * Where you are, like a delivery app: the area in bold, a line under it, tap
 * to search or use your location. Both sides of the app show it -- workers to
 * find jobs near them, posters to reach workers near them. `right`: the live pill (task 1.19 F).
 */
/** The least room the area (pin, place name, line under it) gets beside the live pill before the pill wraps.
 *  The web needs less, to keep the pill on the same row at 390 wide as the Android app does; the place name stays whole. */
const AREA_MIN = Platform.OS === 'web' ? 155 : 210;

export function AreaBar({
  label,
  sub,
  onPress,
  flush = false,
  pending = false,
  inHeader = false,
  right,
}: {
  label: string | null;
  /** The area is still being read: say so, rather than asking for one. */
  pending?: boolean;
  sub: (area: string | null, areaName: string | null) => string;
  onPress: () => void;
  /** Already inside a padded column. */
  flush?: boolean;
  /** Drawn in the desktop page header's left slot (D31 web boards): just the picker, no row around it. */
  inHeader?: boolean;
  /** Beside the area, on the right of the row (the live pill). */
  right?: React.ReactNode;
}) {
  const t = useTheme();
  const area = label ? roughPlace(label) : null;
  // B176: the header names the place they picked ("Madhapur, Ward 104 Kondapur, ..." is Madhapur).
  const areaName = label ? pickedPlaceName(label) : null;
  const bar = (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={area ? `Your area: ${area}. Change` : 'Set your area'}
      style={({ pressed }) => ({
        // Owner, 28 Nov: the area comes first. It keeps at least AREA_MIN px, so on a phone the live pill drops to its
        // own line under it rather than squeezing the place name to nothing.
        flexGrow: inHeader ? undefined : 1,
        flexShrink: inHeader ? undefined : 1,
        flexBasis: inHeader ? undefined : AREA_MIN,
        minWidth: 0,
        alignSelf: inHeader ? 'flex-start' : undefined,
        flexDirection: 'row',
        alignItems: 'center',
        paddingVertical: inHeader ? 0 : 6,
        gap: 10,
        opacity: pressed ? 0.7 : 1,
      })}
    >
      <View style={{ width: 36, height: 36, borderRadius: 999, backgroundColor: t.colors.accentSoft, alignItems: 'center', justifyContent: 'center' }}>
        <Icon name="pin" size={17} color={t.colors.accentDeep} />
      </View>
      <View style={inHeader ? { flexShrink: 1 } : { flex: 1, minWidth: 0 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
          <RNText style={tx('800', 16, t.colors.ink, { letterSpacing: -0.2, flexShrink: 1 })} numberOfLines={1}>
            {areaName ?? (pending ? 'Finding your area…' : 'Set your location')}
          </RNText>
          <View style={{ transform: [{ rotate: '90deg' }] }}>
            <Icon name="chevronRight" size={14} color={t.colors.ink} />
          </View>
        </View>
        <RNText style={tx('400', 12.5, t.colors.muted, { marginTop: 1 })} numberOfLines={1}>
          {sub(area, areaName)}
        </RNText>
      </View>
    </Pressable>
  );
  // The Android app is offered in the desktop side menu now (D31), not beside the area.
  if (inHeader) return bar;
  return (
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', columnGap: 10, rowGap: 6, marginHorizontal: flush ? 0 : 20, marginTop: 4 }}>
      {bar}
      {right}
    </View>
  );
}

// ------------------------------------------------------------- earning ------
