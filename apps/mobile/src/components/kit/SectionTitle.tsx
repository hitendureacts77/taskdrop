import { View, Text as RNText, Pressable, type ViewStyle, type StyleProp } from 'react-native';
import { useTheme } from '../../providers/ThemeProvider';
import { Icon, type IconName } from '../Icon';
import { HitArea, tx } from '../primitives';
import { desktopUi } from '../../theme';
import { useLayout } from '../../lib/layout';
import { Badge } from './Badge';

/** Section heading with an optional "See all" action on the right. */
export function SectionTitle({
  title,
  icon,
  action,
  onAction,
  style,
  badge,
  size = 'section',
}: {
  title: string;
  icon?: IconName;
  action?: string;
  onAction?: () => void;
  style?: StyleProp<ViewStyle>;
  badge?: string;
  /** Desktop only: 'section' is a 24 px page section, 'card' an 18 px title inside a card. */
  size?: 'section' | 'card';
}) {
  const t = useTheme();
  const { desktop } = useLayout();
  const desk = size === 'card' ? desktopUi.type.cardTitle : desktopUi.type.section;
  // v2 section head: the icon sits on a small tinted tile, 18/800 title, and
  // the action is a plain accent link on the right.
  return (
    <View style={[{ flexDirection: 'row', alignItems: 'center', gap: 10 }, style]}>
      {icon ? (
        <View
          style={{
            width: 30,
            height: 30,
            borderRadius: 10,
            backgroundColor: t.colors.accentSoft,
            alignItems: 'center',
            justifyContent: 'center',
          }}
        >
          <Icon name={icon} size={16} color={t.colors.accentDeep} strokeWidth={1.9} />
        </View>
      ) : null}
      <RNText
        style={
          desktop
            ? tx(desk.fontWeight, desk.fontSize, t.colors.ink, { letterSpacing: desk.letterSpacing, flexShrink: 1 })
            : tx('800', 18, t.colors.ink, { letterSpacing: -0.35, flexShrink: 1 })
        }
      >
        {title}
      </RNText>
      {badge ? <Badge label={badge} tone="signal" /> : null}
      <View style={{ flex: 1 }} />
      {action && onAction ? (
        <Pressable onPress={onAction} hitSlop={{ top: 12, bottom: 12, left: 8, right: 8 }} accessibilityRole="button">
          {/* B172: a 17 px link ("Edit skills"), 40 px to tap. */}
          <HitArea x={8} y={12} />
          <RNText style={tx('700', 13, t.colors.accentDeep)}>{action}</RNText>
        </Pressable>
      ) : null}
    </View>
  );
}
