import { useNav } from '../providers/NavProvider';
import { View, Text as RNText } from 'react-native';
import { Screen } from '../components/ui';
import { BackButton, EmptyState, LoadFailed, Shimmer, systemHeader } from '../components/kit';
import { TwoPane } from '../components/TwoPane';
import { tx } from '../components/primitives';
import { useActiveState } from './active/useActiveState';
import { buildActiveFacts } from './active/buildActiveFacts';
import { buildActiveCards } from './active/buildActiveCards';
import { buildActiveProof } from './active/buildActiveProof';

/**
 * A job in progress, for both sides, from the task itself.
 *
 * Laid out like an Upwork contract page (D31 v11, boards Active and WorkActive): the other person on top, a
 * banner saying where the job stands, the submitted work (or, for the worker, the proof being written), the
 * money, the progress steps and the job's details. On a wide desktop the money and details sit in a side column.
 *
 * The clock counts down to the poster's deadline and stops the moment the
 * worker marks the work done. The worker finishes by sending proof -- what
 * they did, with photos or documents; the poster reviews it and releases the
 * money, asks for changes, or, if they don't answer within the review
 * window, the money is released to the worker automatically.
 */
// Keyed by the task, so opening another task in the same place on the web never keeps the last one's typed
// proof, picks or filters on screen (the same as TaskDetailScreen).
export function ActiveScreen() {
  const { params } = useNav();
  return <ActiveBody key={typeof params.taskId === 'string' ? params.taskId : ''} />;
}

function ActiveBody() {
  const s1 = useActiveState();
  const { t, back, split, contentWidth, detail, setDetail, failed, loadOrFail, task, worker, knownTitle, desktopHeader } = s1;
  if (detail === undefined) {
    // The page's outline (the other person, where the job stands, the money) under the known title, never a lone
    // spinner. A failed read ends in the Retry card below.
    return (
      <Screen padded={false}>
        {desktopHeader !== undefined ? (
          desktopHeader
        ) : (
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 14, paddingHorizontal: 20, paddingTop: 10 }}>
            <BackButton onBack={back} title={knownTitle} />
            {systemHeader ? null : <RNText style={tx('700', 17, t.colors.ink, { flex: 1 })} numberOfLines={1}>{knownTitle}</RNText>}
          </View>
        )}
        <View style={{ paddingHorizontal: 20, paddingTop: 12, gap: 12 }} accessibilityLabel="Loading the task">
          <Shimmer height={72} />
          <Shimmer height={96} />
          <Shimmer height={150} />
        </View>
      </Screen>
    );
  }
  if (!detail || !task) {
    return (
      <Screen padded={false}>
        {desktopHeader !== undefined ? (
          desktopHeader
        ) : (
          <View style={{ paddingHorizontal: 20, paddingTop: 10 }}>
            <BackButton onBack={back} />
          </View>
        )}
        {failed ? (
          <LoadFailed
            onRetry={() => {
              setDetail(undefined);
              void loadOrFail();
            }}
          />
        ) : (
          <EmptyState icon="briefcase" title="This task isn’t available" body="Open it again from My Work or My Tasks." />
        )}
      </Screen>
    );
  }
  const s2 = buildActiveFacts(s1, detail, task);
  const s3 = buildActiveCards(s2);
  const { headerRow, personCard, bannerView, proofCard, historyCard } = s3;
  const s4 = buildActiveProof(s3);
  const { proofForm, moneyCard, progressCard, crewCard, detailsCards, whatNext, bottomReport, sheets } = s4;
  if (split) {
    // Wide desktop: the person, where it stands, the work and the progress on the left; the money and the
    // job's details in a side column on the right (components/TwoPane.tsx).
    return (
      <Screen padded={false}>
        {headerRow}
        {/* The cards line up with the page header, 20 px in from the column edge. */}
        <View style={{ flex: 1, paddingHorizontal: 20 }}>
        <TwoPane
          fixed="right"
          width={Math.round(Math.min(380, Math.max(320, contentWidth('feed') * 0.3)))}
          left={
            <View style={{ marginTop: -12 }}>
              {personCard}
              {bannerView}
              {worker ? (proofCard ?? proofForm) : proofCard}
              {historyCard}
              {progressCard}
              {crewCard}
              {bottomReport}
            </View>
          }
          right={
            <View style={{ marginTop: -12 }}>
              {moneyCard}
              {detailsCards}
              {whatNext}
            </View>
          }
          single={null}
        />
        </View>
        {sheets}
      </Screen>
    );
  }

  return (
    <Screen scroll padded={false}>
      <View style={{ paddingHorizontal: 20, paddingTop: 6, paddingBottom: 28 }}>
        {headerRow}
        {personCard}
        {bannerView}
        {worker ? (
          <>
            {moneyCard}
            {detailsCards}
            {proofCard ?? proofForm}
            {historyCard}
          </>
        ) : (
          <>
            {proofCard}
            {historyCard}
            {moneyCard}
            {detailsCards}
          </>
        )}
        {progressCard}
        {crewCard}
        {whatNext}
        {bottomReport}
      </View>
      {sheets}
    </Screen>
  );
}

