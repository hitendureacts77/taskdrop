import type { RefObject } from 'react';
import { View, Pressable, TextInput, ActivityIndicator, Platform, type TextInputInstance } from 'react-native';
import { useTheme } from '../../providers/ThemeProvider';
import { tx } from '../primitives';
import { BackIcon, SearchIcon } from './icons';

/** The floating search bar at the top of the map. */
export function SearchBar({
  topInset,
  panelOpen,
  query,
  searching,
  inputRef,
  setPanelOpen,
  setQuery,
  onCancel,
}: {
  topInset: number;
  panelOpen: boolean;
  query: string;
  searching: boolean;
  inputRef: RefObject<TextInputInstance | null>;
  setPanelOpen: (open: boolean) => void;
  setQuery: (q: string) => void;
  onCancel: () => void;
}) {
  const t = useTheme();
  return (
    <View
      style={{
        position: 'absolute',
        left: 12,
        right: 12,
        top: topInset,
        flexDirection: 'row',
        alignItems: 'center',
        gap: 8,
        backgroundColor: t.colors.bg,
        borderRadius: 14,
        paddingHorizontal: 12,
        paddingVertical: Platform.OS === 'web' ? 10 : 6,
        borderWidth: 1,
        borderColor: t.colors.line,
        shadowColor: '#000',
        shadowOpacity: 0.16,
        shadowRadius: 12,
        shadowOffset: { width: 0, height: 4 },
        elevation: 4,
      }}
    >
      <Pressable
        onPress={() => {
          if (panelOpen) {
            setPanelOpen(false);
            setQuery('');
            inputRef.current?.blur();
          } else {
            onCancel();
          }
        }}
        hitSlop={10}
        accessibilityRole="button"
        accessibilityLabel={panelOpen ? 'Close search' : 'Close'}
      >
        <BackIcon color={t.colors.ink} />
      </Pressable>
      <TextInput
        ref={inputRef}
        value={query}
        onChangeText={(v) => {
          setQuery(v);
          setPanelOpen(true);
        }}
        onFocus={() => setPanelOpen(true)}
        placeholder="Search an area, street or landmark"
        placeholderTextColor={t.colors.muted}
        returnKeyType="search"
        style={tx('400', 15, t.colors.ink, { flex: 1, paddingVertical: 8 })}
      />
      {searching ? <ActivityIndicator size="small" color={t.colors.accent} /> : null}
      {!searching && query.length === 0 ? <SearchIcon color={t.colors.muted} /> : null}
    </View>
  );
}
