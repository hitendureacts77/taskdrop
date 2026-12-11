import { View, Text as RNText, Pressable, ActivityIndicator } from 'react-native';
import { cardSurface } from '../../components/ui';
import { Icon, type IconName } from '../../components/Icon';
import { offerEnhance } from '../../lib/postAiOnce';
import { FadeIn, Pressy, tx } from '../../components/primitives';
import { roughPlace } from '../../lib/place';
import { WHEN_OPTIONS } from '../../lib/taskBrief';
import type { CtxE } from './useAiPostSubmit';

export function buildAiPostParts(s: CtxE) {
  const { t, aiBusy, byAi, aiUsed, aiUsedUp, aiGone, beforeAi, whenKey, mode, place, remote, opts, hydrated, enhance, backToMyText } = s;
  const whenLabel = WHEN_OPTIONS.find((o) => o.key === whenKey)?.label ?? 'By a date';
  const whereLabel = remote ? 'Remote / online' : (roughPlace(place?.area || place?.label) ?? 'Location not set');
  const hireLabel = opts.hunt ? 'Pick a find' : mode === 'auto' ? 'Auto-hire' : 'See offers';

  const heading = (text: string, sub?: string) => (
    <>
      <RNText style={tx('800', 27, t.colors.ink, { letterSpacing: -0.8, lineHeight: 32 })}>{text}</RNText>
      {sub ? <RNText style={tx('400', 14, t.colors.muted, { marginTop: 8, lineHeight: 21 })}>{sub}</RNText> : null}
    </>
  );

  const label = (s: string) => (
    <RNText style={tx('700', 11, t.colors.muted, { letterSpacing: 1.2, marginTop: 22, marginBottom: 10 })}>{s}</RNText>
  );

  const chip = (text: string, on: boolean, onPress: () => void, icon?: IconName) => (
    <Pressy
      key={text}
      onPress={onPress}
      label={text}
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        gap: 6,
        paddingVertical: 9,
        paddingHorizontal: 13,
        borderRadius: 999,
        borderWidth: 1.5,
        borderColor: on ? t.colors.accent : t.colors.line,
        backgroundColor: on ? t.colors.accentSoft : t.colors.surface,
      }}
    >
      {icon ? <Icon name={icon} size={14} color={on ? t.colors.accentDeep : t.colors.muted} strokeWidth={2} /> : null}
      <RNText style={tx(on ? '700' : '600', 13, on ? t.colors.accentDeep : t.colors.text)}>{text}</RNText>
      {on ? <Icon name="check" size={13} color={t.colors.accentDeep} strokeWidth={2.6} /> : null}
    </Pressy>
  );

  /** A large selectable card: icon, title, one line under it. */
  const choice = (key: string, on: boolean, onPress: () => void, icon: IconName, head: string, sub: string, wide = false) => (
    <Pressable
      key={key}
      onPress={onPress}
      accessibilityRole="button"
      accessibilityState={{ selected: on }}
      accessibilityLabel={`${head}. ${sub}`}
      style={({ pressed }) => ({
        width: wide ? '100%' : '48.5%',
        padding: 15,
        shadowColor: t.colors.shadow,
        shadowOpacity: on || t.isDark ? 0 : 0.05,
        shadowRadius: 12,
        shadowOffset: { width: 0, height: 4 },
        borderRadius: 18,
        borderWidth: 1.5,
        borderColor: on ? t.colors.accent : t.colors.line,
        backgroundColor: on ? t.colors.accentSoft : t.colors.surface,
        transform: [{ scale: pressed ? 0.98 : 1 }],
      })}
    >
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
        <View
          style={{
            width: 34,
            height: 34,
            borderRadius: 12,
            backgroundColor: on ? t.colors.btn : t.colors.surface2,
            alignItems: 'center',
            justifyContent: 'center',
          }}
        >
          <Icon name={icon} size={17} color={on ? t.colors.onBtn : t.colors.muted} strokeWidth={2} />
        </View>
        <View
          style={{
            width: 20,
            height: 20,
            borderRadius: 20,
            borderWidth: 2,
            borderColor: on ? t.colors.accent : t.colors.line,
            alignItems: 'center',
            justifyContent: 'center',
          }}
        >
          {on ? <View style={{ width: 9, height: 9, borderRadius: 9, backgroundColor: t.colors.accent }} /> : null}
        </View>
      </View>
      <RNText style={tx('800', 15, t.colors.ink, { marginTop: 12 })}>{head}</RNText>
      <RNText style={tx('400', 12, t.colors.muted, { marginTop: 3, lineHeight: 17 })}>{sub}</RNText>
    </Pressable>
  );

  /** One row of the "when" list: its own picture, the real deadline, a radio at the end. */
  const whenRow = (
    key: string,
    index: number,
    on: boolean,
    onPress: () => void,
    icon: IconName,
    head: string,
    sub: string,
    urgent = false,
    neutral = false,
    badge?: string,
  ) => (
    <FadeIn key={key} translateY={10} delay={Math.min(index, t.motion.staggerMax) * t.motion.stagger}>
      <Pressable
        onPress={onPress}
        accessibilityRole="radio"
        accessibilityState={{ selected: on }}
        accessibilityLabel={`${head}.${badge ? ` ${badge}.` : ''} ${sub}`}
        style={({ pressed }) => ({
          flexDirection: 'row',
          alignItems: 'center',
          gap: 14,
          minHeight: 68,
          paddingVertical: 10,
          paddingLeft: 12,
          paddingRight: 16,
          borderRadius: 18,
          borderWidth: 1.5,
          borderColor: on ? t.colors.accent : t.colors.line,
          backgroundColor: on ? t.colors.accentSoft : t.colors.surface,
          transform: [{ scale: pressed ? t.motion.pressScale : 1 }],
        })}
      >
        <View
          style={{
            width: 44,
            height: 44,
            borderRadius: 14,
            borderWidth: 3,
            borderColor: on ? t.colors.accentSoft : t.colors.bg,
            alignItems: 'center',
            justifyContent: 'center',
            backgroundColor: urgent ? t.colors.signalSoft : neutral ? t.colors.surface2 : t.colors.accentSoft,
          }}
        >
          <Icon name={icon} size={21} color={urgent ? t.colors.signalDeep : neutral ? t.colors.ink : t.colors.accentDeep} strokeWidth={2} />
        </View>
        <View style={{ flex: 1 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            <RNText style={tx('700', 16, t.colors.ink)}>{head}</RNText>
            {badge ? (
              <View style={{ paddingHorizontal: 8, paddingVertical: 2, borderRadius: 999, backgroundColor: t.colors.btn }}>
                <RNText style={tx('700', 11, t.colors.onAccent)}>{badge}</RNText>
              </View>
            ) : null}
          </View>
          <RNText style={tx('400', 13, t.colors.muted, { marginTop: 2 })}>{sub}</RNText>
        </View>
        <View
          style={{
            width: 24,
            height: 24,
            borderRadius: 12,
            borderWidth: 2,
            borderColor: on ? t.colors.accent : t.colors.line,
            backgroundColor: on ? t.colors.accent : 'transparent',
            alignItems: 'center',
            justifyContent: 'center',
          }}
        >
          {on ? <Icon name="check" size={14} color={t.colors.onAccent} strokeWidth={3} /> : null}
        </View>
      </Pressable>
    </FadeIn>
  );

  const card = (children: React.ReactNode, extra?: { borderColor?: string }) => (
    <View style={[cardSurface(t, 20), { borderColor: extra?.borderColor ?? t.colors.line, padding: 16 }]}>
      {children}
    </View>
  );

  // "Enhanced with AI": shown on the post itself, on step 3 and on Review.
  const aiBadge =
    byAi && !aiBusy ? (
      <View
        style={{
          flexDirection: 'row',
          alignItems: 'center',
          alignSelf: 'flex-start',
          gap: 6,
          marginBottom: 10,
          paddingVertical: 4,
          paddingHorizontal: 10,
          borderRadius: 999,
          backgroundColor: t.colors.aiSoft,
        }}
      >
        <Icon name="sparkle" size={12} color={t.colors.aiInk} strokeWidth={2} />
        <RNText style={tx('700', 11, t.colors.aiInk)}>Enhanced with AI</RNText>
      </View>
    ) : null;

  // "Enhance my post with AI" sits on step 3, "Your post", right under the title and description it rewrites
  // (owner video, 4 Dec 2026: "I want my enhanced post here itself so that he can understand. I don't want it to
  // be at the last." This replaces the 2 Dec 2026 place on Review). One button, one rewrite per post; the button
  // and its waiting line take the same room, so nothing below moves.
  const aiControls = (
    <>
      {hydrated && (aiBusy || offerEnhance({ used: aiUsed, busy: aiBusy, unavailable: aiGone || aiUsedUp })) ? (
        <View style={{ marginTop: 12 }}>
          {aiBusy ? (
            <View
              style={{ flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 44 }}
              accessibilityLabel="Enhancing your post"
              accessibilityLiveRegion="polite"
            >
              <ActivityIndicator size="small" color={t.colors.aiInk} />
              <RNText style={tx('700', 13, t.colors.aiInk)}>Enhancing your post…</RNText>
            </View>
          ) : (
            <Pressy
              onPress={enhance}
              label="Enhance my post with AI"
              style={{
                alignSelf: 'flex-start',
                flexDirection: 'row',
                alignItems: 'center',
                gap: 6,
                minHeight: 44,
                paddingHorizontal: 16,
                borderRadius: 999,
                backgroundColor: t.colors.aiSoft,
              }}
            >
              <Icon name="sparkle" size={15} color={t.colors.aiInk} strokeWidth={2} />
              <RNText style={tx('700', 13, t.colors.aiInk)}>Enhance my post with AI</RNText>
            </Pressy>
          )}
          <RNText style={tx('400', 12, t.colors.muted, { marginTop: 6 })}>
            {aiBusy
              ? 'A few seconds at most. Typing or going on keeps your text as it is.'
              : 'Optional, once per post. AI tidies the wording and keeps every detail and your category.'}
          </RNText>
        </View>
      ) : null}
      {aiUsed && !aiBusy ? (
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, marginTop: 12 }}>
          <RNText style={tx('400', 12, t.colors.muted)} accessibilityLiveRegion="polite">
            AI was used on this post.
          </RNText>
          {byAi && beforeAi ? (
            <Pressy onPress={backToMyText} label="Back to my text" style={{ minHeight: 44, justifyContent: 'center' }}>
              <RNText style={tx('700', 13, t.colors.accentDeep)}>Back to my text</RNText>
            </Pressy>
          ) : null}
        </View>
      ) : null}
      {aiUsedUp ? (
        <RNText style={tx('400', 12, t.colors.muted, { marginTop: 12 })} accessibilityLiveRegion="polite">
          You have used today's AI help.
        </RNText>
      ) : null}
    </>
  );

  const hunt = opts.hunt;

  return { ...s, whenLabel, whereLabel, hireLabel, heading, label, chip, choice, whenRow, card, aiBadge, aiControls, hunt };
}

export type CtxF = ReturnType<typeof buildAiPostParts>;
