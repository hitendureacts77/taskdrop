import { Children, isValidElement, useState } from 'react';
import { View, Text as RNText, Pressable } from 'react-native';
import { useTheme } from '../../providers/ThemeProvider';
import { desktopUi } from '../../theme';
import { Icon, type IconName } from '../Icon';
import { tx } from '../primitives';
import { cardSurface } from '../ui';
import { LiveDot } from '../HomeLive';

/**
 * One of the three live tiles under the map (Hire: Just posted, Done today, Busy on TaskDrop), equal heights in
 * one row. A tap opens the live sheet, which holds each list in full.
 */
export function StatTile({
  label,
  dot,
  value,
  line,
  big = false,
  onPress,
  a11y,
}: {
  label: string;
  dot?: boolean;
  /** The value is the tile's news (Done today's number): drawn large. */
  big?: boolean;
  /** A big number (Done today) or a price on the right. */
  value?: string | null;
  line?: string | null;
  onPress: () => void;
  a11y: string;
}) {
  const t = useTheme();
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={a11y}
      style={({ hovered, pressed }: { pressed: boolean; hovered?: boolean }) => [
        cardSurface(t, desktopUi.card.radius),
        {
          flex: 1,
          minWidth: 0,
          minHeight: 96,
          paddingHorizontal: 20,
          paddingVertical: 16,
          gap: 8,
          justifyContent: 'center',
          backgroundColor: hovered ? t.colors.surface2 : t.colors.surface,
          opacity: pressed ? 0.85 : 1,
        },
      ]}
    >
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
        {dot ? <LiveDot /> : null}
        <RNText style={tx('700', desktopUi.type.label.fontSize, dot ? t.colors.accentDeep : t.colors.muted, { flex: 1 })} numberOfLines={1}>
          {label}
        </RNText>
      </View>
      <View style={{ flexDirection: 'row', alignItems: 'baseline', gap: 12 }}>
        <RNText style={tx(big ? '500' : '700', desktopUi.type.body.fontSize, big ? t.colors.muted : t.colors.ink, { flex: 1, lineHeight: 22 })} numberOfLines={1}>
          {line ?? ''}
        </RNText>
        {value ? <RNText style={tx('800', big ? desktopUi.type.section.fontSize : desktopUi.type.body.fontSize, t.colors.ink, { fontVariant: ['tabular-nums'] })}>{value}</RNText> : null}
      </View>
    </Pressable>
  );
}

/**
 * Cards in equal columns at least `min` wide, measured from the column they sit in (the main column is narrower
 * than the page, so the page-wide `Grid` would fit one card too many). Never more columns than cards.
 */
export function MeasuredGrid({ min, children, gap = 14 }: { min: number; children: React.ReactNode; gap?: number }) {
  const [w, setW] = useState(0);
  const items = Children.toArray(children);
  const fit = w > 0 ? Math.max(1, Math.floor((w + gap) / (min + gap))) : 1;
  const cols = Math.max(1, Math.min(fit, 4, items.length));
  return (
    <View onLayout={(e) => setW(e.nativeEvent.layout.width)} style={{ flexDirection: 'row', flexWrap: 'wrap', marginHorizontal: -gap / 2 }}>
      {w > 0
        ? items.map((child, i) => (
            <View key={isValidElement(child) && child.key != null ? child.key : i} style={{ width: `${100 / cols}%`, paddingHorizontal: gap / 2 }}>
              {child}
            </View>
          ))
        : null}
    </View>
  );
}

/** A card in the right rail: a header line, then rows split by hairlines, then an optional link. */
export function RailCard({
  title,
  icon,
  dot,
  children,
  link,
  onLink,
  limit,
}: {
  title: string;
  icon?: IconName;
  /** A green "live" dot in front of the title instead of an icon. */
  dot?: boolean;
  children: React.ReactNode;
  link?: string;
  onLink?: () => void;
  /** Show this many rows first; the rest open with "Show N more" (1.19 R: a calm rail). */
  limit?: number;
}) {
  const t = useTheme();
  const [open, setOpen] = useState(false);
  const rows = Children.toArray(children);
  const extra = limit ? Math.max(0, rows.length - limit) : 0;
  return (
    <View style={[cardSurface(t, 16), { overflow: 'hidden' }]}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 16, paddingVertical: 14, borderBottomWidth: 1, borderBottomColor: t.colors.line }}>
        {dot ? <View style={{ width: 8, height: 8, borderRadius: 999, backgroundColor: t.colors.online }} /> : null}
        {icon ? <Icon name={icon} size={15} color={t.colors.accentDeep} strokeWidth={2} /> : null}
        <RNText accessibilityRole="header" style={tx('800', 14.5, dot ? t.colors.accentDeep : t.colors.ink, { flex: 1 })} numberOfLines={1}>
          {title}
        </RNText>
      </View>
      {extra > 0 && !open ? rows.slice(0, limit) : children}
      {extra > 0 ? (
        <Pressable
          onPress={() => setOpen((v) => !v)}
          accessibilityRole="button"
          style={({ pressed }) => ({ paddingHorizontal: 16, paddingTop: 10, paddingBottom: link ? 0 : 12, opacity: pressed ? 0.7 : 1 })}
        >
          <RNText style={tx('700', 13, t.colors.muted)}>{open ? 'Show less' : `Show ${extra} more`}</RNText>
        </Pressable>
      ) : null}
      {link && onLink ? (
        <Pressable onPress={onLink} accessibilityRole="button" style={({ pressed }) => ({ paddingHorizontal: 16, paddingVertical: 12, opacity: pressed ? 0.7 : 1 })}>
          <RNText style={tx('700', 13, t.colors.accentDeep)}>{link} ›</RNText>
        </Pressable>
      ) : null}
    </View>
  );
}

/** One row of a rail card: a bold line and a muted line under it, or a value on the right. */
export function RailRow({
  title,
  sub,
  value,
  first,
  onPress,
}: {
  title: string;
  sub?: string;
  value?: string;
  first?: boolean;
  onPress: () => void;
}) {
  const t = useTheme();
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={[title, sub, value].filter(Boolean).join('. ')}
      style={({ pressed, hovered }: { pressed: boolean; hovered?: boolean }) => ({
        flexDirection: 'row',
        alignItems: 'center',
        gap: 10,
        paddingHorizontal: 16,
        paddingVertical: 11,
        borderTopWidth: first ? 0 : 1,
        borderTopColor: t.colors.line,
        backgroundColor: hovered ? t.colors.surface2 : 'transparent',
        opacity: pressed ? 0.75 : 1,
      })}
    >
      <View style={{ flex: 1, minWidth: 0 }}>
        <RNText style={tx('700', 13.5, t.colors.ink, { lineHeight: 18 })} numberOfLines={2}>
          {title}
        </RNText>
        {sub ? (
          <RNText style={tx('500', 12, t.colors.muted, { marginTop: 2 })} numberOfLines={1}>
            {sub}
          </RNText>
        ) : null}
      </View>
      {value ? <RNText style={tx('500', 13, t.colors.muted, { fontVariant: ['tabular-nums'] })}>{value}</RNText> : null}
    </Pressable>
  );
}
