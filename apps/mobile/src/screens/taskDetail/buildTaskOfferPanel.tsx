import { ConfirmDialog } from '../../components/kit';
import { Icon } from '../../components/Icon';
import { View, Text as RNText, Pressable, TextInput, Platform } from 'react-native';
import { offerIssueMessage } from '../../lib/mask';
import { Card, Button, formatINR } from '../../components/ui';
import { AmountField } from '../../components/AmountField';
import { tx } from '../../components/primitives';
import { OfferTimingPicker } from '../../components/OfferTimingPicker';
import { withdrawOfferWords } from '../../lib/consequences';
import { HuntFinderPanel } from '../../components/Hunt';
import { OFFER_COPY } from '../../lib/offerState';
import { QUOTE_STEP_MINOR, MIN_QUOTE_MINOR } from './types';
import { useTaskDetailLayout } from './useTaskDetailLayout';

export function buildTaskOfferPanel(s: ReturnType<typeof useTaskDetailLayout>) {
  const { t, go, setMode, userId, busy, worker, detail, quote, setQuote, counterOn, setCounterOn, counterMode, realId, otherId, verdict, myOffer, withdrawAsk, setWithdrawAsk, inviteLive, withdrawing, live, huntTask, view, isService, noDate, underMin, deltaText, deltaColor, workerGone, displayName, countering, withProposal, setWithProposal, proposal, setProposal, proposalShort, setTiming, shownTiming, setFinishPicker, proposalIssue, cta, openBid, onSendPress, sendThemATask, ownerIsMe, boardOn, offersBoard, offerGap, doWithdraw } = s;
  const offerPanel = huntTask ? (
          <View style={offerGap}>
            <HuntFinderPanel task={huntTask} />
          </View>
        ) : worker && verdict ? (
          /* Say why instead of showing a price box that cannot be sent. The
             reasons — closed, already sent an offer — each leave the person
             somewhere different to go next. */
          <Card style={offerGap}>
            {/* Closed or accepted: the sentence below says it, so no caption over it. */}
            {verdict.code === 'duplicate' && !myOffer?.is_locked ? (
              <RNText style={tx('600', 13, t.colors.muted, { marginBottom: 8 })}>OFFER SENT</RNText>
            ) : null}
            <RNText style={tx('600', 15, t.colors.ink, { lineHeight: 22 })}>
              {verdict.code === 'duplicate'
                ? myOffer?.is_locked
                  ? OFFER_COPY.accepted.note
                  : myOffer
                    ? // Your price is your own row ("You") in Offers on this task when that list is on the page.
                      `${offersBoard ? '' : `Your offer: ${formatINR(myOffer.price_minor)}. `}You can change the price, message, hours or date until the customer picks someone.`
                    : verdict.reason
                : verdict.reason}
            </RNText>
            {verdict.code === 'duplicate' && myOffer?.is_locked ? null : (
              <Button
                label={verdict.code === 'duplicate' ? OFFER_COPY.edit.button! : OFFER_COPY.closed.button!}
                onPress={() => (verdict.code === 'duplicate' ? void openBid() : go('explore'))}
                style={{ marginTop: t.spacing.lg }}
              />
            )}
            {/* The server keeps the offer of someone hired here before, and one with a live invite. */}
            {verdict.code === 'duplicate' && !myOffer?.is_locked && !myOffer?.once_hired && !inviteLive ? (
              <>
                <Button
                  label="Withdraw offer"
                  variant="ghost"
                  onPress={() => setWithdrawAsk(true)}
                  style={{ marginTop: t.spacing.sm, borderWidth: 1.5, borderColor: t.colors.signalDeep }}
                />
                <ConfirmDialog
                  visible={withdrawAsk}
                  {...withdrawOfferWords(displayName)}
                  busy={withdrawing}
                  onConfirm={() => void doWithdraw()}
                  onCancel={() => setWithdrawAsk(false)}
                />
              </>
            ) : null}
          </Card>
        ) : view.panel === 'switchToEarn' ? (
          /* Hire mode on someone's request: it is their ask, not a service. Offers are sent from Earn mode. */
          <Card style={offerGap}>
            <RNText style={tx('700', 11, t.colors.muted, { marginBottom: 10, letterSpacing: 1.2 })}>
              {otherId && otherId === userId ? 'YOUR TASK' : 'SEND AN OFFER'}
            </RNText>
            <RNText style={tx('600', 15, t.colors.ink, { lineHeight: 22 })}>
              {otherId && otherId === userId
                ? 'This is your own task.'
                : `${displayName} is asking for help with this. Switch to Earn to send an offer.`}
            </RNText>
          </Card>
        ) : isService && ownerIsMe ? (
          /* Your own listing, in either mode: nothing to send yourself; what you can do is change it. */
          <Card style={offerGap}>
            <RNText style={tx('700', 11, t.colors.muted, { marginBottom: 10, letterSpacing: 1.2 })}>YOUR SERVICE</RNText>
            <RNText style={tx('600', 15, t.colors.ink, { lineHeight: 22 })}>This is your own service. People who find it can send you a task.</RNText>
            {realId ? <Button label="Edit this service" onPress={() => go('listing', { taskId: realId })} style={{ marginTop: t.spacing.lg }} /> : null}
          </Card>
        ) : workerGone ? (
          /* The worker behind the listing is gone (removed, or their profile cannot be read): no button to send to nobody. */
          <Card style={offerGap}>
            <RNText style={tx('700', 11, t.colors.muted, { marginBottom: 10, letterSpacing: 1.2 })}>NOT AVAILABLE</RNText>
            <RNText style={tx('600', 15, t.colors.ink, { lineHeight: 22 })}>This worker is not available right now, so you cannot send them a task. Post it for everyone instead.</RNText>
            <Button label="Post a task" onPress={() => go('aiPost')} style={{ marginTop: t.spacing.lg }} />
          </Card>
        ) : view.panel === 'switchToHire' ? (
          /* Earn mode on a worker's service: a service takes no offers. Sending them a task is the Hire side. */
          <Card style={offerGap}>
            <RNText style={tx('700', 11, t.colors.muted, { marginBottom: 10, letterSpacing: 1.2 })}>SEND THEM A TASK</RNText>
            <RNText style={tx('600', 15, t.colors.ink, { lineHeight: 22 })}>
              {`This is ${displayName}'s service. Switch to Hire to send them a task.`}
            </RNText>
            <Button
              label="Switch to Hire"
              onPress={() => {
                setMode('poster');
              }}
              style={{ marginTop: t.spacing.lg }}
            />
          </Card>
        ) : view.panel === 'sendTask' ? (
          /* Reverse direction: a customer looking at a worker's service. They do not "send an offer" to a
             listing; they post their own task (open to everyone) and the worker is notified with its link. */
          <Card style={offerGap}>
            <RNText style={tx('700', 11, t.colors.muted, { marginBottom: 10, letterSpacing: 1.2 })}>SEND THEM A TASK</RNText>
            <RNText style={tx('600', 15, t.colors.ink, { lineHeight: 22 })}>
              {`Want ${displayName} to do this? Post your task. It is open to everyone, and ${displayName} gets a notification with the link. You can send them more than one task.`}
            </RNText>
            <Button label={`Send ${displayName} a task`} onPress={sendThemATask} style={{ marginTop: t.spacing.lg }} />
          </Card>
        ) : (
        <Card style={offerGap}>
          <RNText style={tx('700', 11, t.colors.muted, { marginBottom: 10, letterSpacing: 1.2 })}>
            {countering ? 'YOUR COUNTEROFFER' : 'YOUR OFFER'}
          </RNText>
          {worker && detail.amountMinor > 0 ? (
            <View style={{ gap: 8, marginBottom: 14 }}>
              {([
                [`Accept ${formatINR(detail.amountMinor)}`, false],
                ['Send a counteroffer', true],
              ] as const).map(([label, on]) => {
                const picked = counterOn === on;
                return (
                  <Pressable
                    key={label}
                    onPress={() => {
                      setCounterOn(on);
                      if (!on) setQuote(detail.amountMinor);
                    }}
                    accessibilityRole="radio"
                    accessibilityState={{ selected: picked, checked: picked }}
                    style={({ pressed }) => ({
                      flexDirection: 'row',
                      alignItems: 'center',
                      gap: 12,
                      minHeight: 48,
                      paddingHorizontal: 14,
                      borderRadius: 14,
                      borderWidth: 1.5,
                      borderColor: picked ? t.colors.accent : t.colors.line,
                      backgroundColor: picked ? t.colors.accentSoft : t.colors.surface,
                      opacity: pressed ? 0.85 : 1,
                    })}
                  >
                    <View
                      style={{
                        width: 20,
                        height: 20,
                        borderRadius: 999,
                        borderWidth: 2,
                        borderColor: picked ? t.colors.accent : t.colors.line,
                        alignItems: 'center',
                        justifyContent: 'center',
                      }}
                    >
                      {picked ? <View style={{ width: 10, height: 10, borderRadius: 999, backgroundColor: t.colors.accent }} /> : null}
                    </View>
                    <RNText style={tx('700', 14.5, picked ? t.colors.accentDeep : t.colors.ink, { flex: 1 })}>{label}</RNText>
                  </Pressable>
                );
              })}
            </View>
          ) : null}
          {worker && realId ? (
            <View style={{ flexDirection: 'row', backgroundColor: t.colors.surface2, borderRadius: 14, padding: 4, gap: 4, marginBottom: 14 }}>
              {([['Price only', false], ['Price + proposal', true]] as const).map(([label, on]) => (
                <Pressable
                  key={label}
                  onPress={() => setWithProposal(on)}
                  accessibilityRole="button"
                  accessibilityState={{ selected: withProposal === on }}
                  style={{
                    flex: 1,
                    height: 40,
                    borderRadius: 11,
                    alignItems: 'center',
                    justifyContent: 'center',
                    backgroundColor: withProposal === on ? t.colors.surface : 'transparent',
                    borderWidth: withProposal === on ? 1 : 0,
                    borderColor: t.colors.line,
                  }}
                >
                  <RNText style={tx('700', 13.5, withProposal === on ? t.colors.ink : t.colors.muted)}>{label}</RNText>
                </Pressable>
              ))}
            </View>
          ) : null}
          {/* Accepting the posted price: the "Accept" choice above already names it. */}
          {worker && !counterMode ? null : (
          <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
            <Pressable
              onPress={() => setQuote((q) => Math.max(MIN_QUOTE_MINOR, q - QUOTE_STEP_MINOR))}
              accessibilityRole="button"
              accessibilityLabel="Lower your offer"
              style={({ pressed }) => ({
                width: 40,
                height: 40,
                borderRadius: 999,
                borderWidth: 1.5,
                borderColor: t.colors.line,
                backgroundColor: t.colors.surface,
                alignItems: 'center',
                justifyContent: 'center',
                transform: [{ scale: pressed ? 0.92 : 1 }],
              })}
            >
              <Icon name="minus" size={18} color={t.colors.ink} strokeWidth={2.2} />
            </Pressable>

            <View style={{ flex: 1, alignItems: 'center' }}>
              <AmountField
                rupees={quote > 0 ? Math.round(quote / 100) : null}
                onChangeRupees={(r) => setQuote((r ?? 0) * 100)}
                min={0}
                style={tx('800', 34, t.colors.ink, { letterSpacing: -0.8 })}
              />
              <RNText style={tx('500', 12, deltaColor, { marginTop: 2 })}>{deltaText}</RNText>
            </View>

            <Pressable
              onPress={() => setQuote((q) => q + QUOTE_STEP_MINOR)}
              accessibilityRole="button"
              accessibilityLabel="Raise your offer"
              style={({ pressed }) => ({
                width: 40,
                height: 40,
                borderRadius: 999,
                borderWidth: 1.5,
                borderColor: t.colors.line,
                backgroundColor: t.colors.surface,
                alignItems: 'center',
                justifyContent: 'center',
                transform: [{ scale: pressed ? 0.92 : 1 }],
              })}
            >
              <Icon name="plus" size={18} color={t.colors.ink} strokeWidth={2.2} />
            </Pressable>
          </View>
          )}


          {worker && withProposal ? (
            <View style={{ marginTop: t.spacing.lg }}>
              <RNText style={tx('700', 11, t.colors.muted, { letterSpacing: 1.2, marginBottom: 6 })}>YOUR PROPOSAL</RNText>
              <View style={{ borderWidth: 1.5, borderColor: t.colors.accentBorder, backgroundColor: t.colors.surface, borderRadius: 14, padding: 12 }}>
                <TextInput
                  value={proposal}
                  onChangeText={setProposal}
                  multiline
                  maxLength={500}
                  placeholder="Say how you will do it and when you can start"
                  placeholderTextColor={t.colors.muted}
                  accessibilityLabel="Your proposal"
                  style={tx('400', 14, t.colors.ink, {
                    minHeight: 96,
                    padding: 0,
                    textAlignVertical: 'top',
                    lineHeight: 20,
                    ...(Platform.OS === 'web' ? ({ outlineStyle: 'none' } as object) : null),
                  })}
                />
                <RNText style={tx('400', 11.5, t.colors.muted, { alignSelf: 'flex-end', marginTop: 4 })}>{proposal.length} / 500</RNText>
              </View>
              {proposalIssue ? (
                <RNText accessibilityRole="alert" style={tx('600', 12, t.colors.signalDeep, { marginTop: 6, lineHeight: 17 })}>
                  {offerIssueMessage(proposalIssue)}
                </RNText>
              ) : null}
            </View>
          ) : (
            // With the offers list on the page, the line over the button says who sees what: not twice.
            worker && realId && !boardOn ? (
              <RNText style={tx('400', 13, t.colors.muted, { marginTop: 14, textAlign: 'center' })}>
                Quick. The customer sees your price and your profile.
              </RNText>
            ) : null
          )}

          {worker && realId && (noDate || live?.dueAt) ? (
            <View style={{ marginTop: t.spacing.lg }}>
              <OfferTimingPicker
                caps
                noDate={noDate}
                taskDueAt={noDate ? null : (live?.dueAt ?? null)}
                value={shownTiming}
                onChange={setTiming}
                onPickDate={() => setFinishPicker(true)}
              />
            </View>
          ) : null}

          {worker && realId ? (
            /* Other workers see the offers on an open task (V08b, migration 324): say what they see before it is sent. */
            <RNText style={tx('500', 12, t.colors.muted, { marginTop: t.spacing.lg, textAlign: 'center', lineHeight: 17 })}>
              Other workers can see your name, rating and price. Your message goes only to the customer.
            </RNText>
          ) : null}
          <Button
            label={busy ? 'Sending…' : cta}
            disabled={busy || proposalShort || proposalIssue !== null || (worker && underMin)}
            onPress={onSendPress}
            style={{ marginTop: t.spacing.lg }}
          />
          <RNText style={tx('500', 12, t.colors.muted, { marginTop: 10, textAlign: 'center' })}>
            One offer per task. You can edit it later.
          </RNText>
        </Card>
        );

  return { ...s, offerPanel };
}
