import { View, Text as RNText, Pressable, TextInput, Platform } from 'react-native';
import { Icon } from '../../components/Icon';
import { rupees } from '../../components/kit';
import { FadeIn, tx } from '../../components/primitives';
import { HuntHelpLink } from '../../components/Hunt';
import { contactIssueMessage } from '../../lib/mask';
import { IDEAS } from '../../lib/taskBrief';
import { PROMPT_MAX } from '../../lib/postWizard';
import type { CtxG } from './useAiPostChrome';

export function renderAskStep(s: CtxG) {
  const { t, prompt, setPrompt, askPlaceholder, opts, templates, applyTemplate, setLiveAnswerDismissed, huntHelp, promptIssue, offerLiveAnswer, useLiveAnswer, label } = s;
  return (
    <>
      <TextInput
        value={prompt}
        onChangeText={setPrompt}
        placeholder={askPlaceholder}
        placeholderTextColor={t.colors.muted}
        multiline
        autoFocus
        maxLength={PROMPT_MAX}
        accessibilityLabel="What do you need done?"
        style={tx('500', 22, t.colors.ink, {
          minHeight: 180,
          textAlignVertical: 'top',
          padding: 0,
          lineHeight: 30,
          letterSpacing: -0.3,
          ...(Platform.OS === 'web' ? ({ outlineStyle: 'none' } as object) : null),
        })}
      />
      <RNText style={tx('400', 13, t.colors.muted, { marginTop: 10, lineHeight: 19 })}>
        Say it the way you would tell a friend. We turn it into a clear post, then ask only what is missing.
      </RNText>
      {opts.hunt !== null ? <HuntHelpLink onPress={huntHelp.show} /> : null}
      {promptIssue ? (
        <View style={{ flexDirection: 'row', gap: 8, marginTop: 10, backgroundColor: t.colors.signalSoft, borderRadius: 12, padding: 11 }}>
          <Icon name="shield" size={15} color={t.colors.signalDeep} />
          <RNText style={tx('600', 12, t.colors.signalDeep, { flex: 1, lineHeight: 17 })}>{contactIssueMessage(promptIssue)}</RNText>
        </View>
      ) : null}

      {offerLiveAnswer ? (
        <FadeIn translateY={16} duration={320}>
          <View
            style={{
              marginTop: 18,
              padding: 16,
              borderRadius: 22,
              borderWidth: 1.5,
              borderColor: t.colors.accentBorder,
              backgroundColor: t.colors.surface,
            }}
          >
            <View style={{ flexDirection: 'row', gap: 12, alignItems: 'flex-start' }}>
              <View style={{ width: 42, height: 42, borderRadius: 14, backgroundColor: t.colors.accentSoft, alignItems: 'center', justifyContent: 'center' }}>
                <Icon name="eye" size={21} color={t.colors.accentDeep} strokeWidth={2} />
              </View>
              <View style={{ flex: 1 }}>
                <RNText style={tx('700', 11, t.colors.accentDeep, { letterSpacing: 1.2 })}>SUGGESTED</RNText>
                <RNText style={tx('800', 16, t.colors.ink, { marginTop: 3, lineHeight: 21 })}>
                  This sounds like a quick question about a place
                </RNText>
              </View>
            </View>
            <RNText style={tx('400', 13, t.colors.text, { marginTop: 10, lineHeight: 19 })}>
              Post it as a Live answer. The first worker nearby who accepts goes there and sends a live photo with a short
              reply. You approve it before they are paid.
            </RNText>
            <View style={{ flexDirection: 'row', gap: 10, marginTop: 14 }}>
              <Pressable
                onPress={() => setLiveAnswerDismissed(prompt.trim())}
                accessibilityRole="button"
                style={({ pressed }) => ({
                  flex: 1,
                  height: 44,
                  borderRadius: 999,
                  borderWidth: 1.5,
                  borderColor: t.colors.line,
                  alignItems: 'center',
                  justifyContent: 'center',
                  opacity: pressed ? 0.8 : 1,
                })}
              >
                <RNText style={tx('700', 14, t.colors.ink)}>Keep as a task</RNText>
              </Pressable>
              <Pressable
                onPress={useLiveAnswer}
                accessibilityRole="button"
                style={({ pressed }) => ({
                  flex: 1,
                  height: 44,
                  borderRadius: 999,
                  backgroundColor: t.colors.btn,
                  alignItems: 'center',
                  justifyContent: 'center',
                  transform: [{ scale: pressed ? t.motion.pressScale : 1 }],
                })}
              >
                <RNText style={tx('800', 14, t.colors.onBtn)}>Use Live answer</RNText>
              </Pressable>
            </View>
          </View>
        </FadeIn>
      ) : null}

      {!prompt.trim() && templates.length > 0 ? (
        <>
          {label('YOUR TEMPLATES')}
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
            {templates.map((tpl) => (
              <Pressable
                key={tpl.id}
                onPress={() => applyTemplate(tpl)}
                accessibilityRole="button"
                accessibilityLabel={`Start from your template ${tpl.title}`}
                style={({ pressed }) => ({
                  flexDirection: 'row',
                  alignItems: 'center',
                  gap: 6,
                  maxWidth: '100%',
                  paddingVertical: 9,
                  paddingHorizontal: 12,
                  borderRadius: 999,
                  borderWidth: 1,
                  borderColor: t.colors.accentBorder,
                  backgroundColor: t.colors.accentSoft,
                  opacity: pressed ? 0.8 : 1,
                })}
              >
                <Icon name="bookmark" size={13} color={t.colors.accentDeep} strokeWidth={2.2} />
                <RNText style={tx('700', 13, t.colors.accentDeep, { flexShrink: 1 })} numberOfLines={1}>
                  {tpl.title}
                </RNText>
                {tpl.budget > 0 ? (
                  <RNText style={tx('600', 12, t.colors.accentDeep, { fontVariant: ['tabular-nums'] })}>{rupees(tpl.budget)}</RNText>
                ) : null}
              </Pressable>
            ))}
          </View>
        </>
      ) : null}

      {!prompt.trim() ? (
        <>
          {label('NEED AN IDEA? TAP ONE')}
          <View style={{ gap: 8 }}>
            {IDEAS.slice(0, 4).map((idea) => (
              <Pressable
                key={idea.title}
                onPress={() => setPrompt(idea.prompt)}
                accessibilityRole="button"
                style={({ pressed }) => ({
                  flexDirection: 'row',
                  alignItems: 'center',
                  gap: 10,
                  padding: 13,
                  borderRadius: 14,
                  backgroundColor: t.colors.surface2,
                  opacity: pressed ? 0.8 : 1,
                })}
              >
                <Icon name="plus" size={15} color={t.colors.accentDeep} strokeWidth={2.2} />
                <View style={{ flex: 1 }}>
                  <RNText style={tx('700', 13, t.colors.ink)}>{idea.title}</RNText>
                  <RNText style={tx('400', 12, t.colors.muted, { marginTop: 2 })} numberOfLines={1}>
                    {idea.prompt.trim()}…
                  </RNText>
                </View>
              </Pressable>
            ))}
          </View>
        </>
      ) : null}
    </>
  );
}
