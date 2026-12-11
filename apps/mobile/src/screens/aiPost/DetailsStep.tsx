import { View, Text as RNText } from 'react-native';
import { Icon } from '../../components/Icon';
import { Field } from '../../components/kit';
import { tx } from '../../components/primitives';
import { OTHER } from './constants';
import type { CtxG } from './useAiPostChrome';

export function renderDetailsStep(s: CtxG) {
  const { t, otherOpen, setOtherOpen, brief, setAnswer, answerOf, shownQuestions, heading, chip, card } = s;
  return (
    <>
      {heading(
        'A few details',
        brief
          ? 'Changing an answer rewrites your post with it.'
          : 'Tap what fits — it helps workers price the task. Skip any you’re not sure about.',
      )}
      <View style={{ gap: 12, marginTop: 20 }}>
        {shownQuestions.map((q, i) => {
          const given = answerOf(q.question);
          const typed = !!otherOpen[q.question];
          return (
            <View key={q.question}>
              {card(
                <>
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                    <View
                      style={{
                        width: 24,
                        height: 24,
                        borderRadius: 24,
                        backgroundColor: given ? t.colors.accent : t.colors.surface2,
                        alignItems: 'center',
                        justifyContent: 'center',
                      }}
                    >
                      {given ? (
                        <Icon name="check" size={13} color={t.colors.onAccent} strokeWidth={2.6} />
                      ) : (
                        <RNText style={tx('800', 12, t.colors.muted)}>{i + 1}</RNText>
                      )}
                    </View>
                    <RNText style={tx('800', 15, t.colors.ink, { flex: 1 })}>{q.question}</RNText>
                  </View>
                  <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 12 }}>
                    {/* This screen adds its own "Something else" chip, the one that opens the
                        text bar, so a canned option with the same name would only set a
                        useless answer. */}
                    {q.options
                      .filter((o) => o !== OTHER)
                      .map((o) =>
                        chip(o, given === o && !typed, () => {
                          setOtherOpen((c) => ({ ...c, [q.question]: false }));
                          setAnswer(q.question, given === o && !typed ? '' : o);
                        }),
                      )}
                    {chip(OTHER, typed, () => {
                      setOtherOpen((c) => ({ ...c, [q.question]: !typed }));
                      if (q.options.includes(given) || typed) setAnswer(q.question, '');
                    })}
                  </View>
                  {typed ? (
                    <Field
                      label="Your own answer"
                      style={{ marginTop: 12 }}
                      value={given}
                      onChangeText={(v) => setAnswer(q.question, v)}
                      placeholder="Type it here, in your own words"
                      autoFocus
                    />
                  ) : (
                    <RNText style={tx('400', 12, t.colors.muted, { marginTop: 10 })}>
                      None of these fit? Tap “{OTHER}” and type your own answer.
                    </RNText>
                  )}
                </>,
                given ? { borderColor: t.colors.accentBorder } : undefined,
              )}
            </View>
          );
        })}
      </View>
    </>
  );
}
