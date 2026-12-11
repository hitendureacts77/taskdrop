import { workTabParams } from '../../lib/workTabs';
import { ConfirmDialog } from '../../components/kit';
import { ReportSheet } from '../../components/ReportSheet';
import { View } from 'react-native';
import { formatINR } from '../../components/ui';
import { getMyBid } from '../../data/api';
import { ShareSheet } from '../../components/ShareSheet';
import { PersonSheet } from '../../components/PersonSheet';
import { BidSheet } from '../../components/lazyParts';
import { OfferSentSheet } from '../../components/OfferSentSheet';
import { DateTimeSheet } from '../../components/DateTimeSheet';
import { sendOfferWords } from '../../lib/consequences';
import { buildTaskOfferPanel } from './buildTaskOfferPanel';

export function buildTaskSheets(s: ReturnType<typeof buildTaskOfferPanel>) {
  const { go, flash, userId, detail, quote, realId, share, showPerson, setShowPerson, reporting, setReporting, otherId, setMyOffer, inviteLive, live, view, isService, other, posterRecord, recordValue, displayName, displayMeta, countering, setTiming, shownTiming, finishPicker, setFinishPicker, bidTask, setBidTask, sentOffer, setSentOffer, setOffersKey, offerAsk, setOfferAsk, commission, sendQuote, deskCard, posterCard, titleBlock, priceRow, optionsRow, detailRowsBlock, sameCardBlock, questionsBlock, offersBoard, inviteCard, offerPanel } = s;
  const sheets = (
      <>
      <ConfirmDialog
        visible={offerAsk}
        {...sendOfferWords({
          counter: countering,
          message: countering ? `${formatINR(quote)} to ${displayName} (their budget is ${formatINR(detail.amountMinor)}).` : `${formatINR(quote)} to ${displayName}.`,
          net: formatINR(Math.round(quote * (1 - commission))),
          commission,
          auto: Boolean(live?.auto) && quote <= detail.amountMinor,
          sendLabel: `Send ${formatINR(quote)}`,
        })}
        onConfirm={() => {
          setOfferAsk(false);
          void sendQuote(true);
        }}
        onCancel={() => setOfferAsk(false)}
      />
      <BidSheet
        task={bidTask}
        visible={bidTask !== null}
        inviteLive={inviteLive}
        onClose={() => setBidTask(null)}
        quietSent
        onPlaced={(info) => {
          // An edit changes the price: refresh the "Your offer" card so it never shows the old one.
          if (realId && userId) void getMyBid(realId, userId).then((b) => b && setMyOffer(b)).catch(() => {});
          setOffersKey((k) => k + 1);
          if (info?.created) setSentOffer({ priceMinor: info.priceMinor, poster: displayName, counter: info.counter, autoHire: info.autoHire });
          else go('myTasks');
        }}
      />
      <OfferSentSheet
        sent={sentOffer}
        onClose={() => setSentOffer(null)}
        onSeeIt={() => {
          setSentOffer(null);
          go('myTasks', workTabParams('sent'));
        }}
      />
      <DateTimeSheet
        visible={finishPicker}
        title="When can you finish it?"
        subtitle={shownTiming.mode === 'more' ? 'Pick a date after the customer’s date. They see it on your offer.' : 'The customer sees this on your offer.'}
        confirmLabel="Set finish date"
        initial={shownTiming.finishBy ?? undefined}
        onCancel={() => setFinishPicker(false)}
        onConfirm={(d) => { setFinishPicker(false); setTiming({ ...shownTiming, finishBy: d }); }}
      />
      <ReportSheet
        visible={reporting}
        onClose={() => setReporting(false)}
        targetType="task"
        targetId={realId}
        personId={otherId && otherId !== userId ? otherId : null}
        personName={other?.name}
      />
      <ShareSheet visible={share.open} item={share.item} onClose={share.close} flash={flash} />

      <PersonSheet
        visible={showPerson}
        onClose={() => setShowPerson(false)}
        userId={otherId}
        name={displayName}
        meta={[isService ? recordValue : posterRecord, displayMeta].filter(Boolean).join(' · ') || displayMeta}
        rating={other?.rating ?? 0}
        ratingCount={other?.ratingCount ?? 0}
        // A worker is looking at whoever posted the task, and vice versa.
        role={view.asRequest ? 'poster' : 'worker'}
      />
      </>
  );

  // Desktop cards: the task (title card, details) on the left, the price, offer and poster on the right.
  const deskLeft = (top: number) => (
    <View style={{ paddingTop: top, gap: 16 }}>
      {sameCardBlock ? (
        <View testID="task-card">{sameCardBlock}</View>
      ) : (
        <>
          <View style={deskCard}>
            {titleBlock}
            {optionsRow}
          </View>
          <View style={{ ...deskCard, paddingVertical: 8 }}>{detailRowsBlock}</View>
        </>
      )}
      {questionsBlock}
      {offersBoard}
    </View>
  );
  const deskRight = (top: number) => (
    <View style={{ paddingTop: top, gap: 16 }}>
      {priceRow && !sameCardBlock ? <View style={{ ...deskCard, paddingVertical: 0 }}>{priceRow}</View> : null}
      {inviteCard}
      {offerPanel}
      <View style={{ ...deskCard, padding: 18 }}>{posterCard}</View>
    </View>
  );

  return { ...s, sheets, deskLeft, deskRight };
}
