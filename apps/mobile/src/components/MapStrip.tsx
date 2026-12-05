import { View, Text as RNText } from 'react-native';
import { useTheme } from '../providers/ThemeProvider';
import { Pressy, tx } from './primitives';
import { useLayout } from '../lib/layout';
import { Shimmer } from './kit';
import { UpdatingDot } from './HomeExtras';

/** A soft shimmer with the area name, laid over the map box until its tiles arrive. */
function MapShade({ name }: { name: string }) {
  const t = useTheme();
  return (
    <View pointerEvents="none" style={{ position: 'absolute', left: 0, right: 0, top: 0, bottom: 0 }}>
      <Shimmer height={STRIP_HEIGHT} style={{ borderRadius: 0 }} />
      <RNText style={tx('700', 12, t.colors.muted, { position: 'absolute', right: 14, bottom: 10 })} numberOfLines={1}>
        {name} map loading…
      </RNText>
    </View>
  );
}

/** The map is the hero of the card (owner, 5 Dec): tall, with the words in a small card floating over its bottom. */
export const STRIP_HEIGHT = 280;
/** Room kept clear of pins under the floating text card, so the map centres its pins in what is left above it. */
export const STRIP_FILL = { top: 0, bottom: 128 } as const;

/**
 * The Home map card shared by Earn (jobs) and Hire (helpers): a short live map with what is near over its
 * left side and "Open the map". Colours come from the mode's tokens, so Earn is blue and Hire is jade.
 */
export function MapStrip({
  map,
  kicker,
  title,
  titleLabel,
  onTitle,
  sub,
  subMuted = false,
  onOpenMap,
  testID,
  shade,
  updating = false,
  height = STRIP_HEIGHT,
  topLeft,
}: {
  map: React.ReactNode;
  kicker: string;
  title: string;
  /** With onTitle, the title is a button (Earn: tap to change the distance). */
  titleLabel?: string;
  onTitle?: () => void;
  sub: string;
  subMuted?: boolean;
  onOpenMap: () => void;
  testID?: string;
  /** The area name over a soft shimmer while the map tiles load (J7). */
  shade?: string | null;
  /** The figures are the last known ones; fresh ones are on the way (J7). */
  updating?: boolean;
  /** Taller map (Earn Home, task 1.29). */
  height?: number;
  /** A control floating over the map's top left (Earn: the Tasks | Workers switch). */
  topLeft?: React.ReactNode;
}) {
  const t = useTheme();
  const { desktop } = useLayout();
  const titleText = (
    <RNText style={tx('800', 17, t.colors.ink, { letterSpacing: -0.3 })} numberOfLines={1}>
      {title}
    </RNText>
  );
  return (
    <View testID={testID} style={{ height, borderRadius: 20, overflow: 'hidden', borderWidth: 1, borderColor: t.colors.line, backgroundColor: t.colors.surface2 }}>
      <View style={{ position: 'absolute', left: 0, right: 0, top: 0, bottom: 0 }}>{map}</View>
      {shade ? <MapShade name={shade} /> : null}
      {topLeft ? <View pointerEvents="box-none" style={{ position: 'absolute', left: 10, top: 10 }}>{topLeft}</View> : null}
      <View
        pointerEvents="box-none"
        style={{
          position: 'absolute',
          left: 10,
          bottom: 10,
          maxWidth: '88%',
          paddingVertical: 12,
          paddingHorizontal: 14,
          gap: 3,
          borderRadius: 16,
          borderWidth: 1,
          borderColor: t.colors.line,
          backgroundColor: t.colors.surface,
          shadowColor: '#000',
          shadowOpacity: t.isDark ? 0.4 : 0.16,
          shadowRadius: 14,
          shadowOffset: { width: 0, height: 4 },
          elevation: 4,
        }}
      >
        <RNText style={tx('800', 10.5, t.colors.accentDeep, { letterSpacing: 0.6 })} numberOfLines={1}>
          {kicker}
        </RNText>
        {onTitle ? (
          <Pressy onPress={onTitle} label={titleLabel ?? title} style={{ alignSelf: 'flex-start' }}>
            {titleText}
          </Pressy>
        ) : (
          titleText
        )}
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
          <RNText style={[subMuted ? tx('500', 12, t.colors.muted) : tx('600', 12, t.colors.text), { flexShrink: 1 }]} numberOfLines={1}>
            {sub}
          </RNText>
          {updating ? <UpdatingDot /> : null}
        </View>
        <Pressy
          onPress={onOpenMap}
          label="Open the map"
          style={{ marginTop: 6, alignSelf: 'flex-start', height: 32, paddingHorizontal: 14, borderRadius: desktop ? 10 : 16, backgroundColor: t.colors.btn, justifyContent: 'center' }}
        >
          <RNText style={tx('800', 12.5, t.colors.onBtn)}>Open the map</RNText>
        </Pressy>
      </View>
    </View>
  );
}
