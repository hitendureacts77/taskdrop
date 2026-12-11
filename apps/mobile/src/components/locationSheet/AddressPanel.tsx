import { View, Text as RNText, Pressable, Animated } from 'react-native';
import { useTheme } from '../../providers/ThemeProvider';
import { tx } from '../primitives';
import { openLocationSettings } from '../../lib/location';

/** The address panel: always there, always the truth. */
export function AddressPanel({
  rise,
  bottomInset,
  setPanelHeight,
  naming,
  pinLabel,
  pin,
  note,
  setNote,
  blocked,
  blockedKind,
  confirmPin,
}: {
  rise: Animated.Value;
  bottomInset: number;
  setPanelHeight: (h: number) => void;
  naming: boolean;
  pinLabel: string;
  pin: { lat: number; lng: number };
  note: string | null;
  setNote: (n: string | null) => void;
  blocked: boolean;
  blockedKind: 'services-off' | 'blocked' | null;
  confirmPin: () => void;
}) {
  const t = useTheme();
  return (
    <Animated.View
      onLayout={(e) => setPanelHeight(Math.round(e.nativeEvent.layout.height))}
      style={{
        position: 'absolute',
        left: 0,
        right: 0,
        bottom: 0,
        paddingHorizontal: 20,
        paddingTop: 18,
        paddingBottom: bottomInset + 6,
        backgroundColor: t.colors.bg,
        borderTopLeftRadius: 22,
        borderTopRightRadius: 22,
        shadowColor: '#000',
        shadowOpacity: 0.14,
        shadowRadius: 16,
        shadowOffset: { width: 0, height: -4 },
        elevation: 12,
        transform: [
          { translateY: rise.interpolate({ inputRange: [0, 1], outputRange: [220, 0] }) },
        ],
      }}
    >
      <RNText style={tx('400', 10, t.colors.muted, { letterSpacing: 1.4 })}>
        PIN IS ON
      </RNText>
      <RNText style={tx('800', 17, t.colors.ink, { marginTop: 5, letterSpacing: -0.3 })} numberOfLines={2}>
        {naming ? 'Working out where that is…' : pinLabel || 'Drag the map to set your spot'}
      </RNText>
      <RNText style={tx('400', 11, t.colors.muted, { marginTop: 4 })}>
        {pin.lat.toFixed(5)}, {pin.lng.toFixed(5)}
      </RNText>

      {note && (
        <View style={{ marginTop: 10 }}>
          <RNText style={tx('600', 12, t.colors.signalDeep, { lineHeight: 17 })}>{note}</RNText>
          {blocked && (
            <Pressable
              onPress={() => {
                void openLocationSettings(blockedKind ?? undefined).then((opened) => {
                  if (!opened) {
                    // A browser will not let a page open its own permission
                    // settings, so say where the control actually is.
                    setNote(
                      'Allow Location for this site in your browser settings, then reload. Some in-app browsers cannot grant it at all — open the site in Chrome or Safari instead.',
                    );
                  }
                });
              }}
              accessibilityRole="button"
              accessibilityLabel="Open location settings"
              style={({ pressed }) => ({
                alignSelf: 'flex-start',
                marginTop: 9,
                paddingHorizontal: 14,
                paddingVertical: 9,
                borderRadius: 999,
                borderWidth: 1,
                borderColor: t.colors.line,
                backgroundColor: t.colors.surface,
                transform: [{ scale: pressed ? 0.96 : 1 }],
              })}
            >
              <RNText style={tx('700', 12, t.colors.accentDeep)}>Open settings</RNText>
            </Pressable>
          )}
        </View>
      )}

      <Pressable
        onPress={confirmPin}
        accessibilityRole="button"
        accessibilityLabel="Confirm this location"
        style={({ pressed }) => ({
          marginTop: 14,
          backgroundColor: t.colors.btn,
          borderRadius: 999,
          paddingVertical: 15,
          alignItems: 'center',
          transform: [{ scale: pressed ? 0.97 : 1 }],
        })}
      >
        <RNText style={tx('700', 15, t.colors.onAccent)}>Confirm location</RNText>
      </Pressable>
    </Animated.View>
  );
}
