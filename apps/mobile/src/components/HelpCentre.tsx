import { useMemo, useState } from 'react';
import { View, Text as RNText, Pressable, TextInput } from 'react-native';
import { Icon } from './Icon';
import { Pill } from './kit';
import { tx } from './primitives';
import { useTheme } from '../providers/ThemeProvider';
import { useAuth } from '../providers/AuthProvider';
import { useNav, type ScreenName } from '../providers/NavProvider';
import { useMoneyMode } from '../lib/useMoneyMode';
import { linkTo } from '../lib/webLink';
import { pathForEntry } from '../navigation/webAddress';
import { HELP_TOPICS, articlesInTopic, forMoneyFlow, popularArticles, searchArticles, type HelpArticle, type HelpTopic } from '../lib/helpArticles';

/**
 * The help centre pieces (support top-notch, Piece A): a search box with topic
 * chips and the articles, the article text, and "Did this answer your question?".
 * Used on Help (articles open on their own page) and on the public Support page
 * (articles open in place, so nobody needs an account to read them).
 */

/** The article's words: paragraphs, with a link to the right page when it has one. */
export function ArticleBody({ article }: { article: HelpArticle }) {
  const t = useTheme();
  const { go } = useNav();
  const { userId } = useAuth();
  const link = article.link && (!article.link.signedIn || userId) ? article.link : null;
  return (
    <View>
      {article.body.map((p, i) => (
        <RNText key={i} style={tx('400', 14, t.colors.ink, { lineHeight: 22, marginTop: i ? 10 : 0 })}>
          {p}
        </RNText>
      ))}
      {link ? (
        <Pressable {...linkTo(pathForEntry(link.to, {}), () => go(link.to as ScreenName))} accessibilityRole="link" hitSlop={8} style={{ marginTop: 12, alignSelf: 'flex-start' }}>
          <RNText style={tx('700', 13, t.colors.accentDeep)}>{link.label} ›</RNText>
        </Pressable>
      ) : null}
    </View>
  );
}

/** "Did this answer your question?" Yes: thanks. No: a way to write to us with the topic already picked. */
export function ArticleFeedback({ onContact, contactLabel = 'Contact support' }: { onContact: () => void; contactLabel?: string }) {
  const t = useTheme();
  const [answer, setAnswer] = useState<'yes' | 'no' | null>(null);
  const chip = (label: string, value: 'yes' | 'no') => (
    <Pressable
      onPress={() => setAnswer(value)}
      accessibilityRole="button"
      style={({ pressed }) => ({
        paddingHorizontal: 16,
        height: 36,
        borderRadius: 18,
        borderWidth: 1,
        borderColor: t.colors.line,
        backgroundColor: t.colors.surface,
        alignItems: 'center',
        justifyContent: 'center',
        opacity: pressed ? 0.8 : 1,
      })}
    >
      <RNText style={tx('700', 13, t.colors.ink)}>{label}</RNText>
    </Pressable>
  );
  return (
    <View style={{ marginTop: 18, paddingTop: 14, borderTopWidth: 1, borderTopColor: t.colors.line }}>
      {answer === null ? (
        <>
          <RNText style={tx('700', 13, t.colors.ink)}>Did this answer your question?</RNText>
          <View style={{ flexDirection: 'row', gap: 8, marginTop: 10 }}>
            {chip('Yes', 'yes')}
            {chip('No', 'no')}
          </View>
        </>
      ) : answer === 'yes' ? (
        <RNText style={tx('600', 13, t.colors.accentDeep)}>Glad that helped.</RNText>
      ) : (
        <>
          <RNText style={tx('600', 13, t.colors.ink, { lineHeight: 19 })}>Sorry about that. Tell us what is going on and we will help. We reply within 24 hours.</RNText>
          <Pressable onPress={onContact} accessibilityRole="button" hitSlop={8} style={{ marginTop: 10, alignSelf: 'flex-start' }}>
            <RNText style={tx('700', 13, t.colors.accentDeep)}>{contactLabel} ›</RNText>
          </Pressable>
        </>
      )}
    </View>
  );
}

/**
 * Search, topic chips and the list. With no search and no topic it shows the five popular articles.
 * `onOpen` is called with the article; with `inline` the row opens in place instead and `renderOpen` draws the rest.
 */
export function HelpCentre({
  onOpen,
  openId,
  renderOpen,
}: {
  onOpen: (a: HelpArticle) => void;
  /** Inline mode: the article currently open, and what to draw under its row. */
  openId?: string | null;
  renderOpen?: (a: HelpArticle) => React.ReactNode;
}) {
  const t = useTheme();
  const oldWallet = useMoneyMode().mode?.flow === 'wallet';
  const [query, setQuery] = useState('');
  const [topic, setTopic] = useState<HelpTopic | null>(null);

  const searching = query.trim().length > 0;
  const rows = useMemo(() => {
    const base = searching ? searchArticles(query, 12) : topic ? articlesInTopic(topic) : popularArticles();
    const inTopic = searching && topic ? base.filter((a) => a.topic === topic) : base;
    return inTopic.map((a) => forMoneyFlow(a, oldWallet));
  }, [query, topic, searching, oldWallet]);

  const heading = searching ? `Results (${rows.length})` : topic ? HELP_TOPICS.find((x) => x.key === topic)!.label : 'Popular articles';

  return (
    <View>
      <View
        style={{
          flexDirection: 'row',
          alignItems: 'center',
          gap: 10,
          height: 48,
          paddingHorizontal: 14,
          borderRadius: 14,
          borderWidth: 1,
          borderColor: t.colors.line,
          backgroundColor: t.colors.surface,
        }}
      >
        <Icon name="search" size={18} color={t.colors.muted} />
        <TextInput
          value={query}
          onChangeText={setQuery}
          placeholder="Search for an answer"
          placeholderTextColor={t.colors.muted}
          accessibilityLabel="Search help articles"
          returnKeyType="search"
          autoCorrect={false}
          style={tx('500', 15, t.colors.ink, { flex: 1, height: 44, outlineStyle: 'none' } as never)}
        />
        {searching ? (
          <Pressable onPress={() => setQuery('')} accessibilityRole="button" accessibilityLabel="Clear search" hitSlop={8}>
            <Icon name="close" size={16} color={t.colors.muted} />
          </Pressable>
        ) : null}
      </View>

      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 12 }}>
        {HELP_TOPICS.map((x) => (
          <Pill key={x.key} label={x.label} active={topic === x.key} onPress={() => setTopic(topic === x.key ? null : x.key)} />
        ))}
      </View>

      <RNText style={tx('700', 11, t.colors.muted, { letterSpacing: 1.2, marginTop: 20, textTransform: 'uppercase' })}>{heading}</RNText>
      <View style={{ marginTop: 10, gap: 8 }}>
        {rows.length === 0 ? (
          <RNText style={tx('400', 14, t.colors.muted, { lineHeight: 21 })}>
            Nothing matches that. Try other words, pick a topic, or contact support below.
          </RNText>
        ) : null}
        {rows.map((a) => {
          const on = openId === a.id;
          return (
            <View key={a.id} style={{ borderRadius: 14, borderWidth: 1, borderColor: t.colors.line, backgroundColor: t.colors.surface }}>
              <Pressable
                onPress={() => onOpen(a)}
                accessibilityRole="button"
                accessibilityState={renderOpen ? { expanded: on } : undefined}
                style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', gap: 10, padding: 14, opacity: pressed ? 0.8 : 1 })}
              >
                <RNText style={tx('700', 14, t.colors.ink, { flex: 1, lineHeight: 20 })}>{a.title}</RNText>
                {renderOpen ? (
                  <RNText style={tx('600', 18, t.colors.muted)}>{on ? '–' : '+'}</RNText>
                ) : (
                  <Icon name="chevronRight" size={16} color={t.colors.muted} />
                )}
              </Pressable>
              {on && renderOpen ? <View style={{ paddingHorizontal: 14, paddingBottom: 14 }}>{renderOpen(a)}</View> : null}
            </View>
          );
        })}
      </View>
    </View>
  );
}
