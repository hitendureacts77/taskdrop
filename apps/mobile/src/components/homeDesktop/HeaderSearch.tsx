import { useEffect, useState } from 'react';
import { View, TextInput, Platform } from 'react-native';
import { useTheme } from '../../providers/ThemeProvider';
import { Icon } from '../Icon';
import { tx } from '../primitives';

/**
 * The search bar in the page header's middle slot. Enter hands the words to the screen's own search flow
 * (Hire: Home's search results, the same as the Search screen; Earn: the Find work list).
 */
export function HeaderSearch({
  placeholder,
  label,
  initial = '',
  onSubmit,
}: {
  placeholder: string;
  label: string;
  initial?: string;
  onSubmit: (q: string) => void;
}) {
  const t = useTheme();
  const [q, setQ] = useState(initial);
  const [focused, setFocused] = useState(false);
  useEffect(() => setQ(initial), [initial]);
  return (
    <View
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        gap: 10,
        height: 42,
        borderRadius: 12,
        borderWidth: 1,
        borderColor: focused ? t.colors.accent : t.colors.line,
        backgroundColor: t.colors.surface,
        paddingHorizontal: 14,
      }}
    >
      <Icon name="search" size={16} color={t.colors.muted} />
      <TextInput
        value={q}
        onChangeText={setQ}
        placeholder={placeholder}
        placeholderTextColor={t.colors.muted}
        onSubmitEditing={() => onSubmit(q.trim())}
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
        returnKeyType="search"
        accessibilityRole="search"
        accessibilityLabel={label}
        style={tx('400', 14, t.colors.ink, {
          flex: 1,
          minWidth: 0,
          height: 40,
          padding: 0,
          ...(Platform.OS === 'web' ? ({ outlineStyle: 'none' } as object) : null),
        })}
      />
    </View>
  );
}
