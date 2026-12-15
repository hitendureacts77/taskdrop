import { useEffect, useRef, useState } from 'react';
import { Icon } from '../components/Icon';
import { View, Text as RNText, TextInput, Pressable, Animated, Platform } from 'react-native';
import { Screen, cardSurface } from '../components/ui';
import { useTheme } from '../providers/ThemeProvider';
import { useNav } from '../providers/NavProvider';
import { scheduleReviewNudge } from '../lib/push';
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
import { useAppConfig } from '../components/AppGate';

/**
 * Ratings & review — pixel parity with docs/design/_design_markup.html lines
 * 964-994 (avatar, star row with scale-on-select, review word, praise chips,
 * comment box, submit). Data/handlers mirror docs/design/_design_source.jsx
 * lines 812-832 (starRow/reviewWord/praiseChips/submitReview).
 */

const WORDS = ['Poor', 'Fair', 'Good', 'Great', 'Excellent'];
const PRAISE = ['On time', 'Great communication', 'Fair price', 'Went the extra mile', 'Careful work'];

/** Scale-up feedback on selection, ~ the markup's star transform:scale(1.06). */
function Star({ label, selected, onPress, color }: { label: string; selected: boolean; onPress: () => void; color: string }) {
  const scale = useRef(new Animated.Value(selected ? 1.06 : 1)).current;
  useEffect(() => {
    const anim = Animated.timing(scale, { toValue: selected ? 1.06 : 1, duration: 200, useNativeDriver: Platform.OS !== 'web' });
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
  const { params, back, go, reset } = useNav();
  const { features } = useAppConfig();
  const { mode: appMode } = useMode();
  // Which side of the job is reviewing comes from the job that opened this screen, not the Hire/Earn switch (a
  // reminder tap or an old link has no side: then the switch decides).
  const mode = params.side === 'hire' ? 'poster' : params.side === 'earn' ? 'worker' : appMode;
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
  const [whoId, setWhoId] = useState<string | null>(null);
  useEffect(() => {
    if (!taskId) return;
    let live = true;
    myTaskPeople([taskId])
      .then((list) => {
        if (!live) return;
        const mine = list.find((x) => x.taskId === taskId);
        setGiven(mine?.myReview ?? null);
        if (mode !== 'worker') {
          setWhoName(mine?.worker?.display_name ?? null);
          setWhoId(mine?.worker?.id ?? null);
        }
      })
      // Not known: show the form; the server still refuses a second review.
      .catch(() => live && setGiven(null));
    return () => {
      live = false;
    };
  }, [taskId, mode]);

  const title = typeof params.title === 'string' ? params.title : (openTask?.title ?? 'Your task');
  // The amount of the task being reviewed, when the screen that opened this knows it.
  const price = typeof params.price === 'string' ? params.price : (openTask?.price ?? '');

  const reviewWho = mode === 'worker' ? 'the customer' : (whoName ?? 'the worker');
  // The same figure the card shows: on the hiring side, what was paid (offer + service fee).
  const priceLine = price ? reviewPriceLine(price, mode === 'worker' ? 'earn' : 'hire') : '';

  // What the after-review screen needs: the task, and who to book again.
  const afterParams = (reviewed: boolean) => ({
    taskId: taskId ?? '',
    reviewed: reviewed ? '1' : '0',
    side: mode === 'worker' ? 'earn' : 'hire',
    ...(mode !== 'worker' && whoId ? { workerId: whoId } : null),
    ...(mode !== 'worker' && whoName ? { workerName: whoName } : null),
  });

  // "Not now": one reminder tomorrow (phone only), then the same exit as Send.
  const notNow = async () => {
    if (busy) return;
    if (taskId) await scheduleReviewNudge(taskId, mode === 'worker' ? null : whoName).catch(() => false);
    reset('myTasks');
    go('reviewSent', afterParams(false));
  };

  const togglePraise = (i: number) => {
    setPraise((prev) => (prev.includes(i) ? prev.filter((x) => x !== i) : [...prev, i]));
  };

  const submit = async () => {
    if (busy || !canSubmitReview(stars) || given) return;
    if (!taskId) {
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
      // A11: the stack starts over at My tasks (Back never lands on the finished form), then the thank-you shows.
      reset('myTasks');
      go('reviewSent', afterParams(true));
    } catch (e) {
      const msg = e instanceof Error ? e.message : 'Could not post that review';
      flash(msg);
      // Already reviewed (another device, or a double tap): show the review that stands instead of the form.
      if (msg === ALREADY_REVIEWED && taskId) void myTaskPeople([taskId]).then((l) => setGiven(l.find((x) => x.taskId === taskId)?.myReview ?? null)).catch(() => {});
    } finally {
      setBusy(false);
    }
  };

  // A11: skip for now. The reminder is phone-only, so the website does not promise one.
  const notNowLink = (
    <Pressable onPress={() => void notNow()} disabled={busy} accessibilityRole="button" hitSlop={8} style={{ alignSelf: 'center', marginTop: 12, padding: 2 }}>
      <RNText style={tx('400', 13, t.colors.muted, { textAlign: 'center' })}>
        <RNText style={tx('700', 13, t.colors.accentDeep)}>Not now</RNText>
        {Platform.OS === 'web' ? '' : ' · we’ll remind you once tomorrow'}
      </RNText>
    </Pressable>
  );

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
            {[title, priceLine].filter(Boolean).join(' · ')}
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

  // Admin switch: while reviews are off there is no form (reviews already written show above).
  if (!features.reviews) {
    return (
      <Screen padded={false}>
        <TopBar title="Ratings & review" onBack={back} />
        <View style={{ paddingHorizontal: 20, paddingTop: 12 }}>
          <RNText style={tx('500', 15, t.colors.muted, { lineHeight: 22 })}>Reviews are switched off for now.</RNText>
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
              {notNowLink}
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
              {notNowLink}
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
              {[title, priceLine].filter(Boolean).join(' · ')}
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
