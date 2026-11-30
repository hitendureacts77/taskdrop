import { View, Text as RNText } from 'react-native';
import { useTheme } from '../providers/ThemeProvider';
import { Icon } from './Icon';
import { tx } from './primitives';

/**
 * Shared piece of the Now button (docs/design/now-button): the white NOW badge with a bolt, which sits on the
 * red card of a Now task (the task's flag is 'urgent').
 */
export function NowBadge({ size = 'sm' }: { size?: 'sm' | 'md' }) {
  const t = useTheme();
  const md = size === 'md';
  return (
    <View
      accessible
      accessibilityLabel="Now task"
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        gap: 4,
        alignSelf: 'flex-start',
        paddingHorizontal: md ? 12 : 10,
        paddingVertical: md ? 5 : 4,
        borderRadius: 999,
        backgroundColor: t.colors.onNow,
      }}
    >
      <Icon name="bolt" size={md ? 13 : 12} color={t.colors.nowDeep} />
      <RNText style={tx('800', md ? 13 : 12, t.colors.nowDeep, { letterSpacing: 0.5 })}>NOW</RNText>
    </View>
  );
}
