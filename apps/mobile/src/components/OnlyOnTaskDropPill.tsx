import { View, Text as RNText } from 'react-native';
import { useTheme } from '../providers/ThemeProvider';
import { tx } from './primitives';
import { ONLY_ON_TASKDROP } from '../lib/onlyOnTaskDrop';

/**
 * The "★ Only on TaskDrop" badge (Unique, option 2; design: Find-Work-For-You, second card): a small pill, the card's
 * own surface with jade words and border. Shown on a task the server marked (lib/onlyOnTaskDrop). It is a kind, not a
 * flag, so it can sit beside Urgent.
 */
export function OnlyOnTaskDropPill({ style }: { style?: object }) {
  const t = useTheme();
  return (
    <View
      testID="only-on-taskdrop"
      accessible
      accessibilityLabel={ONLY_ON_TASKDROP}
      style={[
        {
          flexDirection: 'row',
          alignItems: 'center',
          alignSelf: 'flex-start',
          paddingHorizontal: 8,
          paddingVertical: 3,
          borderRadius: 999,
          borderWidth: 1,
          borderColor: t.colors.accent,
          backgroundColor: t.colors.surface,
          flexShrink: 0,
        },
        style,
      ]}
    >
      <RNText style={tx('700', 11, t.colors.accentDeep)} numberOfLines={1}>
        {'★ ' + ONLY_ON_TASKDROP}
      </RNText>
    </View>
  );
}
