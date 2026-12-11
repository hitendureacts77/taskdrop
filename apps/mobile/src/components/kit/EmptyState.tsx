import { View, Text as RNText, type ViewStyle, type StyleProp } from 'react-native';
import { useTheme } from '../../providers/ThemeProvider';
import { Icon, type IconName } from '../Icon';
import { desktopButtonBox, hoverLighten, Pressy, tx } from '../primitives';
import { useLayout } from '../../lib/layout';

/**
 * Empty state: a soft drop with a faint ripple behind the icon, the title and
 * one line of what to do next (SYS-Components "Nothing here yet").
 */
export function EmptyState({
  icon,
  title,
  body,
  actionLabel,
  onAction,
  style,
}: {
  icon: IconName;
  title: string;
  body?: string;
  actionLabel?: string;
  onAction?: () => void;
  style?: StyleProp<ViewStyle>;
}) {
  const t = useTheme();
  const { desktop } = useLayout();
  return (
    <View style={[{ alignItems: 'center', paddingVertical: 36, paddingHorizontal: 16 }, style]}>
      <View style={{ width: 96, height: 96, alignItems: 'center', justifyContent: 'center' }}>
        <View
          style={{
            position: 'absolute',
            width: 96,
            height: 96,
            borderRadius: 999,
            borderWidth: 1.5,
            borderColor: t.colors.accentBorder,
            opacity: 0.6,
          }}
        />
        <View
          style={{
            width: 68,
            height: 68,
            borderRadius: 999,
            backgroundColor: t.colors.accentSoft,
            alignItems: 'center',
            justifyContent: 'center',
          }}
        >
          <Icon name={icon} size={28} color={t.colors.accentDeep} strokeWidth={1.7} />
        </View>
      </View>
      <RNText style={tx(desktop ? '700' : '800', desktop ? 18 : 17, t.colors.ink, { marginTop: 14, textAlign: 'center', letterSpacing: -0.3 })}>{title}</RNText>
      {body ? (
        <RNText style={tx('400', desktop ? 15 : 13, t.colors.muted, { marginTop: 6, lineHeight: desktop ? 22 : 19, textAlign: 'center', maxWidth: desktop ? 400 : 320 })}>{body}</RNText>
      ) : null}
      {actionLabel && onAction ? (
        <Pressy
          onPress={onAction}
          style={[
            { marginTop: 18, backgroundColor: t.colors.btn, borderRadius: 999, paddingVertical: 12, paddingHorizontal: 20 },
            desktop ? [desktopButtonBox('md'), { justifyContent: 'center' }] : null,
          ]}
          hoverStyle={desktop ? hoverLighten : undefined}
        >
          <RNText style={tx('700', 14, t.colors.onBtn)}>{actionLabel}</RNText>
        </Pressy>
      ) : null}
    </View>
  );
}
