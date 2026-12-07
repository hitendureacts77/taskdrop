import { Fragment, useEffect, useState } from 'react';
import { View, Text as RNText, Pressable } from 'react-native';
import { Image } from 'expo-image';
import { useDocumentTitle } from '../lib/useDocumentTitle';
import { Screen, cardSurface } from '../components/ui';
import { HeroBackground, heroStops } from '../components/Hero';
import { Icon } from '../components/Icon';
import { Badge, EmptyState, Shimmer, StateBlock, TopBar, timeAgo } from '../components/kit';
import { reportError } from '../lib/errors';
import { tx } from '../components/primitives';
import { PersonTheme, useTheme } from '../providers/ThemeProvider';
import { useNav } from '../providers/NavProvider';
import { useAuth } from '../providers/AuthProvider';
import { ReviewsCard } from '../components/ReviewsCard';
import { getProfile, listReviewsAbout, type Profile, type Review } from '../data/api';
import { publicProfileStats, type PublicStats } from '../data/extras';
import { leftTasksLine } from '../lib/leftTasks';
import { imageSource, signedMediaUrl } from '../lib/media';
import { levelFor } from '../lib/levels';
import { presenceOf } from '../lib/presence';
import { roughPlace } from '../lib/place';
import { AvatarPresence } from '../components/PresenceDot';
import { useMode } from '../providers/ModeProvider';
import { ReportSheet } from '../components/ReportSheet';
import { ProofPhotosSection } from '../components/ProofPhotosSection';
import { useLayout } from '../lib/layout';
import { TwoPane } from '../components/TwoPane';

/**
 * Someone's profile as anyone else sees it. Opened on yourself, it is the
 * "preview as others see" view, with a way back to editing.
 */
/** Which face of the account is shown: asked for, else the other side from yours. */
function profileRole(params: Record<string, unknown>, self: boolean, mode: string): 'worker' | 'poster' {
  if (params.role === 'worker' || params.role === 'poster') return params.role;
  if (self) return mode === 'worker' ? 'worker' : 'poster';
  return mode === 'worker' ? 'poster' : 'worker';
}

/** Posters wear green and workers wear blue here, whichever mode you are in. */
export function PublicProfileScreen() {
  const { params } = useNav();
  const { userId } = useAuth();
  const { mode } = useMode();
  const id = typeof params.userId === 'string' ? params.userId : userId;
  return (
    <PersonTheme role={profileRole(params, id === userId, mode)}>
      <PublicProfileBody />
    </PersonTheme>
  );
}

function PublicProfileBody() {
  const t = useTheme();
  const { back, params, go } = useNav();
  const { userId } = useAuth();
  const id = typeof params.userId === 'string' ? params.userId : userId;
  const self = id === userId;
  // Which face of the account to show. Asked for explicitly by the caller;
  // otherwise the other side from yours (a poster looks at workers, a worker
  // at posters), and your own preview shows the side you're on.
  const { mode } = useMode();
  const role = profileRole(params, self, mode);
  const asWorker = role === 'worker';
  const [p, setP] = useState<Profile | null | undefined>(undefined);
  const [stats, setStats] = useState<PublicStats | null>(null);
  const [reviews, setReviews] = useState<Review[]>([]);
  const [avatar, setAvatar] = useState<string | null>(null);
  // The profile could not be read (offline, server hiccup): not the same as a profile that does not exist.
  const [loadError, setLoadError] = useState<unknown>(null);
  const [tryAgain, setTryAgain] = useState(0);
  const [reporting, setReporting] = useState(false);
  const [reportingReview, setReportingReview] = useState<Review | null>(null);
  const { twoPane, contentWidth, desktop: desk } = useLayout();
  const mx = twoPane ? 0 : 20;
  useDocumentTitle(p?.display_name);
  // Desktop web (docs/design/desktop-web/PLAN.md, package 10): what they do and their reviews sit on cards. Under 1024
  // and in the apps desk is false and the page is as it was.
  const deskCard = desk ? ({ ...cardSurface(t, 16), padding: 20 } as const) : null;

  useEffect(() => {
    if (!id) return setP(null);
    let alive = true;
    setLoadError(null);
    setP(undefined);
    void (async () => {
      let failure: unknown = null;
      const [profile, s, r] = await Promise.all([
        getProfile(id).catch((e) => {
          failure = e ?? new Error('failed');
          return null;
        }),
        publicProfileStats(id).catch(() => null),
        listReviewsAbout(id, role).catch(() => [] as Review[]),
      ]);
      if (!alive) return;
      if (failure !== null) {
        reportError(failure, 'publicProfile.load');
        setLoadError(failure);
        setP(null);
        return;
      }
      setP(profile);
      setStats(s);
      setReviews(r);
      if (profile?.avatar_url) {
        const url = await signedMediaUrl(profile.avatar_url, 'card');
        if (alive) setAvatar(url);
      }
    })();
    return () => {
      alive = false;
    };
  }, [id, role, tryAgain]);

  if (p === undefined) {
    return (
      <Screen padded={false}>
        <TopBar title="Profile" onBack={back} />
        <View style={{ paddingHorizontal: 20 }}>
          <Shimmer height={180} />
        </View>
      </Screen>
    );
  }
  if (p === null && loadError !== null) {
    const who = typeof params.name === 'string' && params.name.trim() ? `${params.name.trim().split(/s+/)[0]}’s profile` : 'this profile';
    return (
      <Screen padded={false}>
        <TopBar title="Profile" onBack={back} />
        <StateBlock
          kind="error"
          title={`Couldn’t load ${who}`}
          error={loadError}
          actionLabel="Try again"
          onAction={() => setTryAgain((n) => n + 1)}
          linkLabel="Go back"
          onLink={back}
          style={{ paddingTop: 80 }}
        />
      </Screen>
    );
  }
  if (p === null) {
    return (
      <Screen padded={false}>
        <TopBar title="Profile" onBack={back} />
        <EmptyState icon="user" title="This profile is not available" />
      </Screen>
    );
  }

  const level = levelFor(stats?.jobsDone ?? 0, Number(p.worker_rating_avg ?? 0));
  const leftLine = asWorker ? leftTasksLine(stats?.leftAfterStart) : null;
  const joined = new Date(p.created_at).toLocaleDateString('en-IN', { month: 'long', year: 'numeric' });
  const presence = presenceOf(p.last_seen_at);
  const bioText = asWorker ? p.worker_bio : p.bio;
  const rating = asWorker
    ? { avg: Number(p.worker_rating_avg), count: p.worker_rating_count }
    : { avg: Number(p.poster_rating_avg), count: p.poster_rating_count };

  const skillsShown = asWorker && (p.skills ?? []).length > 0;
  const languagesShown = (p.languages ?? []).length > 0;
  // "Works in" and "Speaks". On a desktop they share one card, so the first has no top margin and the second 20.
  const aboutBlocks = (
    <>
      {skillsShown ? (
        <>
          <RNText style={tx('800', 15, t.colors.ink, { marginTop: desk ? 0 : 20 })}>Works in</RNText>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 7, marginTop: 10 }}>
            {p.skills.map((s) => (
              <View key={s} style={{ backgroundColor: t.colors.accentSoft, borderRadius: 999, paddingHorizontal: 11, paddingVertical: 5 }}>
                <RNText style={tx('600', 12, t.colors.accentDeep)}>{s}</RNText>
              </View>
            ))}
          </View>
        </>
      ) : null}
      {languagesShown ? (
        <>
          <RNText style={tx('800', 15, t.colors.ink, { marginTop: desk && !skillsShown ? 0 : 20 })}>Speaks</RNText>
          <RNText style={tx('400', 13, t.colors.text, { marginTop: 6 })}>{p.languages.join(' · ')}</RNText>
        </>
      ) : null}
    </>
  );

  return (
    <Screen padded={false}>
      <TopBar
        title={self ? 'Preview' : p.display_name}
        onBack={back}
        right={
          self ? (
            <Pressable onPress={() => go('profileEdit')} hitSlop={8} accessibilityRole="button">
              <RNText style={tx('700', 13, t.colors.accentDeep)}>Edit profile</RNText>
            </Pressable>
          ) : (
            <Pressable onPress={() => setReporting(true)} hitSlop={8} accessibilityRole="button" accessibilityLabel="Report this person">
              <RNText style={tx('700', 13, t.colors.muted)}>Report</RNText>
            </Pressable>
          )
        }
      />
      {!self ? (
        <ReportSheet
          visible={reporting}
          onClose={() => setReporting(false)}
          targetType="user"
          targetId={p.id}
          personId={p.id}
          personName={p.display_name}
        />
      ) : null}
      {!self ? (
        <ReportSheet
          visible={reportingReview !== null}
          onClose={() => setReportingReview(null)}
          targetType="review"
          targetId={reportingReview?.id ?? null}
          personId={reportingReview?.author_id ?? null}
          personName={reportingReview?.author?.display_name}
        />
      ) : null}
      {/* Wide desktop: who they are on the left, what they do and their reviews on the right. */}
      <TwoPane
        inset={20}
        width={Math.round(Math.min(480, Math.max(380, contentWidth('feed') * 0.34)))}
        singleContent={{ paddingBottom: 28, ...(desk ? { paddingTop: 12 } : null) }}
        left={
      <>
        {self ? (
          <View style={{ marginHorizontal: mx, flexDirection: 'row', gap: 8, backgroundColor: t.colors.accentSoft, borderRadius: 10, padding: 11, marginBottom: 12 }}>
            <Icon name="eye" size={16} color={t.colors.accentDeep} />
            <RNText style={tx('500', 12, t.colors.accentDeep, { flex: 1 })}>This is how your profile appears to others.</RNText>
          </View>
        ) : null}

        <View
          style={{
            marginHorizontal: mx,
            borderRadius: 24,
            padding: 20,
            overflow: 'hidden',
          }}
        >
          {/* Worker profiles in the Earn blue, poster profiles in the Hire jade. */}
          <HeroBackground radius={24} tone={asWorker ? 'earn' : 'hire'} />
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 14 }}>
            <View>
              <View style={{ width: 70, height: 70, borderRadius: 999, overflow: 'hidden', backgroundColor: 'rgba(255,255,255,0.15)', alignItems: 'center', justifyContent: 'center', borderWidth: 2, borderColor: 'rgba(255,255,255,0.25)' }}>
                {avatar ? (
                  <Image source={imageSource(avatar)} style={{ width: 70, height: 70 }} contentFit="cover" />
                ) : (
                  <RNText style={tx('800', 26, '#FFFFFF')}>{p.display_name.charAt(0).toUpperCase()}</RNText>
                )}
              </View>
              {/* Status on the picture itself, like a chat app. */}
              <AvatarPresence lastSeen={self ? new Date().toISOString() : p.last_seen_at} ring={heroStops(t, asWorker ? 'earn' : 'hire')[1]} />
            </View>
            <View style={{ flex: 1 }}>
              <RNText style={tx('800', 19, '#FFFFFF')} numberOfLines={1}>{p.display_name}</RNText>
              {p.username ? <RNText style={tx('500', 13, 'rgba(255,255,255,0.75)', { marginTop: 2 })}>@{p.username}</RNText> : null}
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: 8 }}>
                {/* Decided by the server (migration 296): bank or UPI checked by the payment company. Everyone sees it. */}
                {stats?.verified ? <Badge label="Verified" /> : null}
                {asWorker ? <Badge label={`Lvl ${level.index} · ${level.name}`} tone="gold" /> : null}
              </View>
            </View>
          </View>
          <RNText style={tx('700', 11, 'rgba(255,255,255,0.7)', { marginTop: 12, letterSpacing: 1 })}>
            {asWorker ? 'WORKER PROFILE' : 'CUSTOMER PROFILE'}
          </RNText>
          {bioText ? <RNText style={tx('400', 13, 'rgba(255,255,255,0.88)', { marginTop: 6, lineHeight: 19 })}>{bioText}</RNText> : null}
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 12, marginTop: 14 }}>
            {/* Like a chat app: a green dot while they have TaskDrop open. */}
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
              <View
                style={{
                  width: 8,
                  height: 8,
                  borderRadius: 999,
                  backgroundColor: self || presence.online ? '#4ADE9A' : 'transparent',
                  borderWidth: self || presence.online ? 0 : 1.5,
                  borderColor: 'rgba(255,255,255,0.7)',
                }}
              />
              <RNText style={tx('600', 12, 'rgba(255,255,255,0.88)')}>{self ? 'Active now' : presence.label}</RNText>
            </View>
            <Meta icon="list" text={`Joined ${joined}`} />
            {roughPlace(p.loc_label) ? <Meta icon="pin" text={roughPlace(p.loc_label)!} /> : null}
          </View>
        </View>

        <View style={{ marginHorizontal: mx, marginTop: 12, ...cardSurface(t, 18), paddingVertical: 14 }}>
          <View style={{ flexDirection: 'row' }}>
          {(asWorker
            ? [
                ['Tasks done', String(stats?.jobsDone ?? '–')],
                ['Rating', rating.count > 0 ? `★ ${rating.avg.toFixed(1)}` : 'New'],
                ['Reviews', String(rating.count)],
              ]
            : [
                ['Tasks posted', String(stats?.tasksPosted ?? '–')],
                ['Rating', rating.count > 0 ? `★ ${rating.avg.toFixed(1)}` : 'New'],
                ['Completed', String(stats?.tasksCompletedAsPoster ?? '–')],
              ]
          ).map(([k, v]) => (
            <View key={k} style={{ flex: 1, alignItems: 'center' }}>
              <RNText style={tx('800', 18, t.colors.ink)}>{v}</RNText>
              <RNText style={tx('500', 11, t.colors.muted, { marginTop: 3 })}>{k}</RNText>
            </View>
          ))}
          </View>
          {leftLine ? (
            <RNText style={tx('500', 12, t.colors.muted, { marginTop: 10, paddingHorizontal: 14, textAlign: 'center' })}>{leftLine}</RNText>
          ) : null}
        </View>
      </>
        }
        right={
        <View style={{ paddingHorizontal: mx, ...(desk ? { maxWidth: 720 } : null) }}>
          {desk && (skillsShown || languagesShown) ? <View style={deskCard}>{aboutBlocks}</View> : desk ? null : aboutBlocks}

          {asWorker && id ? <ProofPhotosSection workerId={id} /> : null}

          <ReviewsCard
            title="Reviews"
            style={{ marginTop: desk ? (asWorker || skillsShown || languagesShown ? 16 : 0) : 20 }}
            rows={reviews.map((r) => (
              <Fragment key={r.id}>
                <View style={{ flexDirection: 'row', gap: 8 }}>
                  <RNText style={tx('700', 13, t.colors.ink)}>{r.author?.display_name ?? 'Someone'}</RNText>
                  <RNText style={tx('500', 12, t.colors.accentDeep)}>★ {r.rating.toFixed(1)}</RNText>
                  <RNText style={tx('400', 11, t.colors.muted, { marginLeft: 'auto' })}>{timeAgo(r.created_at)}</RNText>
                </View>
                {r.comment ? <RNText style={tx('400', 13, t.colors.muted, { marginTop: 5, lineHeight: 19 })}>{r.comment}</RNText> : null}
                {!self && r.author_id !== userId ? (
                  <Pressable
                    onPress={() => setReportingReview(r)}
                    hitSlop={8}
                    accessibilityRole="button"
                    accessibilityLabel="Report this review"
                    style={{ alignSelf: 'flex-start', marginTop: 6 }}
                  >
                    <RNText style={tx('600', 12, t.colors.muted)}>Report</RNText>
                  </Pressable>
                ) : null}
              </Fragment>
            ))}
          >
            {reviews.length === 0 ? (
              <RNText style={tx('400', 13, t.colors.muted, { paddingHorizontal: 16, paddingBottom: 14 })}>No reviews yet.</RNText>
            ) : null}
          </ReviewsCard>
        </View>
        }
      />
    </Screen>
  );
}

function Meta({ icon, text }: { icon: 'clock' | 'list' | 'pin'; text: string }) {
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5 }}>
      <Icon name={icon} size={13} color="rgba(255,255,255,0.75)" />
      <RNText style={tx('500', 12, 'rgba(255,255,255,0.8)')}>{text}</RNText>
    </View>
  );
}
