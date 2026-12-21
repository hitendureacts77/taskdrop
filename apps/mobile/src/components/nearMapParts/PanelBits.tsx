import { View, Text as RNText, Pressable } from 'react-native';
import { useTheme } from '../../providers/ThemeProvider';
import { Icon } from '../Icon';
import { tx } from '../primitives';


/** A row of choices in one pill (the 5 / 10 / 25 km reach, the Jobs / Best-paying areas tabs). */
export function Segmented<T extends string | number>({
  options,
  value,
  onChange,
  label,
  grow = false,
}: {
  /** `locked`: the other mode's side; it shows a lock and the parent opens a switch sheet instead. */
  options: { value: T; label: string; locked?: boolean; lockedHint?: string }[];
  value: T;
  onChange: (v: T) => void;
  label: string;
  grow?: boolean;
}) {
  const t = useTheme();
  return (
    <View accessibilityLabel={label} style={{ flexDirection: 'row', padding: 3, borderRadius: 14, backgroundColor: t.colors.surface2, alignSelf: grow ? 'stretch' : 'auto' }}>
      {options.map((o) => {
        const on = o.value === value;
        return (
          <Pressable
            key={String(o.value)}
            onPress={() => onChange(o.value)}
            accessibilityRole="button"
            accessibilityState={{ selected: on }}
            {...(o.locked ? { accessibilityLabel: o.label, accessibilityHint: o.lockedHint ?? 'Locked. Opens a switch to the other mode' } : {})}
            style={{ flex: grow ? 1 : undefined, height: grow ? 34 : 28, paddingHorizontal: 11, borderRadius: 11, flexDirection: 'row', gap: 5, alignItems: 'center', justifyContent: 'center', backgroundColor: on ? t.colors.line : 'transparent' }}
          >
            {o.locked ? <Icon name="lock" size={11} color={t.colors.muted} /> : null}
            <RNText style={tx(on ? '800' : '700', 12, on ? t.colors.ink : t.colors.muted)} numberOfLines={1}>
              {o.label}
            </RNText>
          </Pressable>
        );
      })}
    </View>
  );
}

