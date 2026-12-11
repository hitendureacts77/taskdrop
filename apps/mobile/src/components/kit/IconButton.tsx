import { View, Text as RNText, Pressable } from 'react-native';
import { useTheme } from '../../providers/ThemeProvider';
import { Icon, type IconName } from '../Icon';
import { tx } from '../primitives';
import { desktopUi } from '../../theme';
import { useLayout } from '../../lib/layout';
import { linkTo } from '../../lib/webLink';

/** The 40×40 rounded-square icon button from the v2 header. */
export function IconButton({
  icon,
  label,
  onPress,
  badge,
  size = 40,
  href,
}: {
  icon: IconName;
  label: string;
  onPress: () => void;
  badge?: number;
  size?: number;
  /** The address this button opens: on the website it is then a real link (full app review D7). */
  href?: string | null;
}) {
  const t = useTheme();
  const { desktop } = useLayout();
  const link = linkTo(href, onPress);
  return (
    <Pressable
      {...link}
      accessibilityRole={link.href ? 'link' : 'button'}
      accessibilityLabel={badge ? `${label}, ${badge} unread` : label}
      hitSlop={4}
      style={({ pressed, hovered }: { pressed: boolean; hovered?: boolean }) => ({
        width: size,
        height: size,
        borderRadius: desktop ? (size >= 44 ? desktopUi.radius.button : desktopUi.radius.control) : 13,
        borderWidth: 1,
        borderColor: hovered ? t.colors.accentBorder : t.colors.line,
        backgroundColor: desktop && hovered ? t.colors.surface2 : t.colors.surface,
        alignItems: 'center',
        justifyContent: 'center',
        transform: [{ scale: pressed ? 0.94 : 1 }],
      })}
    >
      <Icon name={icon} size={20} color={t.colors.ink} strokeWidth={1.8} />
      {badge ? (
        <View
          style={{
            position: 'absolute',
            top: -5,
            right: -5,
            minWidth: 18,
            height: 18,
            paddingHorizontal: 4,
            borderRadius: 999,
            backgroundColor: t.colors.signalFill,
            borderWidth: 2,
            borderColor: t.colors.bg,
            alignItems: 'center',
            justifyContent: 'center',
          }}
        >
          <RNText style={tx('800', 9, '#FFFFFF')}>{badge > 9 ? '9+' : badge}</RNText>
        </View>
      ) : null}
    </Pressable>
  );
}
