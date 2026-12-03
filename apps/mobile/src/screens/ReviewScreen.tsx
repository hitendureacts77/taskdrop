import { useEffect, useRef, useState } from 'react';
import { Icon } from '../components/Icon';
import { View, Text as RNText, TextInput, Pressable, Animated } from 'react-native';
import { Screen, cardSurface } from '../components/ui';
import { useTheme } from '../providers/ThemeProvider';
import { useNav } from '../providers/NavProvider';
import { useMode } from '../providers/ModeProvider';
import { useApp } from '../providers/AppStateProvider';
import { myTaskPeople, submitReview, type MyReview } from '../data/api';
import { fontFamilyFor } from '../theme';
import { tx } from '../components/primitives';
import { KeyboardSafe } from '../components/KeyboardSafe';
import { ActionBar, FormPage, FormSection } from '../components/FormPage';
import { PrimaryButton, TopBar } from '../components/kit';
import { useLayout } from '../lib/layout';
import { REVIEW_COMMENT_MAX, canSubmitReview, praiseAllowed, reviewBody } from '../lib/reviewBody';
import { ALREADY_REVIEWED, reviewPriceLine } from '../lib/reviewOnce';
import { dayMonth } from '../lib/myTasksBoard';

/**
 * Ratings & review — pixel parity with docs/design/_design_markup.html lines
 * 964-994 (avatar, star row with scale-on-select, review word, praise chips,
 * comment box, submit). Data/handlers mirror docs/design/_design_source.jsx
 * lines 812-832 (starRow/reviewWord/praiseChips/submitReview).
 */

const WORDS = ['Poor', 'Fair', 'Good', 'Great', 'Excellent'];
const PRAISE = ['On time', 'Great communication', 'Fair price', 'Went the extra mile', 'Careful work'];

const FALLBACK_TASK = {
  worker: { title: 'Vintage 35mm film camera', price: '₹4,200' },
  poster: { title: 'Assemble a wardrobe', price: '₹1,200' },
} as const;

/** Scale-up feedback on selection, ~ the markup's star transform:scale(1.06). */
function Star({ label, selected, onPress, color }: { label: string; selected: boolean; onPress: () => void; color: string }) {
  const scale = useRef(new Animated.Value(selected ? 1.06 : 1)).current;
  useEffect(() => {
    const anim = Animated.timing(scale, { toValue: selected ? 1.06 : 1, duration: 200, useNativeDriver: true });
    anim.start();
    return () => anim.stop();
  }, [selected, scale]);
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={label} aria-selected={selected} onPress={onPress} hitSlop={8}>
      <Animated.Text style={[tx('400', 33, color), { transform: [{ scale }] }]}>★</Animated.Text>
    </Pressable>
  );
}

function PraiseChip({
  label,
  active,
  onPress,
}: {
  label: string;
  active: boolean;
  onPress: () => void;
}) {
  const t = useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      onPress={onPress}
      style={({ pressed }) => [
        {
          backgroundColor: active ? t.colors.accentSoft : 'transparent',
          borderWidth: 1,
          borderColor: active ? t.colors.accent : t.colors.line,
          borderRadius: 999,
          paddingVertical: 9,
          paddingHorizontal: 15,
          transform: [{ scale: pressed ? 0.96 : 1 }],
        },
      ]}
    >
      <RNText style={tx('600', 13, active ? t.colors.ink : t.colors.muted)}>{label}</RNText>
    </Pressable>
  );
}

/** Ratings & review — 1-5 stars, praise chips, a comment, then submit. */
export function ReviewScreen() {
  const t = useTheme();
  const { params, back, go } = useNav();
  const { mode } = useMode();
  const { openTask, celebrate, flash } = useApp();
  const { desktop } = useLayout();

  // B76 / W2-4: no stars until the person taps one; Submit stays off until then.
  const [stars, setStars] = useState(0);
  // Nothing is ticked for them: praise a poster never chose must not go out with the review.
  const [praise, setPraise] = useState<number[]>([]);
  const [comment, setComment] = useState('');
  const [busy, setBusy] = useState(false);

  const taskId = typeof params.taskId === 'string' ? params.taskId : null;
  // One review per task (migration 284): my review once given (read-only), null when not given, undefined while asking.
  const [given, setGiven] = useState<MyReview | null | undefined>(taskId ? undefined : null);
  const [whoName, setWhoName] = useState<string | null>(null);
  useEffect(() => {
    if (!taskId) return;
    let live = true;
    myTaskPeople([taskId])
      .then((list) => {
        if (!live) return;
        const mine = list.find((x) => x.taskId === taskId);
        setGiven(mine?.myReview ?? null);
        if (mode !== 'worker') setWhoName(mine?.worker?.display_name ?? null);
      })
      // Not known: show the form; the server still refuses a second review.
      .catch(() => live && setGiven(null));
    return () => {
      live = false;
    };
  }, [taskId, mode]);

  const fallback = FALLBACK_TASK[mode];
  const title = typeof params.title === 'string' ? params.title : (openTask?.title ?? fallback.title);
  // The amount of the task being reviewed, when the screen that opened this knows it;
  // the sample price is only for a review opened with no task at all.
  const price = typeof params.price === 'string' ? params.price : (openTask?.price ?? fallback.price);

  const reviewWho = mode === 'worker' ? 'the customer' : (whoName ?? 'the worker');
  // The same figure the card shows: on the hiring side, what was paid (offer + service fee).
  const priceLine = reviewPriceLine(price, mode === 'worker' ? 'earn' : 'hire');

  const togglePraise = (i: number) => {
    setPraise((prev) => (prev.includes(i) ? prev.filter((x) => x !== i) : [...prev, i]));
  };

  const submit = async () => {
    if (busy || !canSubmitReview(stars) || given) return;
    if (!taskId) {
      flash('This is a sample task — open a real one from your requests');
      return;
    }
    setBusy(true);
    try {
      {
        // reviews has no praise column, so the chips ride along in the comment
        // rather than being dropped on the floor.
        const tags = praise.map((i) => PRAISE[i]).filter(Boolean);
        // Praise only goes with a good rating (4-5 stars); reviewBody drops it below that.
        await submitReview(taskId, stars, reviewBody(stars, tags, comment));
      }
      celebrate('Review posted');
      // My Tasks is a tab, so the bar stays; 'orders' is a pushed screen with none on phones.
      go('myTasks');
    } catch (e) {
      const msg = e instanceof Error ? e.message : 'Could not post that review';
      flash(msg);
      // Already reviewed (another device, or a double tap): show the review that stands instead of the form.
      if (msg === ALREADY_REVIEWED && taskId) void myTaskPeople([taskId]).then((l) => setGiven(l.find((x) => x.taskId === taskId)?.myReview ?? null)).catch(() => {});
    } finally {
      setBusy(false);
    }
  };

  // The task being reviewed, and (once a star is tapped) a read-back of the review as it will go out.
  const aside = (
    <View
      style={{
        backgroundColor: t.colors.surface,
        borderWidth: 1,
        borderColor: t.colors.line,
        borderRadius: t.radius.lg,
        padding: 20,
      }}
    >
      <RNText style={tx('700', 15, t.colors.ink)} numberOfLines={2}>
        {title}
      </RNText>
      <RNText style={tx('400', 13, t.colors.muted, { marginTop: 4 })}>{priceLine}</RNText>
      {stars > 0 ? (
        <View style={{ marginTop: 16, paddingTop: 14, borderTopWidth: 1, borderTopColor: t.colors.line }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
            <RNText style={tx('400', 18, t.colors.accentDeep)}>{'★'.repeat(stars)}</RNText>
            <RNText style={tx('700', 13, t.colors.accentDeep)}>{WORDS[stars - 1]}</RNText>
          </View>
          {comment.trim() ? (
            <RNText style={tx('400', 13, t.colors.text, { marginTop: 8, lineHeight: 19 })}>{comment.trim()}</RNText>
          ) : null}
        </View>
      ) : null}
    </View>
  );

  if (given) {
    return (
      <Screen padded={false}>
        <TopBar title="Your review" onBack={back} />
        <View style={{ paddingHorizontal: 20, paddingTop: 10, alignItems: 'center' }}>
          <RNText style={tx('800', 22, t.colors.ink, { letterSpacing: -0.6, textAlign: 'center' })}>
            {mode === 'worker' ? 'You rated the customer' : whoName ? `You rated ${whoName}` : 'You rated the worker'}
          </RNText>
          <RNText style={tx('400', 14, t.colors.muted, { marginTop: 8, textAlign: 'center' })}>
            {title} · {priceLine}
          </RNText>
          <View accessible accessibilityLabel={`${given.rating} out of 5 stars`} style={{ flexDirection: 'row', gap: 12, marginTop: 22 }}>
            {[1, 2, 3, 4, 5].map((n) => (
              <RNText key={n} style={tx('400', 33, n <= given.rating ? t.colors.accentDeep : t.colors.line)}>★</RNText>
            ))}
          </View>
          <RNText style={tx('700', 14, t.colors.accentDeep, { marginTop: 11 })}>
            {WORDS[given.rating - 1]} · posted {dayMonth(given.createdAt)}
          </RNText>
          {given.comment ? (
            <View style={{ ...cardSurface(t, 14), padding: 14, marginTop: 20, alignSelf: 'stretch' }}>
              <RNText style={tx('400', 14, t.colors.text, { lineHeight: 20 })}>{given.comment}</RNText>
            </View>
          ) : null}
          <RNText style={tx('400', 13, t.colors.muted, { marginTop: 18, textAlign: 'center', lineHeight: 19 })}>
            You review a task once, so this is the review that stays on their profile.
          </RNText>
          <View style={{ alignSelf: 'stretch', marginTop: 22 }}>
            <PrimaryButton label="Done" onPress={back} />
          </View>
        </View>
      </Screen>
    );
  }

  return (
    <Screen padded={false}>
      {desktop ? <TopBar title="Ratings & review" onBack={back} /> : null}
      <FormPage
        phoneActions="pinned"
        scrollProps={{
          hugContent: true,
          style: { flex: 1 },
          contentContainerStyle: { paddingHorizontal: 20, paddingTop: 6 },
          showsVerticalScrollIndicator: false,
        }}
        aside={aside}
        actions={
          desktop ? (
            <ActionBar>
              <PrimaryButton
                label={busy ? 'Posting…' : 'Submit review'}
                onPress={() => void submit()}
                disabled={!canSubmitReview(stars) || given === undefined}
              />
            </ActionBar>
          ) : (
            <KeyboardSafe style={{ paddingHorizontal: 20, paddingTop: 14, paddingBottom: 24 }}>
              <Pressable
                onPress={submit}
                disabled={!canSubmitReview(stars) || busy || given === undefined}
                accessibilityRole="button"
                accessibilityState={{ disabled: !canSubmitReview(stars) || busy }}
                style={({ pressed }) => [
                  {
                    opacity: canSubmitReview(stars) ? 1 : 0.45,
                    backgroundColor: t.colors.btn,
                    borderRadius: 999,
                    paddingVertical: 16,
                    alignItems: 'center',
                    shadowColor: t.colors.accent,
                    shadowOpacity: 0.4,
                    shadowRadius: 10,
                    shadowOffset: { width: 0, height: 4 },
                    elevation: 3,
                    transform: [{ scale: pressed ? 0.96 : 1 }],
                  },
                ]}
              >
                <RNText style={tx('700', 16, t.colors.onAccent)}>
                  {busy ? 'Posting…' : 'Submit review'}
                </RNText>
              </Pressable>
            </KeyboardSafe>
          )
        }
      >
        {desktop ? null : (
          <Pressable onPress={back} hitSlop={10} accessibilityRole="button" accessibilityLabel="Back">
            <RNText style={tx('400', 20, t.colors.ink)}>✕</RNText>
          </Pressable>
        )}

        <FormSection first>
        <View style={{ alignItems: 'center', marginTop: desktop ? 0 : 22 }}>
          <View
            style={{
              width: 68,
              height: 68,
              borderRadius: 999,
              backgroundColor: t.colors.surface2,
              alignItems: 'center',
              justifyContent: 'center',
            }}
          >
            <Icon name="user" size={26} color={t.colors.muted} />
          </View>
          <RNText style={tx('800', 23, t.colors.ink, { letterSpacing: -0.69, marginTop: 14, textAlign: 'center' })}>
            How did {reviewWho} do?
          </RNText>
          {desktop ? null : (
            <RNText style={tx('400', 14, t.colors.muted, { marginTop: 8, textAlign: 'center' })}>
              {title} · {priceLine}
            </RNText>
          )}

          <View style={{ flexDirection: 'row', justifyContent: 'center', gap: 12, marginTop: 22 }}>
            {[1, 2, 3, 4, 5].map((n) => (
              <Star
                key={n}
                label={n === 1 ? '1 star' : `${n} stars`}
                selected={n <= stars}
                onPress={() => setStars(n)}
                color={n <= stars ? t.colors.accent : t.colors.line}
              />
            ))}
          </View>
          <RNText style={tx('700', 14, t.colors.accentDeep, { marginTop: 11 })}>
            {stars > 0 ? WORDS[stars - 1] : 'Tap a star to rate'}
          </RNText>
        </View>
        </FormSection>

        {praiseAllowed(stars) && (
          <FormSection title="What went well">
            {desktop ? null : (
              <RNText style={tx('400', 11, t.colors.muted, { letterSpacing: 1.54, marginTop: 26 })}>
                WHAT WENT WELL
              </RNText>
            )}
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: desktop ? 0 : 11 }}>
              {PRAISE.map((label, i) => (
                <PraiseChip key={label} label={label} active={praise.includes(i)} onPress={() => togglePraise(i)} />
              ))}
            </View>
          </FormSection>
        )}

        <FormSection title="Write a review" hint="Optional">
        {desktop ? null : (
          <RNText style={tx('400', 11, t.colors.muted, { letterSpacing: 1.54, marginTop: 22 })}>
            WRITE A REVIEW · OPTIONAL
          </RNText>
        )}
        <TextInput
          value={comment}
          onChangeText={setComment}
          placeholder="What was it like to work with them? Was it done well, on time, easy to talk to?"
          placeholderTextColor={t.colors.muted}
          multiline
          maxLength={REVIEW_COMMENT_MAX}
          style={{
            ...cardSurface(t, 14),
            padding: 14,
            marginTop: desktop ? 0 : 11,
            minHeight: 88,
            textAlignVertical: 'top',
            color: t.colors.ink,
            fontFamily: fontFamilyFor('400'),
            fontSize: 14,
            lineHeight: 20,
          }}
        />
        </FormSection>
      </FormPage>
    </Screen>
  );
}
