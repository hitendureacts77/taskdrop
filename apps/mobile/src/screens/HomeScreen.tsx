import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Icon } from '../components/Icon';
import { View, Text as RNText, Pressable } from 'react-native';
import { Screen, ScreenList, cardSurface } from '../components/ui';
import { useTheme } from '../providers/ThemeProvider';
import { useNav, useFocusTick } from '../providers/NavProvider';
import { useMode } from '../providers/ModeProvider';
import { useActions } from '../providers/AppStateProvider';
import { searchTasks, searchTasksWithPosters, searchFallbacks, attachPosters, kindFor, getProfile, homeFeed, type SearchFallbacks } from '../data/api';
import { SearchEmpty, SearchLoading, SearchUnderstood, TypoNote } from '../components/SmartSearch';
import { useSearchUnderstood } from '../lib/useSmartSearch';
import { HOME_FEED_RADIUS_KM, nearThenRemote } from '../lib/homePlace';
import { useAuth } from '../providers/AuthProvider';
import { useMyOffers } from '../lib/useMyOffers';
import { moveGuestSaves } from '../lib/guestSaves';
import { useItemHandlers } from '../lib/itemHandlers';
import { setSaved } from '../data/extras';
import { desktopUi } from '../theme';
import type { Enums } from '@taskdrop/db-types';
import { FadeIn, Pressy, tx } from '../components/primitives';
import { AppHeader } from '../components/AppHeader';
import { HomeSections } from '../components/HomeSections';
import { reportFabScroll } from '../lib/fabScroll';
import { FAB_HEIGHT } from '../components/CreateFab';
import { ListingCard } from '../components/ListingCard';
import { Rail } from '../components/Rail';
import { taskToFeedRow } from '../lib/openTask';
import type { TaskWithPoster } from '../data/api';
import { primeSignedMedia, signedMediaUrls } from '../lib/media';
import { recordPromoView, recordAdClick } from '../data/api';
import { pickPromotedItems, liftPromoted, auctionIds } from '../lib/promoted';
import { primePromotedLive, usePromotedLive } from '../lib/usePromotedLive';
import { Grid, LoadFailed, Shimmer } from '../components/kit';
import { useQuickOffer } from '../components/useQuickOffer';
import { reportError } from '../lib/errors';
import { useLayout } from '../lib/layout';
import { useDesktopHeaderPortal } from '../components/pageHeader';
import { HeaderSearch } from '../components/HomeDesktop';
import { NowBadge } from '../components/NowParts';
import { InstallCard } from '../components/InstallCard';
import { FILTER_LABELS, priceWords, liveToFeedRow, type FeedRow, type LiveTask } from './home/feedRows';
import { FilterChip } from './home/FilterChip';
import { ShimmerBar } from './home/ShimmerBar';
import { FeedCard } from './home/FeedCard';

export type { FeedRow } from './home/feedRows';

export function HomeScreen() {
  const t = useTheme();
  const { go, params } = useNav();
  const { mode } = useMode();
  const { setOpenTask } = useActions();
  const { userId } = useAuth();
  const focusTick = useFocusTick();
  const worker = mode === 'worker';
  const { desktop } = useLayout();

  // Tasks saved while looking around move into the account the first time Home opens with it, but only
  // when the guest signed in from the pop-up (AuthProvider hands them over; B31).
  useEffect(() => {
    if (userId) void moveGuestSaves(userId, setSaved);
  }, [userId, focusTick]);

  const [liveTasks, setLiveTasks] = useState<LiveTask[] | null>(null);
  const [loading, setLoading] = useState(true);
  // True when the last load failed (offline, server hiccup): an empty feed is then
  // "could not load", not "nothing listed".
  const [failed, setFailed] = useState(false);
  // Pillar filters are optional: none selected means "show everything", and
  // tapping the active chip clears it again.
  const [filter, setFilter] = useState<number | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  // Smart search: chips the person dropped, and "keep my spelling", for the words in the address bar only.
  const [smart, setSmart] = useState<{ q: string; drop: string[]; exact: boolean }>({ q: '', drop: [], exact: false });

  // Filters arriving from the search screen. Their presence also switches the
  // feed from "fall back to samples" to "show exactly what matched".
  const searchQ = typeof params.q === 'string' ? params.q : null;
  const searchPillar = typeof params.pillar === 'string' ? (params.pillar as Enums<'pillar'>) : null;
  const searchMin = typeof params.minMinor === 'number' ? params.minMinor : null;
  const searchMax = typeof params.maxMinor === 'number' ? params.maxMinor : null;
  // The radius the search screen chose. Carried through here, or the slider
  // would move, report a count, and then be ignored by the list it produced.
  const nearLat = typeof params.nearLat === 'number' ? params.nearLat : null;
  const nearLng = typeof params.nearLng === 'number' ? params.nearLng : null;
  const radiusKm = typeof params.radiusKm === 'number' ? params.radiusKm : null;
  const searching =
    searchQ !== null || searchPillar !== null || searchMin !== null || nearLat !== null;

  // The home place the feed was read around (the area on the profile): where the promoted places are looked for.
  const [homeAt, setHomeAt] = useState<{ lat: number; lng: number } | null>(null);
  // Set just before a first (not quiet) load: only that one also runs the auction for the top places.
  const wantPromo = useRef(false);

  const load = useCallback(async () => {
    // Plain Home, signed in: one request answers the home place, the rows with their posters, their picture links
    // and, on a first load, the promoted places (speed review J2, C8). Null from an older server: the reads below.
    if (!searching && userId) {
      const promo = wantPromo.current;
      wantPromo.current = false;
      const feed = await homeFeed({ kind: kindFor(worker ? 'worker' : 'poster'), around: !worker, promo });
      if (feed) {
        primeSignedMedia(feed.media, 'card');
        if (feed.promoted) {
          primePromotedLive(worker ? 'request' : 'service', feed.at, 'home', auctionIds(feed.rows.map((r) => r.id)), feed.promoted);
        }
        setHomeAt(feed.at);
        return feed.rows as unknown as LiveTask[];
      }
      // An older server: the home place for the promoted places comes from the profile, as before.
      const me = await getProfile(userId).catch(() => null);
      setHomeAt(me?.loc_lat != null && me?.loc_lng != null ? { lat: me.loc_lat, lng: me.loc_lng } : null);
    }
    // Hire's plain Home ("Services near you", B35): around the home place (the area at the top, saved on the
    // profile), nearest first, then remote listings. Two reads because a radius search leaves out posts with no
    // pin; the api keeps its inputs. With no area known (or a guest), the newest listings as before.
    if (!searching && !worker && userId) {
      const me = await getProfile(userId).catch(() => null);
      if (me?.loc_lat != null && me?.loc_lng != null) {
        const at = { lat: me.loc_lat, lng: me.loc_lng };
        const kind = kindFor('poster');
        const [near, wide] = await Promise.all([
          searchTasks({ near: { ...at, radiusKm: HOME_FEED_RADIUS_KM }, limit: 20, kind }),
          searchTasks({ limit: 60, kind }),
        ]);
        return (await attachPosters(nearThenRemote(near, wide, at))) as unknown as LiveTask[];
      }
    }
    const kindNow = kindFor(worker ? 'worker' : 'poster');
    const smartNow = searchQ && smart.q === searchQ ? smart : null;
    // Words searched: the meaning search, posters attached in the same request, rows in best-match order.
    if (searchQ && searchQ.trim()) {
      const hits = await searchTasksWithPosters({
        q: searchQ,
        pillar: searchPillar,
        minMinor: searchMin,
        maxMinor: searchMax,
        near:
          nearLat !== null && nearLng !== null && radiusKm !== null
            ? { lat: nearLat, lng: nearLng, radiusKm }
            : null,
        limit: 20,
        kind: kindNow,
        drop: smartNow && smartNow.drop.length > 0 ? smartNow.drop : undefined,
        exact: smartNow?.exact ? true : undefined,
      });
      return hits as unknown as LiveTask[];
    }
    const rows = await searchTasks({
      q: searchQ ?? undefined,
      pillar: searchPillar,
      minMinor: searchMin,
      maxMinor: searchMax,
      near:
        nearLat !== null && nearLng !== null && radiusKm !== null
          ? { lat: nearLat, lng: nearLng, radiusKm }
          : null,
      limit: 20,
      // Workers browse requests, posters browse services.
      kind: kindFor(worker ? 'worker' : 'poster'),
    });
    return (await attachPosters(rows)) as unknown as LiveTask[];
  }, [searchQ, smart, searchPillar, searchMin, searchMax, nearLat, nearLng, radiusKm, worker, focusTick, searching, userId]);

  // What the rows on screen answer. A re-read of the same question (a server ping, coming back to the tab)
  // keeps them there and swaps them quietly: no skeleton, and no card fading in again (speed review C19).
  const question = JSON.stringify([searchQ, smart, searchPillar, searchMin, searchMax, nearLat, nearLng, radiusKm, worker, searching, userId]);
  const onScreen = useRef<string | null>(null);
  useEffect(() => {
    let active = true;
    const quiet = onScreen.current === question;
    if (!quiet) {
      onScreen.current = null;
      setLoading(true);
    }
    wantPromo.current = !quiet;
    load()
      .then((rows) => {
        if (!active) return;
        onScreen.current = question;
        setLiveTasks(rows);
        setFailed(false);
      })
      .catch((e) => {
        if (!active) return;
        reportError(e, 'home.load');
        // A quiet re-read that fails leaves what is on screen.
        if (quiet) return;
        setLiveTasks([]);
        setFailed(true);
      })
      .finally(() => active && setLoading(false));
    return () => {
      active = false;
    };
  }, [load, searching]);

  const role = worker ? 'earn' : 'hire';
  const smartDrop = smart.q === searchQ ? smart.drop : [];
  const smartExact = smart.q === searchQ ? smart.exact : false;
  const smartNear = nearLat !== null && nearLng !== null && radiusKm !== null ? { lat: nearLat, lng: nearLng, radiusKm } : null;
  const understood = useSearchUnderstood({ q: searchQ ?? '', role, near: smartNear, drop: smartDrop, exact: smartExact });
  // Nothing found for words: ask what to try instead.
  const [fallbacks, setFallbacks] = useState<SearchFallbacks | null>(null);
  const nothingFound = Boolean(searchQ && searchQ.trim()) && !loading && !failed && liveTasks !== null && liveTasks.length === 0;
  useEffect(() => {
    setFallbacks(null);
    if (!nothingFound || !searchQ) return;
    let alive = true;
    searchFallbacks({ q: searchQ, kind: kindFor(worker ? 'worker' : 'poster'), near: smartNear, drop: smartDrop })
      .then((r) => alive && setFallbacks(r))
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [nothingFound, searchQ, smart, nearLat, nearLng, radiusKm]); // eslint-disable-line react-hooks/exhaustive-deps

  const refresh = useCallback(async () => {
    setRefreshing(true);
    try {
      setLiveTasks(await load());
      setFailed(false);
    } catch {
      /* keep whatever is on screen */
    } finally {
      setRefreshing(false);
    }
  }, [load, searching]);

  // Switching mode drops the old mode's rows at once, so they are never drawn
  // with the new mode's card. The fetch above owns `loading` and ends it only
  // when the new load settles (a timer here once ended it early).
  useEffect(() => {
    setLiveTasks(null);
    setFailed(false);
  }, [worker]);

  // Promoted posts (task 1.19 row C): the server says which are live near the viewer; the app puts at most 2 on
  // top (the server's auction, only for posts that match the chip). The rest keep their normal place
  // and carry the PROMOTED pill. Workers see promoted requests, posters see promoted services.
  // The plain Home's feed brings the home place with it; a search (or an older server) reads it from the profile.
  useEffect(() => {
    if (!userId || !searching || homeAt) return;
    let alive = true;
    void getProfile(userId)
      .then((me) => {
        if (alive && me?.loc_lat != null && me?.loc_lng != null) setHomeAt({ lat: me.loc_lat, lng: me.loc_lng });
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [userId, searching]); // eslint-disable-line react-hooks/exhaustive-deps
  const promoNear =
    nearLat !== null && nearLng !== null ? { lat: nearLat, lng: nearLng, radiusKm: radiusKm ?? undefined } : homeAt;
  // Chip index -> card tag. No selection shows every pillar.
  const FILTER_TAGS: FeedRow['tag'][] = ['SERVICES', 'PRODUCTS', 'LOCAL HELP'];
  const baseRows = useMemo(() => (liveTasks ?? []).map((task) => liveToFeedRow(task, worker)), [liveTasks, worker]);
  // Only the posts the chip leaves in the feed can win a top place (and be charged).
  const promoIds = useMemo(
    () => auctionIds(baseRows.filter((r) => filter === null || r.tag === FILTER_TAGS[filter]).map((r) => r.id)),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [baseRows, filter],
  );
  const promoLive = usePromotedLive(worker ? 'request' : 'service', promoNear, {
    surface: 'home',
    taskIds: promoIds,
    enabled: liveTasks !== null,
  });
  const promo = useMemo(
    () => pickPromotedItems({ items: baseRows, live: promoLive, keyOf: (r) => r.id }),
    [baseRows, promoLive],
  );
  const allRows: FeedRow[] = useMemo(
    () =>
      liftPromoted(baseRows, promo.top).map((r) => ({
        ...r,
        sponsored: promo.badged.has(r.id),
        adRank: promo.top.indexOf(r) + 1,
      })),
    [baseRows, promo],
  );
  const feed: FeedRow[] =
    filter === null ? allRows : allRows.filter((row) => row.tag === FILTER_TAGS[filter]);
  // Urgent means flagged urgent, by whoever posted it. This used to render one
  // hard-coded card -- a person, a rating and a price that existed nowhere --
  // on the front page of the marketplace, for every user, always.
  // The section is drawn as red cards, so it lists emergency rows only (an ordinary urgent task is not red).
  const urgentRows = feed.filter((row) => row.meta === 'Emergency').slice(0, 3);

  // Delivery. A promoted card that reaches the screen is a view (free; the server de-duplicates within 10
  // minutes). Sent once per task and top/not-top per mount: re-sorting or filtering is not a new view.
  const billed = useRef<Set<string>>(new Set());
  useEffect(() => {
    for (const row of feed) {
      // The auction counts the top places itself; only showings below the top are recorded here.
      if (!row.sponsored || row.adRank > 0) continue;
      const k = row.id;
      if (billed.current.has(k)) continue;
      billed.current.add(k);
      void recordPromoView(row.id, searching ? 'search' : 'home', false).catch(() => {});
    }
  }, [feed, searching]);

  /**
   * One signing call for the whole page.
   *
   * The bucket is private, so every thumbnail needs a signed URL, and asking
   * for them one card at a time is a request per row — the difference between
   * a feed that loads and a feed that trickles in. Keyed by path so a card
   * looks its own up.
   */
  const mediaPaths = useMemo(
    () => allRows.map((row) => row.mediaPath).filter((x): x is string => Boolean(x)),
    [allRows],
  );
  const [mediaUrls, setMediaUrls] = useState<Record<string, string>>({});
  const signedKey = mediaPaths.join('|');
  useEffect(() => {
    if (!signedKey) return;
    let alive = true;
    void signedMediaUrls(signedKey.split('|')).then((map) => {
      if (alive) setMediaUrls(map);
    });
    return () => {
      alive = false;
    };
  }, [signedKey]);

  const openRow = (row: FeedRow) => {
    // A tap on a paid card is the action the auction is estimating. Logged
    // before navigating, and never allowed to block it.
    if (row.sponsored) void recordAdClick(row.id).catch(() => {});
    setOpenTask({
      title: row.title,
      price: priceWords(row.amountMinor),
      who: row.who,
    });
    go('taskDetail', { row });
  };

  // Tasks this worker already sent an offer on: their card says Edit your offer.
  const offers = useMyOffers(userId, feed.map((row) => row.id), worker);
  // A one-tap Accept asks before the offer goes out, and the feed stays where it is (review B3).
  const quick = useQuickOffer({
    onDuplicate: (id) => {
      const row = feed.find((r) => r.id === id);
      if (row) openRow(row);
    },
  });

  const onAccept = (row: FeedRow) => {
    if (!worker) return openRow(row);
    // A Hunt takes finds, not offers; the task page has the finder panel.
    if (row.hunt) return openRow(row);

    quick.accept({ id: row.id, title: row.title, priceMinor: row.amountMinor, auto: row.auto === true, inPerson: row.inPerson === true });
  };

  // Steady handlers per card, so FeedCard's memo can skip the cards nothing changed on.
  const cardActions = useItemHandlers((row: FeedRow) => row.id, {
    open: openRow,
    accept: (row: FeedRow) => void onAccept(row),
  });

  // Desktop: the search results keep the header's search bar, holding the words searched (the sections draw
  // their own header on the plain Home).
  const searchHeader = useDesktopHeaderPortal({
    center:
      desktop && searching ? (
        <HeaderSearch
          placeholder={worker ? 'Search tasks: data entry, logo, tutoring…' : 'Search workers and services'}
          label={worker ? 'Search tasks' : 'Search workers and services'}
          initial={searchQ ?? ''}
          onSubmit={(q) => (q ? go('home', { q }) : go('search'))}
        />
      ) : undefined,
  });

  // The flat feed (search results) is a virtualised list: only the cards near
  // the viewport are drawn. Everything else keeps the plain scrolling page.
  if (searching) {
    const header = (
      <FadeIn duration={260}>
        <AppHeader />
        {searchHeader}
        <>
        <View
          style={{
            flexDirection: 'row',
            gap: 8,
            paddingTop: 14,
            paddingHorizontal: 20,
            alignItems: 'center',
          }}
        >
          {FILTER_LABELS.map((label, i) => (
            <FilterChip
              key={label}
              label={label}
              active={filter === i}
              onPress={() => setFilter((cur) => (cur === i ? null : i))}
              t={t}
            />
          ))}
          {/* Only here when there is something to clear. A permanent one would
              be a control that does nothing most of the time. Tapping the
              active chip still clears it too; this is the obvious way out for
              anyone who does not know that. */}
          {(filter !== null || searching) && (
            <Pressable
              onPress={() => {
                setFilter(null);
                if (searching) go('home');
              }}
              accessibilityRole="button"
              accessibilityLabel="Clear the filters"
              hitSlop={8}
              style={({ pressed }) => ({
                width: 32,
                height: 32,
                borderRadius: 999,
                alignItems: 'center',
                justifyContent: 'center',
                borderWidth: 1,
                borderColor: t.colors.line,
                backgroundColor: t.colors.surface,
                transform: [{ scale: pressed ? 0.92 : 1 }],
              })}
            >
              <RNText style={tx('600', 15, t.colors.muted, { lineHeight: 17 })}>×</RNText>
            </Pressable>
          )}
        </View>

        <RNText style={tx('800', 17, t.colors.ink, { letterSpacing: -0.34, paddingTop: 26, paddingHorizontal: 20 })}>
          {searching ? 'Search results' : worker ? 'Work near you' : 'Workers offering services near you'}
        </RNText>
        {searchQ ? (
          <View
            style={{
              flexDirection: 'row',
              alignItems: 'center',
              gap: 8,
              marginTop: 10,
              marginHorizontal: 20,
              alignSelf: 'flex-start',
              backgroundColor: t.colors.accentSoft,
              borderWidth: 1,
              borderColor: t.colors.accentBorder,
              borderRadius: 999,
              paddingVertical: 7,
              paddingHorizontal: 13,
            }}
          >
            <RNText style={tx('600', 12, t.colors.accentDeep)}>“{searchQ}”</RNText>
            <Pressable accessibilityRole="button" accessibilityLabel="Clear search" onPress={() => go('home')} hitSlop={8}>
              <RNText style={tx('700', 13, t.colors.accentDeep)}>✕</RNText>
            </Pressable>
          </View>
        ) : null}

        {searchQ && searchQ.trim() ? (
          <View style={{ paddingHorizontal: 20 }}>
            <TypoNote
              role={role}
              typed={searchQ}
              corrected={understood.corrected}
              onExact={() => setSmart({ q: searchQ, drop: smartDrop, exact: true })}
            />
            <SearchUnderstood
              role={role}
              chips={understood.chips}
              onDrop={(id) => setSmart({ q: searchQ, drop: [...smartDrop, id], exact: smartExact })}
            />
          </View>
        ) : null}

          {loading && searchQ && searchQ.trim() ? (
            <View style={{ paddingHorizontal: 20 }}>
              <SearchLoading role={role} cardHeight={96} />
            </View>
          ) : loading ? (
            <View style={{ paddingHorizontal: 20 }}>
              {[0, 1, 2].map((i) => (
                <View
                  key={i}
                  style={{
                    ...cardSurface(t, 18),
                    padding: 15,
                    marginTop: 12,
                  }}
                >
                  <ShimmerBar width="52%" height={13} t={t} />
                  <ShimmerBar width="84%" height={17} marginTop={13} t={t} />
                  <ShimmerBar width="38%" height={13} marginTop={13} t={t} />
                </View>
              ))}
            </View>
          ) : null}
        </>
      </FadeIn>
    );
    return (
      <>
      <ScreenList
        data={loading ? [] : feed}
        onScrollY={reportFabScroll}
        bottomSpace={FAB_HEIGHT + 56}
        keyExtractor={(row) => row.id}
        renderItem={({ item, index }) => {
          const act = cardActions(item);
          return (
            <FeedCard
              row={item}
              index={index}
              worker={worker}
              onOpen={act.open}
              onCounter={act.open}
              onAccept={act.accept}
              quoted={offers.has(item.id)}
              mediaUrl={item.mediaPath ? (mediaUrls[item.mediaPath] ?? null) : undefined}
              t={t}
            />
          );
        }}
        header={header}
        empty={
          loading ? null : failed ? (
            <LoadFailed onRetry={() => void refresh()} />
          ) : nothingFound && filter === null && searchQ ? (
            <View style={{ paddingHorizontal: 20, paddingBottom: 16 }}>
              <SearchEmpty
                role={role}
                query={searchQ}
                chipLabel={understood.chips[0]?.label}
                km={smartNear ? smartNear.radiusKm : null}
                fallbacks={fallbacks}
                onWider={(km) =>
                  go('home', {
                    q: searchQ,
                    pillar: searchPillar ?? undefined,
                    minMinor: searchMin ?? undefined,
                    maxMinor: searchMax ?? undefined,
                    nearLat: nearLat ?? undefined,
                    nearLng: nearLng ?? undefined,
                    radiusKm: km,
                  })
                }
                onRemote={worker && smartNear ? () => go('home', { q: searchQ }) : undefined}
                onRelated={(rq) => go('home', { q: rq })}
              />
            </View>
          ) : (
            <View style={{ paddingHorizontal: 20, paddingBottom: 16 }}>
                <View
                  style={{
                    ...cardSurface(t, 18),
                    padding: 22,
                    marginTop: 12,
                    alignItems: 'center',
                  }}
                >
                  <RNText style={tx('700', 15, t.colors.ink, { textAlign: 'center' })}>
                    {!worker && !searching && filter === null ? 'No services listed yet' : 'Nothing matches yet'}
                  </RNText>
                  <RNText
                    style={tx('400', 13, t.colors.muted, {
                      textAlign: 'center',
                      marginTop: 7,
                      lineHeight: 19,
                    })}
                  >
                    {filter !== null
                      ? `No ${FILTER_LABELS[filter]?.toLowerCase()} tasks open right now. The category filters are optional — clear them to see everything.`
                      : searching
                        ? 'Try a broader search, or clear the filters.'
                        : worker
                          ? 'Pull down to refresh, or check back soon.'
                          : 'Workers’ services show up here. Meanwhile, post a task and workers will send offers.'}
                  </RNText>
                  <Pressy
                    onPress={() =>
                      filter !== null ? setFilter(null) : searching ? go('home') : go(worker ? 'explore' : 'aiPost')
                    }
                    style={{
                      marginTop: 15,
                      backgroundColor: t.colors.btn,
                      borderRadius: 999,
                      paddingVertical: 11,
                      paddingHorizontal: 20,
                    }}
                  >
                    <RNText style={tx('700', 13, t.colors.onAccent)}>
                      {filter !== null
                        ? `Show all`
                        : searching
                          ? 'Clear filters'
                          : worker
                            ? 'Find work'
                            : 'Post a task'}
                    </RNText>
                  </Pressy>
                </View>
            </View>
          )
        }
        footer={
          loading || !worker || urgentRows.length === 0 ? null : (
            /* Worker-only. These rows are urgent *requests*, which is work a
               worker can pick up — but on the poster's side they were being
               relabelled "Free right now", as though other people's urgent
               jobs were available workers. A poster has no use for a list of
               someone else's requests. */
              <View style={{ paddingHorizontal: 20, paddingTop: 8, paddingBottom: 16 }}>
                <RNText style={tx('800', 19, t.colors.ink, { letterSpacing: -0.38, marginTop: 10 })}>
                  Emergency tasks
                </RNText>
                <Grid>
                {urgentRows.map((row) => (
                  <FadeIn key={row.id} duration={400} translateY={10} style={{ marginTop: 12 }}>
                    <Pressy
                      onPress={() => openRow(row)}
                      scaleTo={0.985}
                      label={`${row.title}, ${priceWords(row.amountMinor)}`}
                      style={{
                        ...cardSurface(t, 18),
                        // An emergency task: the red card, white text.
                        backgroundColor: t.colors.nowFill,
                        borderColor: t.colors.nowFill,
                        padding: 15,
                      }}
                    >
                      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                        <View
                          style={{
                            width: 32,
                            height: 32,
                            borderRadius: 999,
                            backgroundColor: t.colors.onNow,
                            alignItems: 'center',
                            justifyContent: 'center',
                            flexShrink: 0,
                          }}
                        >
                          <Icon name="user" size={14} color={t.colors.nowDeep} />
                        </View>
                        <RNText style={tx('700', 13, t.colors.onNow, { flexShrink: 1 })} numberOfLines={1}>{row.who}</RNText>
                        <RNText style={tx('400', 12, t.colors.onNowSoft)}>
                          {row.rating === 'new' ? 'new here' : '★ ' + row.rating}
                        </RNText>
                        <View style={{ marginLeft: 'auto' }}>
                          <NowBadge />
                        </View>
                      </View>
                      <View
                        style={{ flexDirection: 'row', alignItems: 'baseline', gap: 12, marginTop: 11 }}
                      >
                        <RNText style={tx('700', 16, t.colors.onNow, { flex: 1 })} numberOfLines={2}>
                          {row.title}
                        </RNText>
                        <RNText style={tx('800', 16, t.colors.onNow)}>
                          {priceWords(row.amountMinor)}
                        </RNText>
                      </View>
                    </Pressy>
                  </FadeIn>
                ))}
                </Grid>
              </View>
          )
        }
        onRefresh={() => { void refresh(); }}
        refreshing={refreshing}
      />
      {quick.dialogs}
      </>
    );
  }

  return (
    <Screen scroll padded={false} onRefresh={() => { void refresh(); }} refreshing={refreshing} onScrollY={reportFabScroll} bottomSpace={FAB_HEIGHT + 56}>
      <FadeIn duration={260}>
        <AppHeader />
        {/* D15: Install TaskDrop on the web Home, when the browser offers it (a desktop has it in the side menu). */}
        {desktop ? null : <InstallCard style={{ marginHorizontal: 20, marginTop: 12 }} />}
        {/* A worker's home is one Jobs for you list with chips (For you, near
            you, remote, today) in HomeSections. The Rail below is the poster's. Search
            results are the virtualised list above. */}
        <HomeSections
          footer={
            worker ? null : (
          // What workers offer, as gig cards in a row that pages sideways (a grid of four on a desktop, at the
          // bottom of the main column beside the rail, WebHire). "Help improve TaskDrop" follows it and holds the room
          // at the end of the page (owner, 28 Nov).
          // Desktop (task 1.27): the section sits in the page's 32 px rhythm, four cards a row, the same heading size as
          // the sections above it.
          <View style={desktop ? undefined : { paddingHorizontal: 20, paddingTop: 30 }}>
            <View style={{ flexDirection: 'row', alignItems: 'baseline', gap: 8 }}>
              <RNText accessibilityRole="header" style={tx('800', desktop ? desktopUi.type.section.fontSize : 18, t.colors.ink, { letterSpacing: desktop ? -0.4 : -0.35, flex: 1 })}>
                Workers offering services near you
              </RNText>
              <RNText style={tx('600', desktop ? desktopUi.type.label.fontSize : 12, t.colors.accentDeep)}>{loading ? '' : `${feed.length} offered`}</RNText>
            </View>
            {loading ? (
              <View style={{ flexDirection: 'row', gap: 12, marginTop: 12 }}>
                {[0, 1].map((i) => (
                  <Shimmer key={i} height={230} style={{ width: 240, borderRadius: 20 }} />
                ))}
              </View>
            ) : failed && feed.length === 0 ? (
              <LoadFailed onRetry={() => void refresh()} />
            ) : feed.length === 0 ? (
              <RNText style={tx('400', 13, t.colors.muted, { marginTop: 12 })}>No services listed nearby yet.</RNText>
            ) : (
              <View style={{ marginTop: desktop ? 16 : 12 }}>
                <Rail step={250} min={desktop ? 240 : 260} rows={1}>
                  {(liveTasks ?? [])
                    .filter((task) => feed.some((row) => row.id === task.id))
                    .map((task) => (
                      <ListingCard
                        key={task.id}
                        task={task as unknown as TaskWithPoster}
                        width={desktop ? undefined : 240}
                        onPress={() => go('taskDetail', { row: taskToFeedRow(task as unknown as TaskWithPoster) })}
                      />
                    ))}
                </Rail>
              </View>
            )}
          </View>
            )
          }
        />
        {/* Room under the last section so the drop button never covers it. */}
        {worker ? <View style={{ height: desktop ? 48 : 132 }} /> : null}
      </FadeIn>
    </Screen>
  );
}
