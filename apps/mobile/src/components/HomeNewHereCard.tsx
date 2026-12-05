import { useEffect, useState } from 'react';
import { View, Text as RNText, Pressable } from 'react-native';
import { useTheme } from '../providers/ThemeProvider';
import { useNav } from '../providers/NavProvider';
import { useAuth } from '../providers/AuthProvider';
import { loadNewHereCard, setNewHereCard } from '../lib/newHereCard';
import { Icon } from './Icon';
import { tx } from './primitives';
import { desktopUi } from '../theme';
import { useLayout } from '../lib/layout';

export const NEW_HERE_COPY = {
  title: 'New here? How TaskDrop works',
  body: '30 seconds · post, pick, pay safely',
  show: 'Show me',
  close: 'Close the How TaskDrop works card',
} as const;

/**
 * A small card under the Hire hero for someone who has just finished setup (review fix A4). Setup no longer opens the
 * full-screen story; "Show me" opens the same story (the `intro` screen, as a replay) and the X closes the card for good.
 */
export function HomeNewHereCard() {
  const t = useTheme();
  const { desktop } = useLayout();
  const { go } = useNav();
  const { userId } = useAuth();
  const [on, setOn] = useState(false);

  useEffect(() => {
    let live = true;
    setOn(false);
    if (userId) void loadNewHereCard(userId).then((v) => live && setOn(v));
    return () => {
      live = false;
    };
  }, [userId]);

  // Desktop (task 1.27): the page's gap sits above it, radius 16, 16 / 14 text.
  if (!on || !userId) return null;
  const close = () => {
    setOn(false);
    void setNewHereCard(userId, 'closed');
  };

  return (
    <View
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        gap: 12,
        marginTop: desktop ? 0 : 14,
        padding: desktop ? 16 : 12,
        paddingLeft: desktop ? 20 : 14,
        borderRadius: desktop ? 16 : 18,
        borderWidth: 1,
        borderColor: t.colors.line,
        backgroundColor: t.colors.accentSoft,
      }}
    >
      <View style={{ width: 38, height: 38, borderRadius: 12, backgroundColor: t.colors.surface, alignItems: 'center', justifyContent: 'center' }}>
        <Icon name="sparkle" size={18} color={t.colors.accentDeep} />
      </View>
      <View style={{ flex: 1 }}>
        <RNText style={tx('800', desktop ? desktopUi.type.cardTitle.fontSize : 14, t.colors.ink)}>{NEW_HERE_COPY.title}</RNText>
        <RNText style={tx('400', desktop ? desktopUi.type.body.fontSize : 12.5, t.colors.muted, { marginTop: 2 })}>{NEW_HERE_COPY.body}</RNText>
      </View>
      <Pressable
        onPress={() => go('intro', { replay: true })}
        accessibilityRole="button"
        accessibilityLabel={NEW_HERE_COPY.show}
        style={{ paddingVertical: 8, paddingHorizontal: 14, borderRadius: 999, backgroundColor: t.colors.accentDeep }}
      >
        <RNText style={tx('700', 13, '#FFFFFF')}>{NEW_HERE_COPY.show}</RNText>
      </Pressable>
      <Pressable onPress={close} accessibilityRole="button" accessibilityLabel={NEW_HERE_COPY.close} hitSlop={10}>
        <Icon name="close" size={16} color={t.colors.muted} />
      </Pressable>
    </View>
  );
}
