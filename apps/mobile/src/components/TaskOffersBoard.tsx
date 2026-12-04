import { useEffect, useState } from 'react';
import { View, Text as RNText, ActivityIndicator, type ViewStyle } from 'react-native';
import { useTheme } from '../providers/ThemeProvider';
import { useFocusTick } from '../providers/NavProvider';
import { listTaskOffers, type TaskOfferBoard, type TaskOfferPeek } from '../data/api';
import { cardSurface, formatINR } from './ui';
import { timeAgo } from './kit';
import { tx } from './primitives';
import { PersonFace } from './JobPageParts';
import { hoursLabel } from '../lib/hoursLabel';

/** How many offers show before "Show all"; the server sends the cheapest 30 (plus your own). */
const FIRST = 5;

/**
 * "Offers on this task (N)": what other workers are offering on an open task (owner video notes, 4 Dec 2026,
 * V08b), like the customer's list of offers but read-only: name, rating, price, when it was sent and the time
 * it needs, cheapest first, your own marked "Your offer". The server (migration 324) decides who may see it
 * and sends only those fields: never anyone's message, contacts or place. Draws nothing when the read fails.
 */
export function TaskOffersBoard({ taskId, refreshKey = 0, style }: { taskId: string; refreshKey?: number; style?: ViewStyle }) {
  const focusTick = useFocusTick();
  const [board, setBoard] = useState<TaskOfferBoard | null | undefined>(undefined);

  useEffect(() => {
    let alive = true;
    void listTaskOffers(taskId)
      .then((b) => alive && setBoard(b))
      .catch(() => alive && setBoard((prev) => prev ?? null));
    return () => {
      alive = false;
    };
  }, [taskId, refreshKey, focusTick]);

  if (board === null) return null;
  return <TaskOffersCard board={board} style={style} />;
}

/** The card itself: undefined while loading. Split from the read so it can be drawn from any data. */
export function TaskOffersCard({ board, style }: { board: TaskOfferBoard | undefined; style?: ViewStyle }) {
  const t = useTheme();
  const [all, setAll] = useState(false);
  const offers = board?.offers ?? [];
  const shown = all ? offers : offers.slice(0, FIRST);
  const total = board?.total ?? 0;
  const hiddenByCap = Math.max(0, total - offers.length);

  return (
    <View testID="task-offers-board" style={[cardSurface(t, 18), { padding: 16 }, style]}>
      <RNText accessibilityRole="header" style={tx('800', 15, t.colors.ink)}>
        {board ? `Offers on this task (${total})` : 'Offers on this task'}
      </RNText>
      <RNText style={tx('400', 12, t.colors.muted, { marginTop: 3, lineHeight: 17 })}>
        What other workers are offering, lowest price first. Their messages go only to the customer.
      </RNText>

      {board === undefined ? (
        <ActivityIndicator color={t.colors.muted} style={{ marginTop: 14, alignSelf: 'flex-start' }} />
      ) : offers.length === 0 ? (
        <RNText style={tx('600', 13.5, t.colors.text, { marginTop: 14 })}>No offers yet. Be the first.</RNText>
      ) : (
        <View style={{ marginTop: 6 }}>
          {shown.map((o, i) => (
            <OfferRow key={`${o.price_minor}-${o.created_at}-${i}`} offer={o} first={i === 0} />
          ))}
        </View>
      )}

      {offers.length > FIRST ? (
        <RNText
          accessibilityRole="button"
          onPress={() => setAll((v) => !v)}
          style={tx('700', 13, t.colors.accentDeep, { marginTop: 12, paddingVertical: 4 })}
        >
          {all ? 'Show fewer' : `Show all ${offers.length}`}
        </RNText>
      ) : null}
      {all && hiddenByCap > 0 ? (
        <RNText style={tx('400', 12, t.colors.muted, { marginTop: 6 })}>
          {`The ${offers.length} lowest are shown. ${hiddenByCap} more ${hiddenByCap === 1 ? 'is' : 'are'} higher.`}
        </RNText>
      ) : null}
    </View>
  );
}

function OfferRow({ offer, first }: { offer: TaskOfferPeek; first: boolean }) {
  const t = useTheme();
  const rated = (offer.worker_rating_count ?? 0) > 0;
  const name = offer.mine ? 'You' : offer.display_name?.trim() || 'Worker';
  const rating = rated ? `★ ${Number(offer.worker_rating_avg ?? 0).toFixed(1)} (${offer.worker_rating_count})` : 'New worker';
  return (
    <View
      accessibilityLabel={`${offer.mine ? 'Your offer' : name}: ${formatINR(offer.price_minor)}, ${rating}, done in about ${hoursLabel(offer.time_limit_minutes)}`}
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        gap: 11,
        paddingVertical: 11,
        borderTopWidth: first ? 0 : 1,
        borderTopColor: t.colors.line,
        ...(offer.mine ? { backgroundColor: t.colors.accentSoft, borderRadius: 12, paddingHorizontal: 10, marginHorizontal: -10 } : null),
      }}
    >
      <PersonFace role="worker" name={offer.mine ? 'You' : name} size={36} />
      <View style={{ flex: 1, minWidth: 0 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
          <RNText style={tx('700', 14, t.colors.ink, { flexShrink: 1 })} numberOfLines={1}>{name}</RNText>
          {offer.mine ? (
            <View style={{ borderRadius: 999, paddingHorizontal: 8, paddingVertical: 2, backgroundColor: t.colors.btn }}>
              <RNText style={tx('800', 10.5, t.colors.onBtn)}>Your offer</RNText>
            </View>
          ) : null}
        </View>
        <RNText style={tx('600', 11.5, rated ? t.colors.goldInk : t.colors.muted, { marginTop: 2 })}>{rating}</RNText>
        <RNText style={tx('400', 11.5, t.colors.muted, { marginTop: 2 })} numberOfLines={1}>
          {`Offered ${timeAgo(offer.created_at)} · done in ~${hoursLabel(offer.time_limit_minutes)}`}
        </RNText>
      </View>
      <RNText style={tx('800', 16, t.colors.ink, { fontVariant: ['tabular-nums'] })}>{formatINR(offer.price_minor)}</RNText>
    </View>
  );
}
