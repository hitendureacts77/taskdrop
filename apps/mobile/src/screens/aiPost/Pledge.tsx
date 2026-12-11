import { View, Text as RNText } from 'react-native';
import { Icon, type IconName } from '../../components/Icon';
import { tx } from '../../components/primitives';
import { useTheme } from '../../providers/ThemeProvider';

/** One of Review's promises: an icon and a plain sentence. */
export function Pledge({ icon, text }: { icon: IconName; text: string }) {
  const t = useTheme();
  return (
    <View style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 12 }}>
      <Icon name={icon} size={18} color={t.colors.accentDeep} />
      <RNText style={tx('500', 14, t.colors.ink, { flex: 1, lineHeight: 20 })}>{text}</RNText>
    </View>
  );
}
