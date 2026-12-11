import { Text as RNText, Pressable, ActivityIndicator } from 'react-native';
import { useTheme } from '../../providers/ThemeProvider';
import { tx } from '../primitives';
import { CrosshairIcon } from './icons';

/** Current-location button, sitting just above the address panel. */
export function LocateButton({
  blocked,
  locating,
  panelHeight,
  fixLocation,
  findMe,
}: {
  blocked: boolean;
  locating: boolean;
  panelHeight: number;
  fixLocation: () => Promise<void>;
  findMe: () => Promise<boolean>;
}) {
  const t = useTheme();
  return (
    <Pressable
      onPress={() => void (blocked ? fixLocation() : findMe())}
      accessibilityRole="button"
      accessibilityLabel={blocked ? 'Turn on location' : 'Move the map to my current location'}
      style={({ pressed }) => ({
        position: 'absolute',
        right: 14,
        bottom: panelHeight + 14,
        flexDirection: 'row',
        alignItems: 'center',
        gap: 8,
        paddingHorizontal: 14,
        paddingVertical: 11,
        borderRadius: 999,
        backgroundColor: t.colors.bg,
        borderWidth: 1,
        borderColor: t.colors.line,
        shadowColor: '#000',
        shadowOpacity: 0.18,
        shadowRadius: 10,
        shadowOffset: { width: 0, height: 3 },
        elevation: 4,
        transform: [{ scale: pressed ? 0.96 : 1 }],
      })}
    >
      {locating ? (
        <ActivityIndicator size="small" color={t.colors.accent} />
      ) : (
        <CrosshairIcon color={t.colors.accentDeep} />
      )}
      <RNText style={tx('700', 13, blocked ? t.colors.signalDeep : t.colors.accentDeep)}>
        {locating ? 'Locating…' : blocked ? 'Turn on location' : 'Use my location'}
      </RNText>
    </Pressable>
  );
}
