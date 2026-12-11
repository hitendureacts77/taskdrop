import { Text as RNText } from 'react-native';
import { useTheme } from '../../providers/ThemeProvider';
import { Icon, type IconName } from '../Icon';
import { hoverLighten, Pressy, tx } from '../primitives';
import { useLayout } from '../../lib/layout';

/** An outlined filter pill; filled when active. */
export function Pill({
  label,
  active,
  onPress,
  icon,
  count,
}: {
  label: string;
  active?: boolean;
  onPress?: () => void;
  icon?: IconName;
  count?: number;
}) {
  const t = useTheme();
  const { desktop } = useLayout();
  return (
    <Pressy
      onPress={onPress}
      label={label}
      scaleTo={0.94}
      hoverStyle={desktop ? (active ? hoverLighten : { backgroundColor: t.colors.surface2, borderColor: t.colors.accentBorder }) : undefined}
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        gap: 6,
        backgroundColor: active ? t.colors.accentSoft : t.colors.surface,
        borderWidth: 1.5,
        borderColor: active ? t.colors.accent : t.colors.line,
        borderRadius: 999,
        paddingVertical: 8,
        paddingHorizontal: 13,
      }}
    >
      {icon ? <Icon name={icon} size={14} color={active ? t.colors.accentDeep : t.colors.muted} strokeWidth={2} /> : null}
      <RNText style={tx(active ? '700' : '600', 13, active ? t.colors.accentDeep : t.colors.text)} numberOfLines={1}>
        {label}
        {typeof count === 'number' ? ` (${count})` : ''}
      </RNText>
    </Pressy>
  );
}
