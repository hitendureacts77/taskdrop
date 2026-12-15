import { createContext, useContext, useEffect, useState } from 'react';
import { ActivityIndicator, Pressable, Text, View } from 'react-native';
import { useTheme } from '../providers/ThemeProvider';

export const RetryStartup = createContext<() => void>(() => {});

/** Do not guess the session or abandon a slow start. Only a tap retries the providers. */
export function StartupWait({ failed = false }: { failed?: boolean }) {
  const retry = useContext(RetryStartup);
  const t = useTheme().colors;
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    if (failed) return;
    const timer = setTimeout(() => setSlow(true), 15000);
    return () => clearTimeout(timer);
  }, [failed]);

  return (
    <View style={{ flex: 1, backgroundColor: t.bg, justifyContent: 'center', alignItems: 'center', padding: 24 }}>
      {!failed && <ActivityIndicator accessibilityLabel="Opening TaskDrop" color={t.ink} />}
      {failed || slow ? (
        <>
          <Text accessibilityRole="alert" style={{ marginVertical: 16, color: t.ink, textAlign: 'center', fontSize: 17 }}>
            {failed ? 'TaskDrop could not open. Please try again.' : 'TaskDrop is taking longer than usual to open.'}
          </Text>
          <Pressable accessibilityRole="button" onPress={retry} style={{ backgroundColor: t.ink, borderRadius: 12, padding: 16 }}>
            <Text style={{ color: t.bg, fontWeight: '700' }}>Try again</Text>
          </Pressable>
        </>
      ) : null}
    </View>
  );
}
