import { useState } from 'react';
import { View, Text as RNText, Pressable } from 'react-native';
import { useTheme } from '../../providers/ThemeProvider';
import { FEED_MAX } from '../../lib/layout';
import { desktopUi } from '../../theme';
import { tx } from '../primitives';
import { LiveDot } from '../HomeLive';
import { DeskButton } from './Panel';

/**
 * Home on a desktop browser (D31 web boards WebHire / WebEarn): the pieces that only the wide page has -- the
 * main column beside a ~300 px right rail, the search bar in the page header, the published-tasks table, the
 * "Jobs near" list and the rail cards. Every number and row comes from what Home already loads; phones and
 * tablets never draw these.
 */

// ------------------------------------------------------------ map hero ------

/**
 * Task 1.27 (design canvas "Desktop Home"): the desktop Home opens on the live map, full column width, with the
 * side's own panel (Hire: the composer, Earn: Find your next task) over its left part, the map's shortcuts at the
 * top right and a small summary card at the bottom right. Sizes come from the shared desktop standard (`desktopUi`
 * in theme.ts): its six text sizes, buttons 48 and 40, cards radius 16, the hero 24, gaps 16 and 32. The column is
 * the feed width (FEED_MAX). Phones and tablets never draw any of this.
 */
export const HOME_COLUMN_MAX = FEED_MAX;

const HERO_H = 540;

const HERO_INSET = 24;

const PANEL_MAX = 440;

const PANEL_MIN = 340;

/** The map's own compass and zoom buttons sit in a 40 px column at the bottom right; the card keeps clear of it. */
const CONTROLS_ROOM = 72;

export function HomeMapHero({
  testID,
  map,
  panel,
  overlay,
  card,
}: {
  testID: string;
  /** The map, given how much of its left side the panel covers (so places centre in what is left). */
  map: (coveredLeft: number) => React.ReactNode;
  panel: React.ReactNode;
  overlay?: React.ReactNode;
  card?: React.ReactNode;
}) {
  const t = useTheme();
  const [w, setW] = useState(0);
  const panelW = w > 0 ? Math.min(PANEL_MAX, Math.max(PANEL_MIN, Math.round(w * 0.4))) : PANEL_MAX;
  return (
    <View
      testID={testID}
      onLayout={(e) => setW(Math.round(e.nativeEvent.layout.width))}
      style={{ height: HERO_H, borderRadius: desktopUi.radius.hero, overflow: 'hidden', borderWidth: 1, borderColor: t.colors.line, backgroundColor: t.colors.surface2 }}
    >
      <View style={{ position: 'absolute', left: 0, top: 0, right: 0, bottom: 0 }}>{map(panelW + HERO_INSET)}</View>
      <View
        style={{
          position: 'absolute',
          left: HERO_INSET,
          top: HERO_INSET,
          bottom: HERO_INSET,
          width: panelW,
          padding: 28,
          borderRadius: desktopUi.radius.card,
          borderWidth: 1,
          borderColor: t.colors.line,
          backgroundColor: t.colors.surface,
          shadowColor: '#000',
          shadowOpacity: t.isDark ? 0.4 : 0.14,
          shadowRadius: 24,
          shadowOffset: { width: 0, height: 8 },
        }}
      >
        {panel}
      </View>
      {overlay ? (
        <View pointerEvents="box-none" style={{ position: 'absolute', right: HERO_INSET, top: HERO_INSET }}>
          {overlay}
        </View>
      ) : null}
      {card ? (
        <View pointerEvents="box-none" style={{ position: 'absolute', right: CONTROLS_ROOM, bottom: HERO_INSET, width: 300 }}>
          {card}
        </View>
      ) : null}
    </View>
  );
}

/**
 * The card at the map's bottom right: what is near (a live line, a count, one muted line), an optional control
 * (Earn's distance) and one button (Open the full map, or Set your area when none is set).
 */
export function MapHeroCard({
  live,
  title,
  sub,
  extra,
  action,
  onAction,
  onTitle,
  titleLabel,
}: {
  /** "3 active now": a green live line over the title. */
  live?: string | null;
  title: string;
  sub?: string | null;
  extra?: React.ReactNode;
  action: string;
  onAction: () => void;
  onTitle?: () => void;
  titleLabel?: string;
}) {
  const t = useTheme();
  const head = (
    <RNText style={tx('800', desktopUi.type.cardTitle.fontSize, t.colors.ink, { lineHeight: 24, letterSpacing: desktopUi.type.cardTitle.letterSpacing })} numberOfLines={2}>
      {title}
    </RNText>
  );
  return (
    <View
      testID="home-map-card"
      style={{
        padding: 20,
        gap: 8,
        borderRadius: desktopUi.card.radius,
        borderWidth: 1,
        borderColor: t.colors.line,
        backgroundColor: t.colors.surface,
        shadowColor: '#000',
        shadowOpacity: t.isDark ? 0.4 : 0.14,
        shadowRadius: 20,
        shadowOffset: { width: 0, height: 6 },
      }}
    >
      {live ? (
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
          <LiveDot />
          <RNText style={tx('700', desktopUi.type.label.fontSize, t.colors.accentDeep)} numberOfLines={1}>
            {live}
          </RNText>
        </View>
      ) : null}
      {onTitle ? (
        <Pressable onPress={onTitle} accessibilityRole="button" accessibilityLabel={titleLabel ?? title}>
          {head}
        </Pressable>
      ) : (
        head
      )}
      {sub ? (
        <RNText style={tx('500', desktopUi.type.body.fontSize, t.colors.muted, { lineHeight: 21 })} numberOfLines={2}>
          {sub}
        </RNText>
      ) : null}
      {extra}
      <View style={{ marginTop: 8 }}>
        <DeskButton label={action} onPress={onAction} kind="secondary" size={40} />
      </View>
    </View>
  );
}
