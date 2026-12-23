import { cardSurface } from '../../components/ui';
import { IDEAS, TEMPLATES } from '../../lib/taskBrief';
import { useEffect, useMemo, useState } from 'react';
import { View, Text as RNText, ScrollView, TextInput, Pressable, type TextInputInstance } from 'react-native';
import { Screen } from '../../components/ui';
import { TabTitle } from '../../components/TabTitle';
import { Icon } from '../../components/Icon';
import type { IconName } from '../../components/Icon';
import { SectionTitle, UnderlineTabs } from '../../components/kit';
import { TrendingSection } from '../../components/Trending';
import { categoryLabel } from '../../components/WorkCard';
import { ShowMore, useShowMore } from '../../components/ShowMore';
import { FadeIn, Pressy, tx } from '../../components/primitives';
import { useTheme, ring } from '../../providers/ThemeProvider';
import { useNav } from '../../providers/NavProvider';
import { useActions } from '../../providers/AppStateProvider';
import { useAuth } from '../../providers/AuthProvider';
import { listMyTasks, type Task } from '../../data/api';
import { useVoiceInput } from '../../lib/speech';
import { NearYou } from '../../components/NearYou';
import { useLayout } from '../../lib/layout';
import { ExploreHeader, ViewSwitch } from './ExploreChrome';

// ------------------------------------------------------------ poster side ---

export function ExploreIdeas({ onMap }: { onMap: () => void }) {
  const t = useTheme();
  const { desktop } = useLayout();
  const { go } = useNav();
  const { flash } = useActions();
  const { userId } = useAuth();
  const [tab, setTab] = useState(0);
  const [q, setQ] = useState('');
  const [past, setPast] = useState<Task[]>([]);

  useEffect(() => {
    if (!userId) return;
    let alive = true;
    listMyTasks(userId)
      .then((rows) => alive && setPast(rows.slice(0, 2)))
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [userId]);

  const voice = useVoiceInput((text) => setQ((cur) => (cur ? cur + ' ' + text : text)), flash);

  // "People often ask for" is folded into the template list (task 1.29): the six templates first, these after.
  const templates = useMemo(
    () => [
      ...TEMPLATES,
      ...IDEAS.map((i) => ({ key: 'idea-' + i.title, title: i.title, sub: i.prompt, tag: i.tag, icon: 'sparkle' as const, prompt: i.prompt, hot: false })),
    ],
    [],
  );
  const submit = () => q.trim() && go('aiPost', { prompt: q.trim() });

  return (
    <Screen padded={false}>
      <ExploreHeader title={false} />
      <TabTitle title="Explore" live="Ideas, workers and tasks near you" action={<ViewSwitch onMap={onMap} />} />
      <ScrollView style={{ flex: 1 }} contentContainerStyle={{ paddingBottom: 32 }} keyboardShouldPersistTaps="handled">
        {/* The hero: who can help near you, and what tasks round here pay. */}
        <View style={{ paddingHorizontal: 20, paddingTop: 10 }}>
          <NearYou active first />
        </View>
        <View style={{ alignItems: 'center', paddingHorizontal: 20, paddingTop: 22 }}>
          <RNText style={tx('800', 22, t.colors.ink, { letterSpacing: -0.5 })}>Ideas & templates</RNText>
          <RNText style={tx('400', 13, t.colors.muted, { marginTop: 4 })}>Pick a starting point, or describe your own</RNText>
        </View>
        <SearchBox
          value={q}
          onChange={setQ}
          onSubmit={submit}
          placeholder="What do you need? e.g. ask 10 people which offer to take"
          voice={voice}
          submitIcon="send"
        />
        <View style={{ marginTop: 16 }}>
          <UnderlineTabs tabs={['Ideas', 'Busy now']} active={tab} onPick={setTab} />
        </View>

        <View style={{ paddingHorizontal: 20, paddingTop: 18 }}>
          {tab === 1 ? (
            <TrendingSection onCategory={(c) => go('aiPost', { prompt: `I need help with ${c.toLowerCase()}: ` })} />
          ) : (
            <>
              {past.length > 0 ? (
                <>
                  <SectionTitle title="Post again" icon="refresh" />
                  {past.map((p) => (
                    <View
                      key={p.id}
                      style={{
                        flexDirection: 'row',
                        alignItems: 'center',
                        gap: 10,
                        marginTop: 10,
                        ...cardSurface(t, 18),
                        padding: 12,
                      }}
                    >
                      <View style={{ flex: 1 }}>
                        <RNText style={tx('700', 13, t.colors.ink)} numberOfLines={1}>“{p.title}”</RNText>
                        <RNText style={tx('400', 11, t.colors.muted, { marginTop: 3 })}>
                          {categoryLabel(p)} · based on your previous task
                        </RNText>
                      </View>
                      <Pressy
                        onPress={() => go('aiPost', { similar: p })}
                        style={{ backgroundColor: t.colors.btn, borderRadius: 999, paddingVertical: 8, paddingHorizontal: 14 }}
                      >
                        <RNText style={tx('700', 12, t.colors.onAccent)}>Use this</RNText>
                      </Pressy>
                    </View>
                  ))}
                  <View style={{ height: 32 }} />
                </>
              ) : null}

              <SectionTitle title="Start from a template" icon="sparkle" />
              <RNText style={tx('400', 12, t.colors.muted, { marginTop: 4 })}>Tap one, tweak the details, post</RNText>
              <TemplateGrid items={templates} onPick={(prompt) => go('aiPost', { prompt })} />

              <Pressy
                onPress={() => go('intro', { replay: true, side: 'hire' })}
                label="How TaskDrop works"
                style={{ ...cardSurface(t, 18), marginTop: 20, padding: 14, flexDirection: 'row', alignItems: 'center', gap: 12, ...(desktop ? { alignSelf: 'flex-start', width: 420 } : null) }}
              >
                <View style={{ width: 34, height: 34, borderRadius: 999, backgroundColor: t.colors.accentSoft, alignItems: 'center', justifyContent: 'center' }}>
                  <Icon name="help" size={18} color={t.colors.accentDeep} />
                </View>
                <View style={{ flex: 1 }}>
                  <RNText style={tx('700', 14, t.colors.ink)}>How TaskDrop works</RNText>
                  <RNText style={tx('400', 12, t.colors.muted, { marginTop: 2 })}>4 steps · 1 minute</RNText>
                </View>
                <Icon name="chevronRight" size={16} color={t.colors.muted} />
              </Pressy>
            </>
          )}
        </View>
      </ScrollView>
    </Screen>
  );
}

export function TemplateGrid({
  items,
  onPick,
  limit,
}: {
  items: { key: string; title: string; sub: string; tag: string; icon: IconName; prompt: string; hot?: boolean }[];
  onPick: (prompt: string) => void;
  limit?: number;
}) {
  const t = useTheme();
  const { desktop } = useLayout();
  // Six tiles first; each "Show more templates" opens six more (task 1.29).
  const more = useShowMore(6);
  // Phone + tablet: one sideways swipe row (next card peeks, snaps per card), no Show more (task 1.31 C).
  const swipe = !desktop && !limit;
  const shown = limit ? items.slice(0, limit) : swipe ? items : items.slice(0, more.count);
  const rowStyle = swipe
    ? undefined
    : ({ flexDirection: 'row', flexWrap: 'wrap', gap: 10, marginTop: 12 } as const);
  const body = (
    <>
        {shown.map((x, i) => (
          <FadeIn key={x.key} duration={300} delay={Math.min(i, 8) * 35} style={{ width: swipe ? 200 : desktop ? '32.5%' : '47.5%' }}>
            <Pressy
              onPress={() => onPick(x.prompt)}
              scaleTo={0.98}
              label={x.title}
              style={{
                ...cardSurface(t, 18),
                padding: 12,
                minHeight: 112,
              }}
            >
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                <View style={{ width: 30, height: 30, borderRadius: 9, backgroundColor: t.colors.accentSoft, alignItems: 'center', justifyContent: 'center' }}>
                  <Icon name={x.icon} size={16} color={t.colors.accentDeep} strokeWidth={1.9} />
                </View>
                {x.hot ? <Icon name="bolt" size={13} color={t.colors.signal} strokeWidth={2} /> : null}
              </View>
              <RNText style={tx('700', 13, t.colors.ink, { marginTop: 8 })} numberOfLines={2}>{x.title}</RNText>
              <RNText style={tx('400', 11, t.colors.muted, { marginTop: 3, lineHeight: 15 })} numberOfLines={2}>{x.sub}</RNText>
              <RNText
                style={tx('600', 10, t.colors.text, {
                  marginTop: 7,
                  alignSelf: 'flex-start',
                  backgroundColor: t.colors.surface2,
                  paddingHorizontal: 6,
                  paddingVertical: 2,
                  borderRadius: 5,
                  overflow: 'hidden',
                })}
              >
                {x.tag}
              </RNText>
            </Pressy>
          </FadeIn>
        ))}
    </>
  );
  return (
    <>
      {swipe ? (
        <ScrollView
          testID="explore-templates-swipe"
          horizontal
          showsHorizontalScrollIndicator={false}
          snapToInterval={210}
          snapToAlignment="start"
          decelerationRate="fast"
          style={{ marginTop: 12, marginHorizontal: -20 }}
          contentContainerStyle={{ gap: 10, paddingHorizontal: 20 }}
        >
          {body}
        </ScrollView>
      ) : (
        <View style={rowStyle}>{body}</View>
      )}
      {limit || swipe ? null : <ShowMore shown={Math.min(more.count, items.length)} total={items.length} step={6} label="Show more templates" onMore={more.more} />}
    </>
  );
}

export function SearchBox({
  value,
  onChange,
  onSubmit,
  placeholder,
  voice,
  submitIcon = 'search',
  tone = 'accent',
  right,
  inputRef,
  onFocusChange,
}: {
  value: string;
  onChange: (v: string) => void;
  onSubmit: () => void;
  placeholder: string;
  voice?: { supported: boolean; listening: boolean; toggle: () => void };
  submitIcon?: 'search' | 'send';
  tone?: 'accent' | 'purple';
  right?: React.ReactNode;
  inputRef?: React.RefObject<TextInputInstance | null>;
  /** True while the box has the cursor (smart search shows "looks like you mean" then). */
  onFocusChange?: (focused: boolean) => void;
}) {
  const t = useTheme();
  const color = tone === 'purple' ? t.colors.purpleDeep : t.colors.accent;
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, marginHorizontal: 20, marginTop: 14 }}>
      <View {...ring}
        style={{
          flex: 1,
          flexDirection: 'row',
          alignItems: 'center',
          gap: 8,
          ...cardSurface(t, 999),
          paddingLeft: 14,
          paddingRight: 5,
          paddingVertical: 5,
        }}
      >
        <Icon name="search" size={16} color={t.colors.muted} />
        <TextInput
          ref={inputRef}
          value={value}
          onChangeText={onChange}
          onSubmitEditing={onSubmit}
          onFocus={onFocusChange ? () => onFocusChange(true) : undefined}
          onBlur={onFocusChange ? () => onFocusChange(false) : undefined}
          returnKeyType="search"
          placeholder={placeholder}
          placeholderTextColor={t.colors.muted}
          style={tx('400', 14, t.colors.ink, { flex: 1, paddingVertical: 7 })}
        />
        {voice?.supported ? (
          <Pressable onPress={voice.toggle} hitSlop={6} accessibilityRole="button" accessibilityLabel="Voice typing">
            <Icon name="mic" size={17} color={voice.listening ? t.colors.signal : t.colors.muted} />
          </Pressable>
        ) : null}
        <Pressable
          onPress={onSubmit}
          accessibilityRole="button"
          accessibilityLabel="Go"
          style={{ width: 34, height: 34, borderRadius: 999, backgroundColor: color, alignItems: 'center', justifyContent: 'center' }}
        >
          <Icon name={submitIcon} size={16} color={t.colors.onBtn} strokeWidth={2} />
        </Pressable>
      </View>
      {right}
    </View>
  );
}
