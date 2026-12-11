import { useState } from 'react';
import { View, Text as RNText, Pressable } from 'react-native';
import { useTheme } from '../../providers/ThemeProvider';
import { onHero, desktopUi } from '../../theme';
import { useAppConfig } from '../AppGate';
import { TEMPLATES } from '../../lib/taskBrief';
import { Icon } from '../Icon';
import { cardSurface } from '../ui';
import { useLayout } from '../../lib/layout';
import type { IconName } from '../Icon';
import { Pressy, tx } from '../primitives';
import { IdeaTag } from '../HomeDesktop';
import type { IdeaKind } from '../../lib/onlyOnTaskDrop';

/**
 * "Only on TaskDrop" (plan D22, H1): what other apps do not do, as big icons. Every one of them already exists.
 * Colours (THEME_AUDIT 34, task 1.19): the mode's own fills with their paired ink, so the icons read in light and
 * dark and Hire Home never shows Earn blue; gold is kept for verified only.
 */
export function OnlyOnTaskDrop({
  onHunt,
  onBigDay,
  onPrompt,
}: {
  onHunt: () => void;
  onBigDay: () => void;
  onPrompt: (prompt: string, idea: IdeaKind) => void;
}) {
  const t = useTheme();
  const { desktop } = useLayout();
  const { features } = useAppConfig();
  // Desktop cards need ~170 px each; when five do not fit in one row (beside the right rail at laptop widths), use the
  // phone's icon-over-title tiles instead, which always fit five across, so the row never wraps 4+1 (task 1.19 S).
  const [rowW, setRowW] = useState(0);
  const cards = desktop && rowW >= 5 * 170 + 4 * 10;
  const opinions = TEMPLATES.find((x) => x.key === 'ask-people');
  const prices = TEMPLATES.find((x) => x.key === 'find-quotes');
  type OnlyItem = { icon: IconName; title: string; bg: string; ink: string; isNew?: boolean; hidden?: boolean; onPress: () => void };
  const items = ([
    { icon: 'search', title: 'Find it\nfor me', bg: t.colors.accentSoft, ink: t.colors.accentDeep, isNew: true, hidden: !features.hunt, onPress: onHunt },
    { icon: 'calendarCheck', title: 'Plan a\nbig day', bg: t.colors.btn, ink: t.colors.onBtn, hidden: !features.bigDays, onPress: onBigDay },
    { icon: 'users', title: 'Many\nhands', bg: t.colors.hero, ink: onHero.text, onPress: () => onPrompt('I need a few people together to ', 'many_hands') },
    { icon: 'chat', title: 'Get\nopinions', bg: t.colors.signalFill, ink: onHero.text, onPress: () => onPrompt(opinions?.prompt ?? 'Ask people which they prefer: ', 'opinions') },
    { icon: 'tag', title: 'Price\ncheck', bg: t.colors.btn, ink: t.colors.onBtn, onPress: () => onPrompt(prices?.prompt ?? 'Find 3 shops near me that sell ', 'price_check') },
  ] as OnlyItem[]).filter((x) => !x.hidden);
  if (desktop) {
    // Task 1.27: a section on the page (no card round it), five equal tiles in one row, icon over the title.
    return (
      <View testID="home-only-on-taskdrop" style={{ gap: 16 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
          <RNText accessibilityRole="header" style={tx('800', desktopUi.type.section.fontSize, t.colors.ink, { letterSpacing: desktopUi.type.section.letterSpacing })}>Only on TaskDrop</RNText>
          <RNText style={tx('500', desktopUi.type.body.fontSize, t.colors.muted, { flex: 1 })} numberOfLines={1}>
            Things you can post here that other apps do not do.
          </RNText>
          {/* These are kinds of posts, so they carry the Ideas tag. */}
          <IdeaTag plural />
        </View>
        <View style={{ flexDirection: 'row', gap: 16 }}>
          {items.map((x) => (
            <Pressable
              key={x.title}
              onPress={x.onPress}
              accessibilityRole="button"
              accessibilityLabel={x.isNew ? `${x.title.replace('\n', ' ')}. New` : x.title.replace('\n', ' ')}
              style={({ hovered, pressed }: { pressed: boolean; hovered?: boolean }) => [
                cardSurface(t, 16),
                {
                  flex: 1,
                  minWidth: 0,
                  height: 120,
                  padding: 16,
                  justifyContent: 'space-between',
                  backgroundColor: hovered ? t.colors.surface2 : t.colors.surface,
                  opacity: pressed ? 0.85 : 1,
                },
              ]}
            >
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                <View style={{ width: 40, height: 40, borderRadius: 12, backgroundColor: x.bg, alignItems: 'center', justifyContent: 'center' }}>
                  <Icon name={x.icon} size={20} color={x.ink} strokeWidth={2.2} />
                </View>
                {x.isNew ? (
                  <View style={{ borderRadius: 999, paddingHorizontal: 8, paddingVertical: 2, backgroundColor: t.colors.signalFill }}>
                    <RNText style={tx('800', desktopUi.type.badge.fontSize, onHero.text)}>New</RNText>
                  </View>
                ) : null}
              </View>
              <RNText style={tx('700', desktopUi.type.body.fontSize, t.colors.ink, { lineHeight: 22 })} numberOfLines={1}>
                {x.title.replace('\n', ' ')}
              </RNText>
            </Pressable>
          ))}
        </View>
        {features.hunt ? (
        <RNText style={tx('500', desktopUi.type.body.fontSize, t.colors.muted, { lineHeight: 21 })}>
          <RNText style={tx('700', desktopUi.type.body.fontSize, t.colors.accentDeep)}>Find it for me: </RNText>
          many people look at once, you pay only the one who finds it.
        </RNText>
        ) : null}
      </View>
    );
  }
  return (
    <View testID="home-only-on-taskdrop" style={[cardSurface(t, 20), { marginTop: 28, padding: 16 }]}>
      {/* Owner, 28 Nov: a clear heading, the same size as the page's other section titles, with one line under it. */}
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
        <View style={{ width: 28, height: 28, borderRadius: 10, backgroundColor: t.colors.accentSoft, alignItems: 'center', justifyContent: 'center' }}>
          <Icon name="star" size={15} color={t.colors.accentDeep} />
        </View>
        <RNText accessibilityRole="header" style={tx('800', 18, t.colors.ink, { letterSpacing: -0.35, flex: 1 })}>Only on TaskDrop</RNText>
        {/* These are kinds of posts, so they carry the Ideas tag. */}
        <IdeaTag plural />
      </View>
      <RNText style={tx('500', 12.5, t.colors.muted, { marginTop: 4 })}>Things you can post here that other apps do not do.</RNText>
      <View
        onLayout={desktop ? (e) => setRowW(Math.round(e.nativeEvent.layout.width)) : undefined}
        style={{ flexDirection: 'row', flexWrap: 'nowrap', marginTop: 16, gap: cards ? 10 : 6 }}
      >
        {items.map((x) => (
          <Pressy
            key={x.title}
            onPress={x.onPress}
            scaleTo={0.94}
            label={x.isNew ? `${x.title.replace('\n', ' ')}. New` : x.title.replace('\n', ' ')}
            // Desktop (D10): each one is a card, the icon beside a one-line title, five across; when the column is too
            // narrow for five cards, the phone tiles below (never a 4+1 wrap).
            style={
              cards
                ? [cardSurface(t, 16), { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 10, padding: 10, minWidth: 0 }]
                : { flex: 1, alignItems: 'center' }
            }
          >
            <View
              style={{
                width: cards ? 44 : 54,
                height: cards ? 44 : 54,
                borderRadius: cards ? 15 : 18,
                backgroundColor: x.bg,
                borderWidth: x.isNew ? 1.5 : 0,
                borderColor: t.colors.accentBorder,
                alignItems: 'center',
                justifyContent: 'center',
              }}
            >
              <Icon name={x.icon} size={cards ? 21 : 24} color={x.ink} strokeWidth={2.2} />
              {x.isNew ? (
                <View style={{ position: 'absolute', top: -6, right: -8, borderRadius: 999, paddingHorizontal: 5, paddingVertical: 1, backgroundColor: t.colors.signalFill }}>
                  <RNText style={tx('800', 9, onHero.text)}>NEW</RNText>
                </View>
              ) : null}
            </View>
            {cards ? (
              <RNText style={tx('700', 13, t.colors.ink, { flex: 1, flexShrink: 1, lineHeight: 17 })} numberOfLines={1}>
                {x.title.replace('\n', ' ')}
              </RNText>
            ) : (
              <RNText style={tx('700', 11.5, t.colors.ink, { marginTop: 7, textAlign: 'center', lineHeight: 14 })}>{x.title}</RNText>
            )}
          </Pressy>
        ))}
      </View>
      {features.hunt ? (
      <View style={{ marginTop: 14, paddingTop: 12, borderTopWidth: 1, borderTopColor: t.colors.line }}>
        <RNText style={tx('500', 12, t.colors.muted, { lineHeight: 17 })}>
          <RNText style={tx('700', 12, t.colors.accentDeep)}>Find it for me: </RNText>
          many people look at once, you pay only the one who finds it.
        </RNText>
      </View>
      ) : null}
    </View>
  );
}
