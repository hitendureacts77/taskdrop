import React from 'react';
import { View, Text as RNText, Pressable } from 'react-native';
import { useTheme } from '../../providers/ThemeProvider';
import { Icon, type IconName } from '../Icon';
import { tx } from '../primitives';
import { desktopUi } from '../../theme';
import { useLayout } from '../../lib/layout';

/** A tappable settings/menu row. */
export function MenuRow({
  icon,
  label,
  sub,
  onPress,
  right,
  danger,
}: {
  icon: IconName;
  label: string;
  sub?: string;
  onPress: () => void;
  right?: React.ReactNode;
  danger?: boolean;
}) {
  const t = useTheme();
  const { desktop } = useLayout();
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={label}
      style={({ pressed, hovered }: { pressed: boolean; hovered?: boolean }) => ({
        flexDirection: 'row',
        alignItems: 'center',
        gap: 14,
        paddingVertical: 13,
        borderBottomWidth: 1,
        borderBottomColor: t.colors.line,
        opacity: pressed ? 0.7 : 1,
        backgroundColor: hovered ? t.colors.surface2 : 'transparent',
      })}
    >
      <View
        style={{
          width: 36,
          height: 36,
          borderRadius: desktop ? desktopUi.radius.control : 11,
          backgroundColor: danger ? t.colors.signalSoft : t.colors.surface2,
          alignItems: 'center',
          justifyContent: 'center',
        }}
      >
        <Icon name={icon} size={18} color={danger ? t.colors.signalDeep : t.colors.ink} strokeWidth={1.8} />
      </View>
      <View style={{ flex: 1 }}>
        <RNText style={tx('600', 15, danger ? t.colors.signalDeep : t.colors.ink)}>{label}</RNText>
        {sub ? <RNText style={tx('400', desktop ? 13 : 12, t.colors.muted, { marginTop: 2 })}>{sub}</RNText> : null}
      </View>
      {right ?? <Icon name="chevronRight" size={16} color={t.colors.muted} />}
    </Pressable>
  );
}
