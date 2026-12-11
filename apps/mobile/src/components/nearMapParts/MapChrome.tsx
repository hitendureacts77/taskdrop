import { useState } from 'react';
import {
  View,
  Text as RNText,
  ScrollView,
  type ScrollViewInstance,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import { useTheme } from '../../providers/ThemeProvider';
import { type MapTone } from '../JobsMap';
import { Icon } from '../Icon';
import { Pressy, tx } from '../primitives';
import { ROW_H, ROW_GAP, useTone } from './shared';

/** The quiet pill at the top of the map: how many are in this part of the map, or that it is looking. */
export function StatusPill({ text, busy, onPress }: { text: string; busy: boolean; onPress?: () => void }) {
  const t = useTheme();
  if (onPress) {
    return (
      <Pressy onPress={onPress} label={text} style={{ maxWidth: '100%', minWidth: 0, height: 34, paddingHorizontal: 14, borderRadius: 17, flexDirection: 'row', alignItems: 'center', gap: 8, backgroundColor: t.colors.ink }}>
        <Icon name="compass" size={13} color={t.colors.bg} />
        <RNText style={tx('800', 12.5, t.colors.bg, { flexShrink: 1, minWidth: 0 })} numberOfLines={1}>
          {text}
        </RNText>
      </Pressy>
    );
  }
  return (
    <View
      accessibilityRole="text"
      accessibilityLiveRegion="polite"
      style={{ maxWidth: '100%', minWidth: 0, height: 34, paddingHorizontal: 14, borderRadius: 17, flexDirection: 'row', alignItems: 'center', gap: 8, backgroundColor: t.colors.bg, borderWidth: 1, borderColor: t.colors.line, shadowColor: '#000', shadowOpacity: 0.2, shadowRadius: 10, shadowOffset: { width: 0, height: 3 }, elevation: 3 }}
    >
      <View style={{ width: 7, height: 7, borderRadius: 4, backgroundColor: busy ? t.colors.muted : t.colors.online }} />
      <RNText style={tx('700', 12.5, t.colors.text, { flexShrink: 1, minWidth: 0 })} numberOfLines={1}>
        {text}
      </RNText>
    </View>
  );
}

/** The one-line note at the foot of the panel. */
export function PrivacyLine({ text, tone }: { text: string; tone: MapTone }) {
  const t = useTheme();
  const c = useTone(tone);
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
      <Icon name="lock" size={12} color={c.ink} />
      <RNText style={tx('600', 11.5, t.colors.muted, { flexShrink: 1 })} numberOfLines={2}>
        {text}
      </RNText>
    </View>
  );
}

const FADE_STEPS = 8;

/**
 * The list that fills the rest of the panel. No scroll bar: when more is hidden below, the bottom fades out and
 * says "N more below" (plan D21).
 */
export function FadeList({
  listRef,
  children,
  contentStyle,
  rowHeight = ROW_H + ROW_GAP,
}: {
  listRef?: React.Ref<ScrollViewInstance>;
  children: React.ReactNode;
  contentStyle?: StyleProp<ViewStyle>;
  rowHeight?: number;
}) {
  const t = useTheme();
  const [view, setView] = useState(0);
  const [content, setContent] = useState(0);
  const [offset, setOffset] = useState(0);
  const hidden = Math.max(0, content - view - offset);
  const more = hidden > 8 ? Math.max(1, Math.round(hidden / rowHeight)) : 0;
  return (
    <View style={{ flex: 1, minHeight: 0 }} onLayout={(e) => setView(e.nativeEvent.layout.height)}>
      <ScrollView
        ref={listRef}
        showsVerticalScrollIndicator={false}
        onContentSizeChange={(_w, h) => setContent(h)}
        onScroll={(e) => setOffset(e.nativeEvent.contentOffset.y)}
        scrollEventThrottle={32}
        contentContainerStyle={contentStyle}
      >
        {children}
      </ScrollView>
      {more > 0 ? (
        <View pointerEvents="none" style={{ position: 'absolute', left: 0, right: 0, bottom: 0 }}>
          {Array.from({ length: FADE_STEPS }, (_, i) => (
            <View key={i} style={{ height: 7, backgroundColor: t.colors.surface, opacity: (i + 1) / FADE_STEPS }} />
          ))}
          <View style={{ height: 22, backgroundColor: t.colors.surface, alignItems: 'center' }}>
            <RNText style={tx('700', 11.5, t.colors.muted)}>{more} more below</RNText>
          </View>
        </View>
      ) : null}
    </View>
  );
}
