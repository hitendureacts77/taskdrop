import { View, Text as RNText, Pressable, ScrollView } from 'react-native';
import { Screen } from '../components/ui';
import { EmptyState, PrimaryButton, TopBar } from '../components/kit';
import { ArticleBody, ArticleFeedback } from '../components/HelpCentre';
import { Icon } from '../components/Icon';
import { tx } from '../components/primitives';
import { useTheme } from '../providers/ThemeProvider';
import { useNav } from '../providers/NavProvider';
import { useLayout } from '../lib/layout';
import { useMoneyMode } from '../lib/useMoneyMode';
import { HELP_TOPICS, articleById, articlesInTopic, forMoneyFlow, topicOf } from '../lib/helpArticles';
import { REPLY_PROMISE } from '../lib/supportTicket';

/** One help article, with "Did this answer your question?" and more from the same topic. Param: articleId. */
export function HelpArticleScreen() {
  const t = useTheme();
  const { back, go, params } = useNav();
  const { desktop } = useLayout();
  const oldWallet = useMoneyMode().mode?.flow === 'wallet';
  const found = typeof params.articleId === 'string' ? articleById(params.articleId) : null;

  if (!found) {
    return (
      <Screen padded={false}>
        <TopBar title="Help" onBack={back} />
        <EmptyState icon="help" title="That article is not here" body="It may have moved. Search the help centre or contact support." />
        <View style={{ paddingHorizontal: 20 }}>
          <PrimaryButton label="Open help" onPress={() => go('help')} />
        </View>
      </Screen>
    );
  }
  const article = forMoneyFlow(found, oldWallet);
  const topic = topicOf(article.topic) ?? HELP_TOPICS[0]!;
  const related = articlesInTopic(article.topic).filter((a) => a.id !== article.id).slice(0, 3);

  return (
    <Screen padded={false}>
      <TopBar title="Help" onBack={back} />
      <ScrollView style={{ flex: 1 }} contentContainerStyle={{ paddingHorizontal: 20, paddingBottom: 32, ...(desktop ? { maxWidth: 720, width: '100%', alignSelf: 'center' } : null) }}>
        <RNText style={tx('700', 11, t.colors.muted, { letterSpacing: 1.2, textTransform: 'uppercase' })}>{topic.label}</RNText>
        <RNText accessibilityRole="header" style={tx('800', 22, t.colors.ink, { letterSpacing: -0.5, marginTop: 6, marginBottom: 14, lineHeight: 28 })}>
          {article.title}
        </RNText>
        <ArticleBody article={article} />
        <ArticleFeedback onContact={() => go('contact', { topic: topic.category })} />
        {related.length ? (
          <View style={{ marginTop: 26 }}>
            <RNText style={tx('700', 11, t.colors.muted, { letterSpacing: 1.2, textTransform: 'uppercase' })}>More in this topic</RNText>
            {related.map((a) => (
              <Pressable key={a.id} onPress={() => go('helpArticle', { articleId: a.id })} accessibilityRole="link" style={{ flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 12 }}>
                <RNText style={tx('600', 14, t.colors.ink, { flex: 1 })}>{a.title}</RNText>
                <Icon name="chevronRight" size={16} color={t.colors.muted} />
              </Pressable>
            ))}
          </View>
        ) : null}
        <RNText style={tx('400', 12, t.colors.muted, { marginTop: 18 })}>{REPLY_PROMISE}</RNText>
      </ScrollView>
    </Screen>
  );
}
