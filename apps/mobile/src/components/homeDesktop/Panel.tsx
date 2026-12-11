import { View, Text as RNText, Pressable } from 'react-native';
import { useTheme } from '../../providers/ThemeProvider';
import { desktopUi } from '../../theme';
import { Icon, type IconName } from '../Icon';
import { desktopButtonBox, tx } from '../primitives';

/** The panel's big question or title, with the "How TaskDrop works" ? beside it. */
export function PanelTitle({ title, onHow }: { title: string; onHow: () => void }) {
  const t = useTheme();
  return (
    <View style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 12 }}>
      <RNText accessibilityRole="header" style={tx(desktopUi.type.pageTitle.fontWeight, desktopUi.type.pageTitle.fontSize, t.colors.ink, { flex: 1, lineHeight: 46, letterSpacing: desktopUi.type.pageTitle.letterSpacing })}>
        {title}
      </RNText>
      <Pressable
        onPress={onHow}
        accessibilityRole="button"
        accessibilityLabel="How TaskDrop works"
        style={({ hovered, pressed }: { pressed: boolean; hovered?: boolean }) => ({
          width: desktopUi.button.md.height,
          height: desktopUi.button.md.height,
          borderRadius: desktopUi.radius.control,
          alignItems: 'center',
          justifyContent: 'center',
          borderWidth: 1,
          borderColor: t.colors.line,
          backgroundColor: hovered ? t.colors.surface2 : t.colors.surface,
          opacity: pressed ? 0.75 : 1,
        })}
      >
        <Icon name="help" size={20} color={t.colors.accentDeep} />
      </Pressable>
    </View>
  );
}

/** A 48 or 40 px button on the desktop standard: primary (the side's colour) or secondary (outlined). */
export function DeskButton({
  label,
  onPress,
  kind = 'primary',
  size = 48,
  icon,
  testID,
  a11y,
  flex,
}: {
  label: string;
  onPress: () => void;
  kind?: 'primary' | 'secondary' | 'emergency';
  size?: 48 | 40;
  icon?: IconName;
  testID?: string;
  a11y?: string;
  flex?: boolean;
}) {
  const t = useTheme();
  const fill = kind === 'primary' ? t.colors.btn : kind === 'emergency' ? t.colors.nowFill : t.colors.surface;
  const ink = kind === 'primary' ? t.colors.onBtn : kind === 'emergency' ? t.colors.onNow : t.colors.ink;
  const box = size === 48 ? 'lg' : 'md';
  return (
    <Pressable
      onPress={onPress}
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={a11y ?? label}
      style={({ hovered, pressed }: { pressed: boolean; hovered?: boolean }) => ({
        ...(flex ? { flex: 1 } : null),
        ...desktopButtonBox(box),
        height: desktopUi.button[box].height,
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'center',
        gap: 8,
        backgroundColor: kind === 'secondary' && hovered ? t.colors.surface2 : fill,
        borderWidth: kind === 'secondary' ? 1 : 0,
        borderColor: t.colors.line,
        opacity: pressed ? 0.85 : hovered && kind !== 'secondary' ? 0.92 : 1,
      })}
    >
      {icon ? <Icon name={icon} size={size === 48 ? 18 : 16} color={ink} strokeWidth={2.2} /> : null}
      <RNText style={tx('800', desktopUi.button[box].fontSize, ink)} numberOfLines={1}>
        {label}
      </RNText>
    </Pressable>
  );
}

/** The one trust line at the foot of the panel, in the side's soft colour; the same words open the safety sheet. */
export function PanelTrust({ worker, onPress }: { worker: boolean; onPress: () => void }) {
  const t = useTheme();
  return (
    <Pressable
      testID="home-trust-line"
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={worker ? 'Your pay is protected. Why working here is safer' : 'Your money is held until you approve. Why hiring here is safer'}
      style={({ hovered, pressed }: { pressed: boolean; hovered?: boolean }) => ({
        flexDirection: 'row',
        alignItems: 'center',
        gap: 12,
        minHeight: 48,
        paddingHorizontal: 16,
        paddingVertical: 12,
        borderRadius: desktopUi.radius.button,
        borderWidth: 1,
        borderColor: t.colors.accentBorder,
        backgroundColor: hovered ? t.colors.surface2 : t.colors.accentSoft,
        opacity: pressed ? 0.85 : 1,
      })}
    >
      <Icon name="shield" size={18} color={t.colors.accentDeep} />
      <RNText style={tx('600', desktopUi.type.body.fontSize, t.colors.ink, { flex: 1, lineHeight: 21 })} numberOfLines={2}>
        {worker ? 'Your pay is protected: held before you start' : 'Your money is held until you approve'}
      </RNText>
      <RNText style={tx('700', desktopUi.type.body.fontSize, t.colors.accentDeep)}>{worker ? 'How ›' : 'Why it’s safer ›'}</RNText>
    </Pressable>
  );
}
