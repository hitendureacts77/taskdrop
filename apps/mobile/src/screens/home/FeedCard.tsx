import { memo } from 'react';
import { Icon } from '../../components/Icon';
import { View, Text as RNText } from 'react-native';
import { WhyLine } from '../../components/SmartSearch';
import { type Theme } from '../../theme';
import { FadeIn, Pressy, tx } from '../../components/primitives';
import { TaskMediaThumb } from '../../components/TaskMediaThumb';
import { PromotedPill, promotedBorder } from '../../components/PromotedPill';
import { OnlyOnTaskDropPill } from '../../components/OnlyOnTaskDropPill';
import { priceWords, tagInk, type FeedRow } from './feedRows';

export const FeedCard = memo(function FeedCard({
  row,
  index,
  worker,
  onOpen,
  onCounter,
  onAccept,
  quoted,
  mediaUrl,
  t,
}: {
  row: FeedRow;
  index: number;
  worker: boolean;
  onOpen: () => void;
  onCounter: () => void;
  onAccept: () => void;
  /** This worker already sent an offer on the task: one per task, so the card offers an edit instead. */
  quoted?: boolean;
  /** Signed once for the whole page, not once per card. */
  mediaUrl?: string | null;
  t: Theme;
}) {
  const priceLabel = worker ? 'THEIR OFFER' : 'THEIR RATE';
  // A Hunt takes finds, and a second offer on the same task is refused: either way one button opens the task.
  const hunt = worker && Boolean(row.hunt);
  const single = hunt || (worker && Boolean(quoted));
  return (
    <FadeIn duration={400} delay={Math.min(index, 8) * 70} translateY={10} style={{ marginTop: 12 }}>
      <Pressy containsControls
        onPress={onOpen}
        scaleTo={0.985}
        style={{
          backgroundColor: t.colors.surface,
          borderWidth: 1,
          borderColor: t.colors.line,
          // Only a promoted card in a top spot gets the 1.5px side-colour border (adRank > 0).
          ...promotedBorder(t, worker ? 'earn' : 'hire', row.adRank > 0),
          borderRadius: 14,
          padding: 15,
        }}
      >
        {row.sponsored && <PromotedPill side={worker ? 'earn' : 'hire'} style={{ marginBottom: 11 }} />}

        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
          <View
            style={{
              width: 38,
              height: 38,
              borderRadius: 999,
              backgroundColor: t.colors.surface2,
              alignItems: 'center',
              justifyContent: 'center',
              flexShrink: 0,
            }}
          >
            <Icon name="user" size={17} color={t.colors.muted} />
          </View>
          <View style={{ flex: 1, minWidth: 0 }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 7 }}>
              <RNText style={tx('700', 14, t.colors.ink)}>{row.who}</RNText>
              <RNText style={tx('400', 12, t.colors.muted)}>
                {row.rating === 'new' ? 'new here' : '★ ' + row.rating}
              </RNText>
              <RNText style={tx('700', 9, tagInk(t, row.tag), { letterSpacing: 1.26, marginLeft: 'auto' })}>
                {row.tag}
              </RNText>
            </View>
            <RNText style={tx('400', 12, t.colors.muted, { marginTop: 3 })} numberOfLines={1}>
              {row.whoMeta}
            </RNText>
          </View>
        </View>

        <View style={{ flexDirection: 'row', gap: 13, marginTop: 12 }}>
          {row.hasMedia && (
            <TaskMediaThumb
              path={row.mediaPath}
              kind={row.mediaKind}
              seconds={row.mediaSeconds}
              url={mediaUrl}
              size={62}
            />
          )}
          <View style={{ flex: 1, minWidth: 0 }}>
            {row.only ? <OnlyOnTaskDropPill style={{ marginBottom: 6 }} /> : null}
            <RNText style={tx('700', 16, t.colors.ink, { letterSpacing: -0.16 })}>{row.title}</RNText>
            <RNText
              style={tx('400', 13, t.colors.muted, { marginTop: 5, lineHeight: 19 })}
              numberOfLines={1}
            >
              {row.meta}
            </RNText>
            <WhyLine role={worker ? 'earn' : 'hire'} why={row.why} />
          </View>
        </View>

        <View
          style={{
            flexDirection: 'row',
            flexWrap: 'wrap',
            alignItems: 'center',
            gap: 10,
            marginTop: 14,
            paddingTop: 13,
            borderTopWidth: 1,
            borderTopColor: t.colors.line,
          }}
        >
          {/* The price never breaks inside the number (₹1,55 / 0 on narrow desktop cards, task 1.19 D check); when the
              card is too narrow the buttons move to their own line instead (the row wraps). */}
          {/* ~11.5 px a character at 19 px bold: the column never gets narrower than its price. */}
          <View style={{ flex: 1, minWidth: Math.ceil(priceWords(row.amountMinor).length * 11.5) }}>
            <RNText style={tx('400', 10, t.colors.muted, { letterSpacing: 1.4 })}>{priceLabel}</RNText>
            <RNText style={tx('800', 19, t.colors.accentDeep, { marginTop: 3 })} numberOfLines={1}>{priceWords(row.amountMinor)}</RNText>
          </View>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, marginLeft: 'auto' }}>
          {single ? null : (
          <Pressy
            onPress={onCounter}
            style={{
              borderWidth: 1,
              borderColor: t.colors.line,
              borderRadius: 999,
              paddingVertical: 10,
              paddingHorizontal: 15,
            }}
          >
            <RNText style={tx('600', 13, t.colors.muted)}>Counteroffer</RNText>
          </Pressy>
          )}
          <Pressy
            onPress={single ? onOpen : onAccept}
            label={single ? (hunt ? `I’m looking for ${row.title}` : `Edit your offer for ${row.title}`) : undefined}
            style={{
              backgroundColor: t.colors.btn,
              borderRadius: 999,
              paddingVertical: 10,
              paddingHorizontal: 16,
              shadowColor: t.colors.accent,
              shadowOpacity: 0.4,
              shadowRadius: 10,
              shadowOffset: { width: 0, height: 4 },
              elevation: 3,
            }}
          >
            <RNText style={tx('700', 13, t.colors.onAccent)}>{hunt ? 'I’m looking' : quoted ? 'Edit your offer' : 'Accept'}</RNText>
          </Pressy>
          </View>
        </View>
      </Pressy>
    </FadeIn>
  );
});
