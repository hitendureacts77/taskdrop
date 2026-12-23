import { Pressable, Text as RNText, View } from 'react-native';
import { useTheme } from '../providers/ThemeProvider';
import { Icon } from './Icon';
import { tx } from './primitives';

/** An unticked box with its sentence. The whole row is the target, at least 44 high. `children` sits under it (a link). */
export function TickBox({
  checked,
  onChange,
  label,
  size = 14,
  children,
}: {
  checked: boolean;
  onChange: (on: boolean) => void;
  label: string;
  size?: number;
  children?: React.ReactNode;
}) {
  const t = useTheme();
  return (
    <View>
      <Pressable
        onPress={() => onChange(!checked)}
        accessibilityRole="checkbox"
        accessibilityState={{ checked }}
        aria-checked={checked}
        accessibilityLabel={label}
        style={({ pressed }) => ({ flexDirection: 'row', gap: 12, minHeight: 44, alignItems: 'center', opacity: pressed ? 0.7 : 1 })}
      >
        <View
          style={{
            width: 24,
            height: 24,
            borderRadius: 7,
            borderWidth: 2,
            borderColor: checked ? t.colors.accent : t.colors.muted,
            backgroundColor: checked ? t.colors.accent : 'transparent',
            alignItems: 'center',
            justifyContent: 'center',
          }}
        >
          {checked ? <Icon name="check" size={15} color={t.colors.onAccent} /> : null}
        </View>
        <RNText style={tx('600', size, t.colors.ink, { flex: 1, lineHeight: size * 1.45 })}>{label}</RNText>
      </Pressable>
      {children ? <View style={{ marginLeft: 36 }}>{children}</View> : null}
    </View>
  );
}
