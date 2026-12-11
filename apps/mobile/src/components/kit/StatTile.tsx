import { View, Text as RNText, type ViewStyle, type StyleProp } from 'react-native';
import { useTheme } from '../../providers/ThemeProvider';
import { Icon, type IconName } from '../Icon';
import { tx } from '../primitives';
import { desktopUi } from '../../theme';
import { useLayout } from '../../lib/layout';
import { type Tone, toneColors } from './tone';

/** One figure with a label, for the stats rows. */
export function StatTile({
  icon,
  label,
  value,
  tone = 'accent',
  style,
}: {
  icon: IconName;
  label: string;
  value: string;
  tone?: Tone;
  style?: StyleProp<ViewStyle>;
}) {
  const t = useTheme();
  const { desktop } = useLayout();
  const c = toneColors(t, tone);
  return (
    <View
      style={[
        {
          flex: 1,
          minWidth: 140,
          backgroundColor: t.colors.surface,
          borderWidth: 1,
          borderColor: t.colors.line,
          borderRadius: 18,
          padding: 14,
          shadowColor: t.colors.shadow,
          shadowOpacity: t.isDark ? 0 : 0.06,
          shadowRadius: 16,
          shadowOffset: { width: 0, height: 6 },
        },
        desktop ? { borderRadius: desktopUi.card.radius, padding: desktopUi.card.padding, shadowOpacity: 0 } : null,
        style,
      ]}
    >
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
        <View style={{ width: 30, height: 30, borderRadius: 10, backgroundColor: c.bg, alignItems: 'center', justifyContent: 'center' }}>
          <Icon name={icon} size={16} color={c.fg} strokeWidth={2} />
        </View>
        <RNText style={tx('600', desktop ? 13 : 12, t.colors.muted, { flexShrink: 1 })} numberOfLines={1}>
          {label}
        </RNText>
      </View>
      <RNText style={tx(desktop ? '700' : '800', desktop ? 24 : 21, t.colors.ink, { marginTop: 10, letterSpacing: -0.5, fontVariant: ['tabular-nums'] })}>
        {value}
      </RNText>
    </View>
  );
}
