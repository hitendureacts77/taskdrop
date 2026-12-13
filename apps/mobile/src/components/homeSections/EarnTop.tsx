import { useCallback, useEffect, useState } from 'react';
import { View, Text as RNText, Pressable } from 'react-native';
import { useTheme } from '../../providers/ThemeProvider';
import { onHero, desktopUi } from '../../theme';
import { useNav } from '../../providers/NavProvider';
import { useActions } from '../../providers/AppStateProvider';
import { useAuth } from '../../providers/AuthProvider';
import { attachPosters, getProfile, listOpenTasks, listWithPosters, myStats, updateProfile, type MyStats, type Task, type TaskWithPoster } from '../../data/api';
import { listSavedTaskIds, recommendedTasks, remoteTasks, urgentTasks, setSaved } from '../../data/extras';
import { listGuestSaves, setGuestSaved } from '../../lib/guestSaves';
import { levelFor } from '../../lib/levels';
import { taskToFeedRow } from '../../lib/openTask';
import { useMyOffers } from '../../lib/useMyOffers';
import { JOB_CHIPS, shownJobsChip, type JobsChip } from '../../lib/homeJobs';
import { Icon } from '../Icon';
import { ConfirmDialog, Grid, SectionTitle, Shimmer, rupees } from '../kit';
import { WorkCard } from '../WorkCard';
import { useFees } from '../../lib/useFees';
import { JobsNearHero } from '../JobsNearHero';
import { MapShortcuts } from '../MapShortcuts';
import { SafeSheet, TrustLine } from '../SafeOnTaskDrop';
import { HomeImproveCard } from '../HomeImproveCard';
import { StreakLine, UpdatingDot } from '../HomeExtras';
import { useLastKnown } from '../../lib/lastKnown';
import { knownKey } from '../../lib/lastKnownCore';
import { HeroCard } from '../Hero';
import { cardSurface } from '../ui';
import { useLayout } from '../../lib/layout';
import { LocationSheet, type PickedPlace } from '../LocationSheet';
import { pickedPlaceName } from '../../lib/place';
import { FIND_WORK_LIMIT, capped, inReachWithoutArea } from '../../lib/findWorkRead';
import { readNearJobs } from '../../lib/nearReads';
import { setJobFilters, useJobFilters } from '../../lib/jobFiltersStore';
import { jobsSummary, matchesJob } from '../../lib/mapFilters';
import { readGuestArea, saveGuestArea } from '../../lib/guestAreaStore';
import { areaFromProfile, peekArea, rememberArea, sameArea } from '../../lib/areaCache';
import { HitArea, Pressy, tx } from '../primitives';
import { useDesktopHeaderPortal } from '../pageHeader';
import { DeskButton, EarnHowCard, HOME_COLUMN_MAX, HeaderSearch, HomeMapHero, MapHeroCard, MeasuredGrid, OnTheGoCard, PanelTitle, PanelTrust, RadiusSegments } from '../HomeDesktop';
import { JobsMap, type JobPin } from '../JobsMap';
import { jobPin } from '../mapPins';
import { Chip, ChipFade, ChipRow, LivePill } from '../HomeLive';
import { WaysToEarn } from '../HomeIdeas';
import { useWorkerNeedPick, useWorkerNeeds } from '../HomeNeeds';
import { NeedsNow } from '../myTasks/NeedsNow';
import { nowFirst } from '../../lib/nowTask';
import { useHomeLoad } from './useHomeLoad';
import { useAskLocationOnArrival } from './useAskLocationOnArrival';
import { AreaBar } from './AreaBar';
import { GrowBar, HowButton } from './parts';

const RADII = [5, 10, 25, 50];

/**
 * The worker's home (task 1.19 F): the area with a live count, one hero (level, jobs on the go, the job search and
 * the pay promise), what needs them now, the jobs map card, one "Jobs for you" list with chips (For you, Near you
 * with the radius, Remote, Today) and the Ways to earn rail. The list opens on Near you for a worker with no skills
 * and on For you once they have some (decision 5).
 */
export function EarnTop() {
  const t = useTheme();
  const { go } = useNav();
  const { commission } = useFees();
  const { flash } = useActions();
  const { userId, guest } = useAuth();
  const [stats, setStats] = useState<MyStats | null>(null);
  const [rating, setRating] = useState(0);
  const [skills, setSkills] = useState<string[] | null>(null);
  // The area already known this session (P1-13): Hire Home or Explore may have read it, so it shows at once
  // instead of "Set your location" while this side's own reads are still on their way.
  const known = peekArea(userId ?? (guest ? 'guest' : null));
  const [place, setPlace] = useState<{ label: string; lat: number; lng: number } | null>(known ?? null);
  // Whether the area is known yet (read, or remembered): until then the bar says so, not "Set your location".
  const [placeKnown, setPlaceKnown] = useState(known !== undefined);
  // The distance is Find work's own (one shared setting), so every jobs figure counts the same circle.
  const jobFilters = useJobFilters();
  const radius = jobFilters.km;
  const setRadius = (km: number) => setJobFilters({ ...jobFilters, km });
  const [pickPlace, setPickPlace] = useState(false);
  const [recs, setRecs] = useState<TaskWithPoster[] | null>(null);
  const [near, setNear] = useState<(TaskWithPoster & { km: number })[] | null>(null);
  // When `near` was read: the desktop map's pins age from it (new, today, older).
  const [nearAt, setNearAt] = useState(0);
  const [remote, setRemote] = useState<TaskWithPoster[] | null>(null);
  const [urgent, setUrgent] = useState<TaskWithPoster[] | null>(null);
  const [saved, setSavedIds] = useState<Set<string>>(new Set());
  // The saved job waiting on "Remove from saved?" (owner, 28 Nov): saving is one tap, removing asks first.
  const [unsaveId, setUnsaveId] = useState<string | null>(null);
  const [showAll, setShowAll] = useState<Record<string, boolean>>({});
  // Phone Tasks for you (task 1.29): three to start, each "Show 5 more" adds five.
  const [phoneShown, setPhoneShown] = useState(3);
  const [safeOpen, setSafeOpen] = useState(false);
  // The chip they tapped; until then the list opens on the one their skills call for (lib/homeJobs).
  const [pickedChip, setPickedChip] = useState<JobsChip | null>(null);
  // A guest with no area yet has nothing to be "near": the list opens on a few real open jobs instead of a second
  // "Set your area" card (the one prompt is the area bar at the top).
  const chip = pickedChip ?? (guest && !place ? 'you' : shownJobsChip(null, skills));
  // Bumped by each Home load: the area-dependent lists re-read on it.
  const [listTick, setListTick] = useState(0);
  const workerNeeds = useWorkerNeeds();
  const pickNeed = useWorkerNeedPick(workerNeeds.rows);
  // Tasks this worker already sent an offer on: their button says Edit offer.
  const offers = useMyOffers(
    userId,
    [...(recs ?? []), ...(near ?? []), ...(remote ?? []), ...(urgent ?? [])].map((x) => x.id),
    !guest,
  );

  // `alive` turns false when the account changes or Home is left: a late answer for the old account is dropped.
  const load = useCallback(async (alive: () => boolean) => {
    if (!userId && !guest) return;
    // Remote work does not depend on the profile, so it is asked for beside it, posters attached (J2).
    const remoteAsked = listWithPosters('remoteTasks', { limit: 8 }, () => remoteTasks(8)).catch((): Task[] => []);
    // A guest has no stats or profile of their own; their saves sit on the phone.
    const [s, p, ids] = userId
      ? await Promise.all([
          myStats('worker').catch(() => null),
          getProfile(userId).catch(() => null),
          listSavedTaskIds().catch(() => new Set<string>()),
        ])
      : [null, null, new Set(await listGuestSaves())];
    if (!alive()) return;
    setStats(s);
    setRating(Number(p?.worker_rating_avg ?? 0));
    setSkills(p?.skills ?? []);
    setSavedIds(ids);
    // A guest's area sits on the device (B87); read it once, then the pin they pick stays in state.
    const guestSaved = userId ? null : await readGuestArea();
    if (!alive()) return;
    setPlace((cur) => {
      if (!userId) {
        const g = cur ?? guestSaved;
        rememberArea('guest', g);
        return g;
      }
      // The profile read failed: keep what is known rather than asking for the area again.
      if (!p) return cur;
      const next = areaFromProfile(p);
      rememberArea(userId, next);
      // Same pin as before: keep the object, so the nearby list isn't refetched.
      return sameArea(cur, next) ? cur : next;
    });
    setPlaceKnown(true);
    // The skills and urgent lists depend on the area, so they are read below, once the area is known.
    setListTick((n) => n + 1);
    // Posters came in the same answer; a task no longer visible has dropped out.
    const remoteRows = await remoteAsked;
    if (!alive()) return;
    setRemote(remoteRows as TaskWithPoster[]);
  }, [userId, guest]);

  useHomeLoad(load);

  // What fits the worker's skills and what is needed today, in reach of the area they chose: in-person jobs only
  // within the radius, remote ones from anywhere (B156: these showed jobs in Pune and Kuala Lumpur to a worker in
  // Hyderabad). Re-read on every Home load and whenever the area, the radius or the skills change. With no area
  // set yet, only remote jobs are shown (W2-20).
  const skillsKey = (skills ?? []).join('\n');
  useEffect(() => {
    if (listTick === 0) return;
    let alive = true;
    const reach = place ? { lat: place.lat, lng: place.lng, radiusKm: radius } : null;
    const mySkills = skillsKey ? skillsKey.split('\n') : [];
    // No area yet (B156 / W2-20): only remote jobs, so more are asked for and the in-person ones dropped.
    // A guest with no area sees the newest open jobs from the city (the guest read of D15), in person or remote.
    const guestOpen = guest && !reach;
    // Each list comes with its posters in the same answer, and the two travel together (J2); a task no longer
    // visible drops out. A guest's newest open jobs keep the old two reads.
    const recLimit = reach ? 8 : 30;
    const urgLimit = reach ? 6 : 30;
    void Promise.all([
      guestOpen
        ? listOpenTasks(8, 'request').then((rows) => attachPosters(rows)).catch((): TaskWithPoster[] => [])
        : listWithPosters('recommendedTasks', reach ? { skills: mySkills, limit: recLimit, near: reach } : { skills: mySkills, limit: recLimit }, () =>
            recommendedTasks(mySkills, recLimit, reach),
          ).catch((): TaskWithPoster[] => []),
      listWithPosters('urgentTasks', reach ? { limit: urgLimit, near: reach } : { limit: urgLimit }, () => urgentTasks(urgLimit, reach)).catch(
        (): TaskWithPoster[] => [],
      ),
    ])
      .then(([r0, urg0]) => {
        const r = guestOpen ? r0 : inReachWithoutArea(r0, reach !== null, 8);
        const urg = inReachWithoutArea(urg0, reach !== null, 6);
        if (!alive) return;
        setRecs(r);
        setUrgent(urg);
      })
      .catch(() => {
        if (!alive) return;
        setRecs((cur) => cur ?? []);
        setUrgent((cur) => cur ?? []);
      });
    return () => {
      alive = false;
    };
  }, [listTick, place, radius, skillsKey, guest]);


  // Work near the worker's chosen area, re-read whenever the area or the
  // radius changes. Nearest first.
  useEffect(() => {
    if (!place) {
      setNear([]);
      return;
    }
    let alive = true;
    setNear(null);
    // The same read the Find work card makes (shared for a few seconds), so the count under it is the same figure.
    void readNearJobs(place, radius)
      .then((rows) => {
        if (!alive) return;
        setNearAt(Date.now());
        setNear(rows);
      })
      .catch(() => alive && setNear([]));
    return () => {
      alive = false;
    };
  }, [place, radius]);

  const w = stats && stats.role === 'worker' ? stats : null;
  // J7: the level and tasks on the go from the last read show at once, with an "updating" dot, until the fresh read.
  const levelKnown = useLastKnown<{ jobsDone: number; rating: number; live: number }>(
    guest ? null : knownKey(userId, 'level'),
    w ? { jobsDone: w.jobsDone, rating, live: w.jobsLive } : null,
  );
  const level = levelFor(levelKnown.value?.jobsDone ?? 0, levelKnown.value?.rating ?? 0);

  const toggleSave = async (id: string) => {
    // Already saved: ask before removing it. Saving stays one tap.
    if (saved.has(id)) return void setUnsaveId(id);
    await writeSave(id, true);
  };

  const writeSave = async (id: string, on: boolean) => {
    setSavedIds((s) => {
      const n = new Set(s);
      if (on) n.add(id);
      else n.delete(id);
      return n;
    });
    if (guest) return void setGuestSaved(id, on);
    await setSaved(id, on).catch((e) => flash(e instanceof Error ? e.message : 'Could not save'));
  };

  const choosePlace = async (picked: PickedPlace) => {
    setPickPlace(false);
    if (picked.lat === null || picked.lng === null) return flash('Drop a pin on the map to set your area');
    const next = { label: picked.area || picked.label, lat: picked.lat, lng: picked.lng };
    setPlace(next);
    setPlaceKnown(true);
    rememberArea(userId ?? 'guest', next);
    if (!userId) {
      await saveGuestArea(next);
      return;
    }
    await updateProfile(userId, { locLabel: next.label, locLat: next.lat, locLng: next.lng }).catch((e) =>
      flash(e instanceof Error ? e.message : 'Could not save your area'),
    );
  };
  useAskLocationOnArrival({ signedIn: !!userId || guest, hasPlace: !!place, ready: placeKnown, onFound: choosePlace });

  // Two per chip to start with; "Show more" opens the rest in place. On a desktop two is one full row of the main
  // column beside the rail (the page-wide column count left a lone card on a second row, 1.19 R).
  const { desktop } = useLayout();
  const FIRST = 2;
  const more = (key: string, total: number) =>
    total > FIRST ? (
      <Pressable
        onPress={() => setShowAll((m) => ({ ...m, [key]: !m[key] }))}
        accessibilityRole="button"
        style={({ pressed }) => ({
          marginTop: 10,
          alignSelf: 'center',
          flexDirection: 'row',
          alignItems: 'center',
          gap: 6,
          paddingVertical: 8,
          paddingHorizontal: 16,
          borderRadius: 999,
          borderWidth: 1,
          borderColor: t.colors.line,
          backgroundColor: t.colors.surface,
          opacity: pressed ? 0.7 : 1,
        })}
      >
        <RNText style={tx('700', 12.5, t.colors.accentDeep)}>
          {showAll[key] ? 'Show less' : `Show ${total - FIRST} more`}
        </RNText>
      </Pressable>
    ) : null;
  const firstFew = <T,>(key: string, rows: T[]) => (showAll[key] ? rows : rows.slice(0, FIRST));

  const card = (task: TaskWithPoster, i: number, km?: number) => (
    <WorkCard
      key={task.id}
      task={task}
      index={i}
      km={km}
      saved={saved.has(task.id)}
      quoted={offers.has(task.id)}
      commission={commission}
      onOpen={() => go('taskDetail', { row: taskToFeedRow(task) })}
      // Apply opens the task page on its offer box (task 1.32 A): the task and the offer in one place.
      onApply={() => go('taskDetail', { row: taskToFeedRow(task), focus: 'offer' })}
      onToggleSave={() => void toggleSave(task.id)}
    />
  );

  const areaName = place ? pickedPlaceName(place.label) : null;
  // The same words as the Find work card ("114 jobs within 10 km"), from the same read and filters.
  const pillText = place && near !== null ? (near.length === 0 ? 'No tasks near you yet' : jobsSummary(near.filter((r) => matchesJob(r, jobFilters)).length, 0, radius, 'local', { near: capped(near.length, FIND_WORK_LIMIT) })) : null;

  const areaBar = (inHeader: boolean) => (
    <AreaBar
      label={place?.label ?? null}
      pending={!placeKnown}
      sub={(a, n) => (a && a !== n ? `${a} · tasks near you` : a ? 'Showing tasks near you' : 'To show tasks near you')}
      onPress={() => setPickPlace(true)}
      flush={inHeader}
      inHeader={inHeader}
      right={!inHeader && pillText ? <LivePill text={pillText} onPress={() => go('explore')} label={`${pillText}. Opens the map`} /> : undefined}
    />
  );
  // Desktop (WebEarn): the area on the left of the page header and the job search in its middle. Enter opens the
  // Find work list with those words; an empty search opens it with the cursor in its search box, as the phone's
  // search pill does.
  const header = useDesktopHeaderPortal({
    left: desktop ? areaBar(true) : undefined,
    center: desktop ? (
      <HeaderSearch
        placeholder="Search tasks: data entry, logo, tutoring…"
        label="Search tasks"
        onSubmit={(q) => go('explore', q ? { q } : { focusSearch: Date.now() })}
      />
    ) : undefined,
  });

  /* Where you stand, in one hero: level, jobs on the go, the job search (phones; the desktop header has it) and the
     pay promise. */
  const levelCard = (
    <HeroCard radius={desktop ? 16 : 24} padding={18} watermark={false} ringSize={200}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
        <RNText style={tx('700', 12, onHero.text, { flex: 1 })}>Find your next task</RNText>
        {levelKnown.updating ? <UpdatingDot color={onHero.text} /> : null}
        {/* D22 H2: "How TaskDrop works" is the ? in the card's corner, as on the Hire side. */}
        <HowButton onPress={() => go('intro', { replay: true, side: 'earn' })} size={28} />
      </View>
      {/* A guest has no level yet ("Starter, 0 on the go" told them nothing): the card starts at the search. */}
      {guest ? null : (
      <View style={{ flexDirection: 'row', alignItems: 'flex-end', gap: 14, marginTop: 6 }}>
        <View style={{ flex: 1 }}>
          <RNText style={tx('800', 26, onHero.text, { letterSpacing: -0.7 })}>{level.name}</RNText>
          <View
            style={{
              height: 6,
              borderRadius: 999,
              backgroundColor: 'rgba(255,255,255,0.25)',
              marginTop: 10,
              overflow: 'hidden',
            }}
          >
            <GrowBar pct={Math.round(level.progress * 100)} color={onHero.text} track="transparent" flush />
          </View>
          <RNText style={tx('500', 12, onHero.text, { marginTop: 8 })}>
            {level.next
              ? `${level.jobsToGo} task${level.jobsToGo === 1 ? '' : 's'}${level.ratingShort ? ` + ★ ${level.next.rating}` : ''} to ${level.next.name}`
              : 'Highest level'}
          </RNText>
        </View>
        <View style={{ alignItems: 'center', minWidth: 64 }}>
          <RNText style={tx('800', 30, onHero.text, { fontVariant: ['tabular-nums'] })}>{levelKnown.value?.live ?? 0}</RNText>
          <RNText style={tx('600', 11.5, onHero.text)}>on the go</RNText>
        </View>
      </View>
      )}
      {desktop ? null : (
        // Search lives on Find work; tapping here goes straight there with the cursor in its box.
        <Pressable
          onPress={() => go('explore', { focusSearch: Date.now() })}
          accessibilityRole="search"
          accessibilityLabel="Search tasks"
          style={({ pressed }) => ({
            flexDirection: 'row',
            alignItems: 'center',
            gap: 9,
            marginTop: 14,
            borderRadius: 999,
            backgroundColor: t.colors.surface,
            borderWidth: t.isDark ? 1 : 0,
            borderColor: t.colors.line,
            paddingLeft: 15,
            paddingRight: 5,
            paddingVertical: 5,
            transform: [{ scale: pressed ? 0.985 : 1 }],
          })}
        >
          <Icon name="search" size={17} color={t.colors.muted} />
          <RNText style={tx('400', 14, t.colors.muted, { flex: 1, paddingVertical: 8 })} numberOfLines={1}>
            Search tasks: data entry, logo, tutoring…
          </RNText>
          <View style={{ width: 38, height: 38, borderRadius: 999, backgroundColor: t.colors.btn, alignItems: 'center', justifyContent: 'center' }}>
            <Icon name="search" size={17} color={t.colors.onBtn} strokeWidth={2} />
          </View>
        </Pressable>
      )}
      {/* Decision 3: "Your pay is protected" is one line; the same words open in a sheet. */}
      <TrustLine worker onPress={() => setSafeOpen(true)} />
    </HeroCard>
  );

  // Cards in rows: the page-wide grid on phones and tablets, columns measured from the main column on a desktop.
  const cards = (rows: React.ReactNode) => (desktop ? <MeasuredGrid min={230}>{rows}</MeasuredGrid> : <Grid fill>{rows}</Grid>);

  const setAreaCard = (
    <Pressy
      onPress={() => setPickPlace(true)}
      style={{
        marginTop: 12,
        flexDirection: 'row',
        alignItems: 'center',
        gap: 12,
        backgroundColor: t.colors.accentSoft,
        borderWidth: 1,
        borderColor: t.colors.accentBorder,
        borderRadius: 18,
        padding: 16,
      }}
    >
      <Icon name="pin" size={20} color={t.colors.accentDeep} />
      <View style={{ flex: 1 }}>
        <RNText style={tx('700', 14, t.colors.accentDeep)}>Set your area</RNText>
        <RNText style={tx('400', 12, t.colors.accentDeep, { marginTop: 2 })}>
          We’ll show tasks close to where you are
        </RNText>
      </View>
      <Icon name="chevronRight" size={16} color={t.colors.accentDeep} />
    </Pressy>
  );

  /** One chip's list: a shimmer while it loads, a plain line when it is empty, else the cards and Show more. */
  const jobList = (key: JobsChip, rows: (TaskWithPoster & { km?: number })[] | null, empty: React.ReactNode) =>
    rows === null ? (
      <Shimmer height={110} style={{ marginTop: 12 }} />
    ) : rows.length === 0 ? (
      <View style={[cardSurface(t), { marginTop: 12, padding: 16 }]}>{empty}</View>
    ) : (
      <>
        {cards(firstFew(key, nowFirst(rows)).map((task, i) => card(task, i, task.km)))}
        {more(key, rows.length)}
      </>
    );
  const line = (text: string) => <RNText style={tx('400', 12, t.colors.muted, { marginTop: 10 })}>{text}</RNText>;
  const plain = (text: string) => <RNText style={tx('400', 13, t.colors.muted)}>{text}</RNText>;
  const urgentCount = urgent?.length ?? 0;

  // Decisions 1 and 5: one list with chips replaces Matches your skills, Jobs near you, Remote & online and Needed
  // today. Each chip shows its own list, so no job is lost; the radius sits inside Near you.
  const jobsForYou = (
    <View testID="home-jobs-for-you">
      <SectionTitle title="Tasks for you" icon="star" action="Edit skills" onAction={() => go('profileEdit', { tab: 'skills' })} style={{ marginTop: desktop ? 0 : 32 }} />
      <ChipRow>
        {JOB_CHIPS.map((c) => (
          <Chip
            key={c.key}
            testID={`home-jobs-chip-${c.key}`}
            label={c.label}
            on={chip === c.key}
            count={c.key === 'today' ? urgentCount : undefined}
            onPress={() => setPickedChip(c.key)}
          />
        ))}
      </ChipRow>
      <ChipFade chip={chip}>
        {chip === 'you' ? (
          <>
            {line(guest ? 'Open tasks on TaskDrop right now' : skills && skills.length ? skills.slice(0, 3).join(' · ') : 'Add skills to your profile for sharper matches')}
            {jobList('you', recs, plain('Nothing open right now. Check back soon.'))}
          </>
        ) : chip === 'near' ? (
          place ? (
            <>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, marginTop: 12 }}>
                <RNText style={tx('600', 12.5, t.colors.muted, { flex: 1 })} numberOfLines={1}>
                  {areaName ? `Near ${areaName}` : 'Near you'}
                </RNText>
                <RadiusSegments radii={RADII} value={radius} onPick={setRadius} />
              </View>
              {jobList(
                'near',
                near,
                <>
                  <RNText style={tx('700', 14, t.colors.ink)}>No tasks within {radius} km yet</RNText>
                  <RNText style={tx('400', 12, t.colors.muted, { marginTop: 4 })}>
                    {radius < 50 ? 'Widen the radius, or try Remote.' : 'Try Remote, or another area.'}
                  </RNText>
                </>,
              )}
            </>
          ) : guest ? null : (
            setAreaCard
          )
        ) : chip === 'remote' ? (
          <>
            {line('Work you can do from your phone or laptop')}
            {jobList('remote', remote, plain('No remote tasks open right now.'))}
          </>
        ) : (
          <>
            {line('Needed today · Urgent')}
            {jobList('today', urgent, plain('Nothing urgent right now. Check back soon.'))}
          </>
        )}
      </ChipFade>
    </View>
  );

  // Phone (task 1.29): one list, no chip row. It is the list the worker's skills and area call for, three at a time.
  const phoneRows: (TaskWithPoster & { km?: number })[] | null =
    chip === 'you' ? recs : chip === 'near' ? near : chip === 'remote' ? remote : urgent;
  const phoneLeft = phoneRows ? Math.max(0, phoneRows.length - phoneShown) : 0;
  const phoneJobs = (
    <View testID="home-jobs-for-you">
      <SectionTitle title="Tasks for you" icon="star" action="Edit skills" onAction={() => go('profileEdit', { tab: 'skills' })} style={{ marginTop: 32 }} />
      {chip === 'near' && !place ? (
        guest ? null : (
          setAreaCard
        )
      ) : (
        <>
          {line(
            chip === 'near'
              ? areaName
                ? `Near ${areaName}`
                : 'Near you'
              : guest
                ? 'Open tasks on TaskDrop right now'
                : skills && skills.length
                  ? skills.slice(0, 3).join(' · ')
                  : 'Add skills to your profile for sharper matches',
          )}
          {phoneRows === null ? (
            <Shimmer height={110} style={{ marginTop: 12 }} />
          ) : phoneRows.length === 0 ? (
            <View style={[cardSurface(t), { marginTop: 12, padding: 16 }]}>{plain('Nothing open right now. Check back soon.')}</View>
          ) : (
            <>
              {cards(nowFirst(phoneRows).slice(0, phoneShown).map((task, i) => card(task, i, task.km)))}
              {phoneLeft > 0 ? (
                <Pressable
                  onPress={() => setPhoneShown((n) => n + 5)}
                  accessibilityRole="button"
                  accessibilityLabel={`Show ${Math.min(5, phoneLeft)} more tasks`}
                  style={({ pressed }) => ({
                    marginTop: 12,
                    minHeight: 46,
                    borderRadius: 14,
                    borderWidth: 1,
                    borderColor: t.colors.line,
                    backgroundColor: t.colors.surface,
                    alignItems: 'center',
                    justifyContent: 'center',
                    opacity: pressed ? 0.7 : 1,
                  })}
                >
                  <RNText style={tx('700', 13.5, t.colors.accentDeep)}>{`Show ${Math.min(5, phoneLeft)} more · ${phoneLeft} left`}</RNText>
                </Pressable>
              ) : null}
            </>
          )}
        </>
      )}
    </View>
  );

  const sections = (
    <>
      {/* The map right under the level card, 300 tall, with the Tasks | Workers switch over it. */}
      <View testID="home-jobs-map" style={{ marginTop: 16 }}>
        <JobsNearHero onOpenMap={() => go('explore')} hideSetArea={guest} withSwitch />
      </View>

      {/* Your tasks, under the map (task 1.29); no "All in My work" link here. */}
      {workerNeeds.items.length > 0 ? (
        <View testID="home-needs-now" style={{ marginHorizontal: -20, marginTop: 8 }}>
          <NeedsNow items={workerNeeds.items.slice(0, 2)} onPick={pickNeed} desktop={false} side="earn" title="Your tasks" />
        </View>
      ) : null}

      {phoneJobs}

      <WaysToEarn onSearch={(q) => go('explore', { q })} onAddSkill={() => go('profileEdit', { tab: 'skills' })} />

      <Pressable
        onPress={() => go('explore')}
        style={{ alignSelf: 'center', marginTop: 18, marginBottom: 20 }}
        hitSlop={{ top: 12, bottom: 12, left: 8, right: 8 }}
        accessibilityRole="button"
      >
        <HitArea x={8} y={12} />
        <RNText style={tx('700', 13, t.colors.accentDeep)}>See every open task ›</RNText>
      </Pressable>

      {/* Owner, 28 Nov: "Help improve TaskDrop" at the bottom of the page, as on Hire Home. */}
      <View style={{ paddingBottom: 20 }}>
        <HomeImproveCard />
      </View>
    </>
  );

  const sheets = (
    <>
      <SafeSheet visible={safeOpen} onClose={() => setSafeOpen(false)} worker />
      <ConfirmDialog
        visible={unsaveId !== null}
        icon="bookmark"
        title="Remove from saved?"
        message="You can save it again any time."
        confirmLabel="Remove"
        cancelLabel="Keep it"
        onConfirm={() => {
          const id = unsaveId;
          setUnsaveId(null);
          if (id) void writeSave(id, false);
        }}
        onCancel={() => setUnsaveId(null)}
      />
      <LocationSheet
        visible={pickPlace}
        askForDetails={false}
        onCancel={() => setPickPlace(false)}
        onPick={(p) => void choosePlace(p)}
      />
    </>
  );


  if (desktop) {
    // Task 1.27: the live map of task price pins leads the page, "Find your next task" over its left side. Without
    // an area the map still shows (a default city) and its card asks for the area.
    const shownNear = near ? near.filter((r) => matchesJob(r, jobFilters)) : null;
    const pins = (shownNear ?? []).map((r) => jobPin(r, nearAt)).filter((x): x is JobPin => x !== null);
    const best = (shownNear ?? []).reduce((m, r) => Math.max(m, r.benchmark_minor), 0);
    const nearestKm = (shownNear ?? []).reduce((m, r) => Math.min(m, r.km), Infinity);
    const nearestText = Number.isFinite(nearestKm) ? (nearestKm < 1 ? 'under 1 km' : `${nearestKm.toFixed(nearestKm < 10 ? 1 : 0)} km`) : null;
    const mapCard = !place ? (
      <MapHeroCard
        title={placeKnown ? 'See tasks near you' : 'Finding your area…'}
        sub="Set your area to see tasks and prices near you"
        action="Set your area"
        onAction={() => setPickPlace(true)}
      />
    ) : (
      <MapHeroCard
        title={
          shownNear === null
            ? `Tasks near ${areaName ?? 'you'}`
            : shownNear.length === 0
              ? `No tasks within ${radius} km`
              : jobsSummary(shownNear.length, 0, radius, 'local', { near: capped(near?.length ?? 0, FIND_WORK_LIMIT) })
        }
        sub={
          shownNear && shownNear.length > 0
            ? `Top pay ${rupees(best / 100)}${nearestText ? ` · nearest ${nearestText} away` : ''}`
            : shownNear
              ? 'Widen the distance, or try remote work'
              : null
        }
        extra={
          <View style={{ marginTop: 4, alignSelf: 'flex-start' }}>
            <RadiusSegments radii={RADII} value={radius} onPick={setRadius} />
          </View>
        }
        action="Open the full map"
        onAction={() => go('explore')}
      />
    );
    const findPanel = (
      <View style={{ flex: 1, gap: 16 }}>
        <PanelTitle title="Find your next task" onHow={() => go('intro', { replay: true, side: 'earn' })} />
        <RNText style={tx('500', desktopUi.type.body.fontSize, t.colors.muted, { lineHeight: 22 })}>Tasks near you and online, from people who need them done.</RNText>
        {/* A guest has no level yet: the panel goes straight to the work. */}
        {guest ? null : (
          <View style={[cardSurface(t, 16), { padding: 16, flexDirection: 'row', alignItems: 'center', gap: 16 }]}>
            <View style={{ flex: 1, minWidth: 0 }}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                <RNText style={tx('800', desktopUi.type.cardTitle.fontSize, t.colors.ink, { letterSpacing: desktopUi.type.cardTitle.letterSpacing })}>{level.name}</RNText>
                {levelKnown.updating ? <UpdatingDot /> : null}
              </View>
              <View style={{ height: 6, borderRadius: 999, backgroundColor: t.colors.surface2, marginTop: 8, overflow: 'hidden' }}>
                <GrowBar pct={Math.round(level.progress * 100)} color={t.colors.accent} track="transparent" flush />
              </View>
              <RNText style={tx('500', desktopUi.type.label.fontSize, t.colors.muted, { marginTop: 8 })} numberOfLines={1}>
                {level.next
                  ? `${level.jobsToGo} task${level.jobsToGo === 1 ? '' : 's'}${level.ratingShort ? ` + ★ ${level.next.rating}` : ''} to ${level.next.name}`
                  : 'Highest level'}
              </RNText>
            </View>
            <View style={{ alignItems: 'center', minWidth: 72 }}>
              <RNText style={tx('800', desktopUi.type.section.fontSize, t.colors.ink, { fontVariant: ['tabular-nums'] })}>{levelKnown.value?.live ?? 0}</RNText>
              <RNText style={tx('600', desktopUi.type.badge.fontSize, t.colors.muted)}>on the go</RNText>
            </View>
          </View>
        )}
        <DeskButton label="Find work" icon="search" onPress={() => go('explore', { focusSearch: Date.now() })} a11y="Find work. Opens the task list with search" />
        <View style={{ flex: 1 }} />
        <PanelTrust worker onPress={() => setSafeOpen(true)} />
      </View>
    );
    return (
      <>
        <View style={{ paddingHorizontal: 20, paddingTop: 24, paddingBottom: 48, width: '100%', maxWidth: HOME_COLUMN_MAX, alignSelf: 'center', gap: 32 }}>
          {header === undefined ? areaBar(false) : header}
          <View testID="home-jobs-map" style={{ gap: 16 }}>
            <HomeMapHero
              testID="home-earn-map"
              map={(left) => (
                <JobsMap
                  me={place}
                  pins={pins}
                  selectedId={null}
                  onSelect={(id) => {
                    const hit = (shownNear ?? []).find((r) => r.id === id);
                    if (hit) go('taskDetail', { row: taskToFeedRow(hit) });
                  }}
                  ringKm={radius}
                  fill={{ top: 0, bottom: 0, left }}
                  startZoom={place ? 12 : 11}
                />
              )}
              panel={findPanel}
              overlay={<MapShortcuts worker overlay />}
              card={mapCard}
            />
            <StreakLine />
          </View>
          <NeedsNow items={workerNeeds.items} onPick={pickNeed} desktop side="earn" title="Your tasks" />
          {/* What used to be the right rail: the work in hand, and how earning works, side by side. */}
          <View style={{ flexDirection: 'row', gap: 16, alignItems: 'stretch' }}>
            {userId ? (
              <View style={{ flex: 2, minWidth: 0 }}>
                <OnTheGoCard />
              </View>
            ) : null}
            <View style={{ flex: 1, minWidth: 0 }}>
              <EarnHowCard />
            </View>
          </View>
          {jobsForYou}
          <WaysToEarn onSearch={(q) => go('explore', { q })} onAddSkill={() => go('profileEdit', { tab: 'skills' })} />
          <Pressable
            onPress={() => go('explore')}
            style={{ alignSelf: 'center' }}
            hitSlop={{ top: 12, bottom: 12, left: 8, right: 8 }}
            accessibilityRole="button"
          >
            <HitArea x={8} y={12} />
            <RNText style={tx('700', desktopUi.type.label.fontSize, t.colors.accentDeep)}>See every open task ›</RNText>
          </Pressable>
          <HomeImproveCard />
        </View>
        {sheets}
      </>
    );
  }

  return (
    <View>
      {areaBar(false)}

      <View style={{ paddingHorizontal: 20, marginTop: 8 }}>{levelCard}</View>

      <View style={{ paddingHorizontal: 20 }}>
        {sections}
      </View>
      {sheets}
    </View>
  );
}

// ------------------------------------------------------------ v2 parts ------
