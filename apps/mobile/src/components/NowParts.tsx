import { View, Text as RNText } from 'react-native';
import { useTheme } from '../providers/ThemeProvider';
import { Icon } from './Icon';
import { tx } from './primitives';

/**
 * Shared piece of the Emergency button (docs/design/now-button): the white EMERGENCY badge with a bolt, which sits
 * on the red card of an emergency task (the task's flag is 'emergency').
 */
export function NowBadge({ size = 'sm' }: { size?: 'sm' | 'md' }) {
  const t = useTheme();
  const md = size === 'md';
  return (
    <View
      accessible
      accessibilityLabel="Emergency task"
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        gap: 4,
        alignSelf: 'flex-start',
        paddingHorizontal: md ? 12 : 8,
        paddingVertical: md ? 5 : 4,
        borderRadius: 999,
        backgroundColor: t.colors.onNow,
      }}
    >
      <Icon name="siren" size={md ? 13 : 12} color={t.colors.nowDeep} />
      <RNText style={tx('800', md ? 13 : 11, t.colors.nowDeep, { letterSpacing: 0.3 })} numberOfLines={1}>EMERGENCY</RNText>
    </View>
  );
}
