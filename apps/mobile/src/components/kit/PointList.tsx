import { View, Text as RNText, type ViewStyle, type StyleProp } from 'react-native';
import { useTheme } from '../../providers/ThemeProvider';
import { Icon } from '../Icon';
import { tx } from '../primitives';
import { useLayout } from '../../lib/layout';
import type { Point } from '../../lib/consequences';

/** What a tap means, one short line each: in ConfirmDialog, and in the sheets and pages that are the confirm step (lib/consequences). */
export function PointList({ points, color, style }: { points: readonly Point[]; color?: string; style?: StyleProp<ViewStyle> }) {
  const t = useTheme();
  const { desktop } = useLayout();
  return (
    <View style={[{ gap: 10 }, style]}>
      {points.map((p) => (
        <View key={p.text} style={{ flexDirection: 'row', gap: 10 }}>
          <View style={{ height: 20, justifyContent: 'center' }}>
            <Icon name={p.icon} size={16} color={color ?? t.colors.muted} strokeWidth={2} />
          </View>
          <RNText style={tx('500', desktop ? 14.5 : 13.5, color ?? t.colors.text, { flex: 1, lineHeight: 20 })}>{p.text}</RNText>
        </View>
      ))}
    </View>
  );
}
