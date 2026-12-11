import { Text as RNText, ActivityIndicator } from 'react-native';
import { useTheme } from '../../providers/ThemeProvider';
import { Pressy, tx } from '../../components/primitives';

export function PrimaryAction({ label, onPress, busy, disabled }: { label: string; onPress: () => void; busy?: boolean; disabled?: boolean }) {
  const t = useTheme();
  const off = disabled || busy;
  return (
    <Pressy
      onPress={() => !off && onPress()}
      style={{ marginTop: 16, borderRadius: 999, paddingVertical: 16, alignItems: 'center', backgroundColor: off ? t.colors.surface2 : t.colors.btn }}
    >
      {busy ? <ActivityIndicator color={t.colors.onBtn} /> : <RNText style={tx('700', 16, off ? t.colors.muted : t.colors.onBtn)}>{label}</RNText>}
    </Pressy>
  );
}
