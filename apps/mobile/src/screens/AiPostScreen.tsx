import { View, Text as RNText } from 'react-native';
import { Screen } from '../components/ui';
import { LocationSheet } from '../components/LocationSheet';
import { DateTimeSheet } from '../components/DateTimeSheet';
import { IconButton, PrimaryButton } from '../components/kit';
import { GuestPostSheet } from '../components/GuestPostSheet';
import { FadeIn, tx } from '../components/primitives';
import { KeyboardSafe } from '../components/KeyboardSafe';
import { huntOn } from '../components/PosterOptionsStep';
import { SafetyCardSheet } from '../components/SafetyCardSheet';
import { ExplainerSheet } from '../components/ExplainerSheet';
import { markSafetyCardSeen } from '../lib/safetyCard';
import { ActionBar, FormPage } from '../components/FormPage';
import { dropEnhanceAfterSignIn, requestResumeSubmit } from '../lib/postWizardStore';
import { useAiPost } from './aiPost/useAiPost';
import { renderAskStep } from './aiPost/AskStep';
import { renderDetailsStep } from './aiPost/DetailsStep';
import { renderPostStep } from './aiPost/PostStep';
import { renderWhenStep } from './aiPost/WhenStep';
import { renderBudgetStep } from './aiPost/BudgetStep';
import { renderPlaceStep } from './aiPost/PlaceStep';
import { renderExtrasStep } from './aiPost/ExtrasStep';
import { renderReviewStep } from './aiPost/ReviewStep';

/**
 * "What do you need done?" -> a posted task, one page per step.
 *
 *   Ask       the request in a sentence, typed or spoken
 *   Details   the quick questions for it, all on one page, answered together
 *   Post      the written post: title, description, "Enhance my post with AI", category, tone, a photo
 *   When      the deadline, each choice showing the actual date and time
 *   Budget    the amount, with a meter against what jobs like it usually cost
 *   Place     where the job is, and whether to compare offers or auto-hire
 *   Options   extras suggested for this task (Flash Drop, crew, repeat...), all off until switched on
 *   Review    the post as workers will see it, what it costs, an Edit on each part
 *
 * The step path along the top is also the way back: a finished step can be
 * tapped to change it, and after the change the flow returns to wherever the
 * person had got to rather than walking every step again. Going back and
 * forward never throws work away -- the questions are only asked again when
 * the request changes, and the post is only rewritten when the answers do.
 *
 * Questions and post come from the quick writer in lib/taskBrief, on the
 * device: no AI and no waiting. Nothing here moves money; payment is made
 * when an offer is chosen. This screen only writes the task row.
 */

export function AiPostScreen() {
  const s = useAiPost();
  const { t, userId, desktop, phase, setPrompt, whenKey, setWhenKey, customDue, setCustomDue, showDate, setShowDate, setPlace, setPlaceSource, remote, showLoc, setShowLoc, safetyOpen, setSafetyOpen, guestSheet, setGuestSheet, guestFor, postedFromGuest, features, opts, huntHelp, voice, due, changeOptions, post, scrollRef, leave, steps, stepNo, composing, primary, reviewLink, desktopHeader, nextButton, stepPath, speakButton, counter, backButton, topUpBar, preview } = s;

  let body: React.ReactNode = null;
  if (phase === 'what') body = renderAskStep(s);
  if (phase === 'picks') body = renderDetailsStep(s);
  if (phase === 'brief') body = renderPostStep(s);
  if (phase === 'when') body = renderWhenStep(s);
  if (phase === 'budget') body = renderBudgetStep(s);
  if (phase === 'providers') body = renderPlaceStep(s);
  if (phase === 'options') body = renderExtrasStep(s);
  if (phase === 'review') body = renderReviewStep(s);

  return (
    <Screen padded={false}>
      {desktop ? (
        desktopHeader
      ) : (
      <View style={{ paddingTop: 8, paddingBottom: 14, borderBottomWidth: 1, borderBottomColor: t.colors.line }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 16 }}>
          <IconButton icon="close" label="Close" onPress={leave} />
          <RNText style={tx('800', 17, t.colors.ink, { flex: 1, letterSpacing: -0.3 })}>{composing ? 'New task' : 'Post a task'}</RNText>
          {composing ? (
            nextButton
          ) : (
            <RNText style={tx('600', 12, t.colors.muted)}>
              {stepNo} of {steps.length}
            </RNText>
          )}
        </View>

        {composing ? null : stepPath({ flexDirection: 'row', marginTop: 14, paddingHorizontal: 6, width: '100%', maxWidth: 720, alignSelf: 'center' })}
      </View>
      )}

      <FormPage
        phoneActions="pinned"
        scrollProps={{
          hugContent: true,
          ref: scrollRef,
          style: { flex: 1 },
          contentContainerStyle: { paddingHorizontal: 20, paddingTop: 24, paddingBottom: 28, width: '100%', maxWidth: 680, alignSelf: 'center' },
          keyboardShouldPersistTaps: 'handled',
          showsVerticalScrollIndicator: false,
        }}
        aside={preview}
        actions={
          desktop ? (
            <>
            {/* The top-up bar keeps its place right above Continue, at the full width of the card. */}
            {topUpBar ? <View style={{ marginTop: 20 }}>{topUpBar}</View> : null}
            <ActionBar hint={composing ? counter : reviewLink}>
              {composing ? (
                <>
                  {voice.supported ? speakButton : null}
                  {nextButton}
                </>
              ) : (
                <>
                  {backButton}
                  <PrimaryButton label={primary.label} onPress={primary.onPress} disabled={primary.disabled} busy={primary.busy} disabledReason={primary.reason} onDisabledPress={primary.onOff} style={{ borderRadius: 999 }} />
                </>
              )}
            </ActionBar>
            </>
          ) : (
      <KeyboardSafe
        style={{
          paddingHorizontal: 20,
          paddingTop: 12,
          paddingBottom: 14,
          borderTopWidth: 1,
          borderTopColor: t.colors.line,
          backgroundColor: t.colors.bg,
          width: '100%',
          maxWidth: 720,
          alignSelf: 'center',
        }}
      >
        {topUpBar}
        <View style={{ flexDirection: 'row', alignItems: 'flex-end', gap: 10 }}>
        {composing ? (
          <>
            {voice.supported ? speakButton : null}
            <View style={{ flex: 1 }} />
            {counter}
          </>
        ) : null}
        {phase !== 'what' ? backButton : null}
        {composing ? null : (
          <PrimaryButton
            label={primary.label}
            onPress={primary.onPress}
            disabled={primary.disabled}
            busy={primary.busy}
            disabledReason={primary.reason}
            onDisabledPress={primary.onOff}
            style={{ flex: 1, borderRadius: 999 }}
          />
        )}
        </View>
        {reviewLink}
      </KeyboardSafe>
          )
        }
      >
        {desktop ? (
          <>
            {composing
              ? null
              : stepPath({
                  flexDirection: 'row',
                  marginTop: -8,
                  marginBottom: 24,
                  marginHorizontal: -12,
                  paddingBottom: 16,
                  borderBottomWidth: 1,
                  borderBottomColor: t.colors.line,
                })}
            <FadeIn key={phase} translateY={14} duration={320}>
              {body}
            </FadeIn>
          </>
        ) : (
          <FadeIn key={phase} translateY={14} duration={320}>
            {body}
          </FadeIn>
        )}
      </FormPage>

      <SafetyCardSheet
        visible={safetyOpen}
        doneLabel="Got it, post my task"
        onClose={() => setSafetyOpen(false)}
        onDone={() => {
          setSafetyOpen(false);
          if (userId) void markSafetyCardSeen(userId);
          void post(true);
        }}
      />
      <GuestPostSheet
        visible={guestSheet}
        reason={guestFor}
        onClose={() => {
          setGuestSheet(false);
          dropEnhanceAfterSignIn();
        }}
        onReady={() => {
          setGuestSheet(false);
          // Signed in for the AI: the effect above runs the rewrite once the account shows here.
          if (guestFor === 'enhance') return;
          postedFromGuest.current = true;
          requestResumeSubmit();
        }}
      />

      <ExplainerSheet
        which="hunt"
        visible={huntHelp.open}
        onClose={huntHelp.close}
        onExample={(ex) => {
          if (ex.prompt) setPrompt(ex.prompt);
          if (!opts.hunt && features.hunt) changeOptions(huntOn(opts, remote));
          huntHelp.close();
        }}
      />

      <DateTimeSheet
        visible={showDate}
        quick={false}
        title="Close this task by"
        subtitle="Workers see this date. The task stays open after it."
        confirmLabel="Set closing time"
        initial={whenKey === 'custom' && customDue ? customDue : due}
        onCancel={() => setShowDate(false)}
        onConfirm={(d) => {
          setCustomDue(d);
          setWhenKey('custom');
          setShowDate(false);
        }}
      />
      <LocationSheet
        visible={showLoc}
        onCancel={() => setShowLoc(false)}
        onPick={(p) => {
          setPlace(p);
          setPlaceSource(p.details?.tag === 'home' ? 'home' : null);
          setShowLoc(false);
        }}
        askForDetails
      />
    </Screen>
  );
}
