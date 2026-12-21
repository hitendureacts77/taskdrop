import { View, Text as RNText, Pressable, type ViewStyle } from 'react-native';
import { Icon } from '../../components/Icon';
import { formatDeadline } from '../../components/DateTimeSheet';
import { IconButton, rupees } from '../../components/kit';
import { tx } from '../../components/primitives';
import { optionsSummary } from '../../components/PosterOptionsStep';
import { huntWithin } from '../../lib/hunt';
import { PostPreviewCard } from '../../components/PostPreviewCard';
import { useDesktopHeaderPortal } from '../../components/pageHeader';
import { PLACE_MISSING_LINE, PROMPT_MAX, promptTooLong } from '../../lib/postWizard';
import { type Phase, ORDER, at, STEP_LABEL } from './constants';
import { StepDot } from './StepDot';
import { TopUpBar } from './TopUpBar';
import type { CtxF } from './aiPostParts';

export function useAiPostChrome(s: CtxF) {
  const { t, desktop, phase, reached, prompt, questions, askedFor, brief, title, description, category, media, budget, topUpStop, setTopUpStop, remote, posting, opts, voice, advance, toReview, reopen, stepBack, fromAsk, fromDetails, openEnded, due, promptIssue, canLeaveBrief, price, baseTotal, noPlace, budgetOk, priceWords, fees, post, showMissing, leave, whereLabel, hunt } = s;
  // Details is left off the path once it is known the request has no questions.
  // Place and Extras are steps of their own (owner, 28 Nov: keep all eight steps, never fold them into Review).
  const steps = ORDER.filter((p) => p !== 'picks' || questions.length > 0 || askedFor === null);
  const pathPhase: Phase = phase;
  const stepNo = steps.indexOf(pathPhase) + 1;
  // The first screen is a quick-post composer: close, Next, a big field, the keyboard.
  const composing = phase === 'what';

  // Changing an earlier step from further on goes straight back there.
  const returning = reached > at(phase) + 1;
  const primary: { label: string; onPress: () => void; disabled?: boolean; busy?: boolean; reason?: string; onOff?: () => void } =
    phase === 'what'
      ? { label: 'Continue', onPress: fromAsk, disabled: prompt.trim().length < 5 || promptIssue !== null || promptTooLong(prompt) }
      : phase === 'picks'
        ? { label: brief ? 'Update my post' : 'Write my post', onPress: fromDetails }
        : phase === 'brief'
          ? {
              label: returning ? 'Save and review' : 'Continue',
              onPress: () => advance('brief'),
              disabled: !canLeaveBrief,
              reason: 'Add a title and a few words about the task',
            }
          : phase === 'when'
            ? { label: returning ? 'Save and review' : 'Continue', onPress: () => advance('when') }
            : phase === 'budget'
              ? {
                  label: returning ? 'Save and review' : budgetOk ? `Continue with ${rupees(price)}` : 'Enter your price',
                  onPress: () => advance('budget'),
                  disabled: !budgetOk,
                  reason: budget === null || budget === 0 ? 'Type your price to continue' : 'Fix the price above to continue',
                  onOff: () => showMissing('budget'),
                }
              : phase === 'providers'
                ? { label: returning ? 'Save and review' : 'Continue', onPress: () => advance('providers'), disabled: noPlace, reason: PLACE_MISSING_LINE, onOff: () => showMissing('place') }
                : phase === 'options'
                  ? {
                      label: returning
                        ? 'Save and review'
                        : optionsSummary(opts).length === 0
                          ? 'Skip this step'
                          : `Continue with ${optionsSummary(opts).length} option${optionsSummary(opts).length === 1 ? '' : 's'}`,
                      onPress: () => advance('options'),
                    }
                  : { label: 'Post my task', onPress: () => void post(), busy: posting, disabled: noPlace, reason: PLACE_MISSING_LINE };

  // A shortcut past the rest, once the price is fine and the place is set. Not when going back to change a step:
  // the button then says "Save and review" itself.
  const reviewLink =
    (phase === 'budget' || phase === 'providers' || phase === 'options') && budgetOk && !noPlace && !returning ? (
      <Pressable
        onPress={toReview}
        accessibilityRole="button"
        style={({ pressed }) => ({ minHeight: 44, paddingHorizontal: 12, alignSelf: desktop ? 'flex-start' : 'center', justifyContent: 'center', flexShrink: 0, opacity: pressed ? 0.7 : 1 })}
      >
        <RNText numberOfLines={1} style={tx('700', 13, t.colors.accentDeep)}>Review and post</RNText>
      </Pressable>
    ) : null;

  // Desktop: the title, the step count and Close go to the page header; nothing is drawn there on a phone.
  const desktopHeader = useDesktopHeaderPortal({
    title: composing ? 'New task' : 'Post a task',
    subtitle: composing ? undefined : `Step ${stepNo} of ${steps.length}`,
    right: <IconButton icon="close" label="Close" onPress={leave} />,
  });

  // The first step's Next: in the top row on a phone, in the action bar on a desktop.
  const nextButton = (
            <Pressable
              onPress={primary.onPress}
              disabled={primary.disabled}
              accessibilityRole="button"
              accessibilityLabel="Next"
              accessibilityState={{ disabled: !!primary.disabled }}
              style={({ pressed }) => ({
                flexDirection: 'row',
                alignItems: 'center',
                gap: 6,
                height: 38,
                paddingHorizontal: 16,
                borderRadius: 999,
                backgroundColor: primary.disabled ? t.colors.surface2 : t.colors.btn,
                transform: [{ scale: pressed ? t.motion.pressScale : 1 }],
              })}
            >
              <RNText style={tx('800', 14, primary.disabled ? t.colors.muted : t.colors.onBtn)}>Next</RNText>
              <Icon name="send" size={15} color={primary.disabled ? t.colors.muted : t.colors.onBtn} strokeWidth={2.2} />
            </Pressable>
  );

  // The path: every step by name. Done ones show a tick and can be reopened. Under the top row on a
  // phone, at the top of the card on a desktop (the style is whole, so the phone's stays exactly as it was).
  const stepPath = (style: ViewStyle) => (
        <View style={style}>
          {steps.map((p, i) => {
            const here = p === pathPhase;
            const done = !here && at(p) <= reached;
            const next = steps[i + 1];
            return (
              <Pressable
                key={p}
                onPress={done ? () => reopen(p) : undefined}
                disabled={!done}
                accessibilityRole="button"
                accessibilityLabel={`${STEP_LABEL[p]}${p === 'options' ? ', optional' : ''}${here ? ', current step' : done ? ', done. Tap to change' : ''}`}
                style={{ flex: 1, alignItems: 'center' }}
              >
                <View style={{ flexDirection: 'row', alignItems: 'center', width: '100%', height: 32 }}>
                  <View style={{ flex: 1, height: 2, backgroundColor: i === 0 ? 'transparent' : at(p) <= reached ? t.colors.accent : t.colors.line }} />
                  <StepDot here={here} done={done}>
                    {done ? (
                      <Icon name="check" size={12} color={t.colors.accentDeep} strokeWidth={2.8} />
                    ) : (
                      <RNText style={tx('800', 11, here ? t.colors.onBtn : t.colors.muted)}>{i + 1}</RNText>
                    )}
                  </StepDot>
                  <View
                    style={{
                      flex: 1,
                      height: 2,
                      backgroundColor: !next ? 'transparent' : at(next) <= reached ? t.colors.accent : t.colors.line,
                    }}
                  />
                </View>
                <RNText
                  style={tx(here ? '800' : '600', 10.5, here ? t.colors.ink : done ? t.colors.accentDeep : t.colors.muted, { marginTop: 5 })}
                  numberOfLines={1}
                >
                  {STEP_LABEL[p]}
                </RNText>
              </Pressable>
            );
          })}
        </View>
  );

  const speakButton = (
              <Pressable
                onPress={voice.toggle}
                accessibilityRole="button"
                accessibilityLabel={voice.listening ? 'Stop voice typing' : 'Voice typing'}
                style={({ pressed }) => ({
                  flexDirection: 'row',
                  alignItems: 'center',
                  gap: 8,
                  height: 46,
                  paddingHorizontal: 18,
                  borderRadius: 999,
                  borderWidth: 1.5,
                  borderColor: voice.listening ? t.colors.signalDeep : t.colors.accentDeep,
                  backgroundColor: voice.listening ? t.colors.signalSoft : t.colors.accentSoft,
                  transform: [{ scale: pressed ? t.motion.pressScale : 1 }],
                })}
              >
                <Icon name="mic" size={20} color={voice.listening ? t.colors.signalDeep : t.colors.accentDeep} />
                <RNText style={tx('800', 15, voice.listening ? t.colors.signalDeep : t.colors.accentDeep)}>
                  {voice.listening ? 'Listening…' : 'Speak'}
                </RNText>
              </Pressable>
  );

  const counter = (
            <RNText
              style={tx(promptTooLong(prompt) ? '700' : '500', 12, promptTooLong(prompt) ? t.colors.signalDeep : t.colors.muted, { alignSelf: 'center' })}
              accessibilityLiveRegion="polite"
            >
              {promptTooLong(prompt) ? `${prompt.length} / ${PROMPT_MAX}. Shorten it to go on` : `${prompt.length} / ${PROMPT_MAX}`}
            </RNText>
  );

  const backButton = (
          <Pressable
            onPress={stepBack}
            accessibilityRole="button"
            accessibilityLabel="Back"
            style={({ pressed }) => ({
              paddingHorizontal: 20,
              // Fixed height, bottom aligned: a two-line hint beside it must not stretch it into an oval (plan 1.42 item 17).
              height: 52,
              alignSelf: 'flex-end',
              flexShrink: 0,
              borderRadius: 999,
              borderWidth: 1.5,
              borderColor: t.colors.line,
              backgroundColor: t.colors.surface,
              alignItems: 'center',
              justifyContent: 'center',
              flexDirection: 'row',
              gap: 6,
              opacity: pressed ? 0.7 : 1,
            })}
          >
            <Icon name="back" size={16} color={t.colors.ink} />
            <RNText style={tx('700', 14, t.colors.ink)}>Back</RNText>
          </Pressable>
  );

  // The top-up bar sits at the bottom, right above Continue, so the price it makes stays in view as it moves.
  const topUpBar =
    phase === 'budget' && budgetOk ? (
      <TopUpBar stop={topUpStop} onChange={setTopUpStop} base={baseTotal} price={price} feeRate={fees.posterFee} hunt={hunt !== null} />
    ) : null;

  // Desktop aside: the post as workers will see it, filled in as the steps are done. It only echoes this screen's state.
  const preview = (
    <PostPreviewCard
      heading="AS WORKERS WILL SEE IT"
      title={title.trim() || prompt.trim()}
      titleFallback="What do you need done?"
      description={description}
      price={budgetOk ? priceWords : null}
      facts={[
        ...(reached >= at('when') ? [{ icon: 'clock' as const, text: hunt ? huntWithin(hunt.window) : openEnded ? 'No fixed date · open task' : `Closes by ${formatDeadline(due)}` }] : []),
        ...(reached >= at('providers') ? [{ icon: remote ? ('compass' as const) : ('pin' as const), text: whereLabel }] : []),
      ]}
      tags={[...(reached >= at('brief') ? [category] : []), ...(media ? ['With attachment'] : [])]}
      emptyNote="Start typing and your post shows here."
    />
  );

  return { ...s, steps, pathPhase, stepNo, composing, returning, primary, reviewLink, desktopHeader, nextButton, stepPath, speakButton, counter, backButton, topUpBar, preview };
}

export type CtxG = ReturnType<typeof useAiPostChrome>;
