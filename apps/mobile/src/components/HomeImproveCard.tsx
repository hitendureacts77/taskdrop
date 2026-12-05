import { useState } from 'react';
import { View, Text as RNText, Pressable } from 'react-native';
import { useTheme } from '../providers/ThemeProvider';
import { useNav } from '../providers/NavProvider';
import type { Idea } from '../lib/ideas';
import { Icon } from './Icon';
import { IdeaSheet } from './IdeaSheet';
import { HitArea, tx } from './primitives';
import { cardSurface } from './ui';
import { desktopUi } from '../theme';
import { useLayout } from '../lib/layout';

export const HOME_IMPROVE_COPY = {
  title: 'Help improve TaskDrop',
  body: 'Suggest a feature, or share what you know from your work. We read every idea.',
  suggest: 'Suggest a feature',
  all: 'See all ideas',
} as const;

/**
 * "Help improve TaskDrop" on both Homes (owner, 26 Nov): one small card, high enough on Home to be seen. "Suggest a
 * feature" opens the board's new-idea sheet; the whole board (top ideas, votes) lives on the Ideas & feedback page,
 * on Profile via its Ideas & feedback row. A guest who posts gets the account pop-up from the server call, as on the board.
 */
export function HomeImproveCard() {
  const t = useTheme();
  const { go } = useNav();
  const [suggest, setSuggest] = useState(false);
  // Desktop (task 1.27): the page's gap sits above it; 16 / 14 text, a 40 px button, card radius 16.
  const { desktop } = useLayout();
  const open = (idea: Idea) => go('ideaDetail', { ideaId: idea.id });

  return (
    <View style={[cardSurface(t, desktop ? 16 : 18), { marginTop: desktop ? 0 : 20, padding: desktop ? 20 : 14, gap: desktop ? 16 : 12 }]}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
        <View style={{ width: 38, height: 38, borderRadius: 12, backgroundColor: t.colors.accentSoft, alignItems: 'center', justifyContent: 'center' }}>
          <Icon name="sparkle" size={18} color={t.colors.accentDeep} />
        </View>
        <View style={{ flex: 1 }}>
          <RNText accessibilityRole="header" style={tx('800', desktop ? desktopUi.type.cardTitle.fontSize : 15, t.colors.ink)}>
            {HOME_IMPROVE_COPY.title}
          </RNText>
          <RNText style={tx('400', desktop ? desktopUi.type.body.fontSize : 13, t.colors.muted, { marginTop: 2, lineHeight: desktop ? 21 : 18 })}>{HOME_IMPROVE_COPY.body}</RNText>
        </View>
      </View>
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
        <Pressable
          onPress={() => setSuggest(true)}
          accessibilityRole="button"
          accessibilityLabel={HOME_IMPROVE_COPY.suggest}
          style={({ pressed }) => ({
            ...(desktop ? { height: 40, justifyContent: 'center' as const } : { paddingVertical: 9 }),
            paddingHorizontal: desktop ? 16 : 14,
            borderRadius: desktop ? 10 : 999,
            backgroundColor: t.colors.btn,
            transform: [{ scale: pressed ? t.motion.pressScale : 1 }],
          })}
        >
          <RNText style={tx('800', desktop ? desktopUi.button.md.fontSize : 13.5, t.colors.onBtn)}>{HOME_IMPROVE_COPY.suggest}</RNText>
        </Pressable>
        <Pressable onPress={() => go('ideas')} accessibilityRole="button" accessibilityLabel={HOME_IMPROVE_COPY.all}>
          <HitArea x={8} y={10} />
          <RNText style={tx('700', desktop ? desktopUi.type.label.fontSize : 13, t.colors.accentDeep)}>{HOME_IMPROVE_COPY.all} ›</RNText>
        </Pressable>
      </View>
      <IdeaSheet visible={suggest} onClose={() => setSuggest(false)} onPosted={open} onOpenIdea={open} />
    </View>
  );
}
