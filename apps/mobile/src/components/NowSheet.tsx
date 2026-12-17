import { useEffect, useRef, useState } from 'react';
import { View, Text as RNText, TextInput, Pressable } from 'react-native';
import { useTheme } from '../providers/ThemeProvider';
import { useNav } from '../providers/NavProvider';
import { useActions } from '../providers/AppStateProvider';
import { useAuth } from '../providers/AuthProvider';
import { createTask, getProfile } from '../data/api';
import { isNeedsAccount, needAccount } from '../lib/guest';
import { pickDefaultPlace } from '../lib/homePlace';
import { loadRecentPlaces } from '../lib/recentPlaces';
import { readGuestArea } from '../lib/guestAreaStore';
import { areaOfPlace, roughPlace } from '../lib/place';
import { markSafetyCardSeen, needsSafetyCard } from '../lib/safetyCard';
import { MAX_PRICE_INR } from '../lib/limits';
import {
  NOW_CHOICES,
  NOW_LINE_MAX,
  NOW_MINUTES,
  NOW_PRICE_DEFAULT,
  NOW_PRICE_MIN,
  looksLikeEmergency,
  nowDraft,
  stepNowPrice,
} from '../lib/nowTask';
import { BottomSheet, rupees } from './kit';
import { FEES } from '@taskdrop/rules';
import { cancelCostLine } from '../lib/consequences';
import { useFees } from '../lib/useFees';
import { Icon } from './Icon';
import { LocationSheet, type PickedPlace } from './LocationSheet';
import { SafetyCardSheet } from './SafetyCardSheet';
import { Pressy, tx } from './primitives';

type Place = { label: string; area?: string; lat: number; lng: number };

/**
 * The Emergency sheet (docs/design/now-button/NowSheet.dc.html): "What is the emergency?". One tap on a choice,
 * an optional line, where, a price, then "Post emergency". It posts a normal task with the emergency flag,
 * through the same createTask the other post screens use. "Other emergency" words that do not read like an
 * emergency are not posted: the sheet offers the normal composer instead.
 */
export function NowSheet({ visible, onClose, initialChoice = null }: { visible: boolean; onClose: () => void; initialChoice?: string | null }) {
  const t = useTheme();
  const { go, reset } = useNav();
  const { flash, celebrate } = useActions();
  const { userId, guest } = useAuth();
  const cancelPct = useFees().cancelFine ?? FEES.POST_START_CANCEL_PENALTY_PCT;
  const [choice, setChoice] = useState<string | null>(initialChoice);
  const [line, setLine] = useState('');
  const [price, setPrice] = useState(NOW_PRICE_DEFAULT);
  const [place, setPlace] = useState<Place | null>(null);
  const [pickPlace, setPickPlace] = useState(false);
  const [busy, setBusy] = useState(false);
  const [safetyOpen, setSafetyOpen] = useState(false);
  // Shown when "Other emergency" words do not read like an emergency; cleared when the line or choice changes.
  const [notEmergency, setNotEmergency] = useState(false);
  const placeRef = useRef(place);
  placeRef.current = place;
  const postRef = useRef<() => Promise<void>>(async () => {});
  const postingRef = useRef(false);

  // Each opening starts fresh, with the chip's choice picked.
  useEffect(() => {
    if (!visible) return;
    setChoice(initialChoice);
    setLine('');
    setPrice(NOW_PRICE_DEFAULT);
    setNotEmergency(false);
  }, [visible, initialChoice]);

  // Where: the same saved place the other post screens start from (Home address, profile, a guest's area).
  useEffect(() => {
    if (!visible || (!userId && !guest) || placeRef.current) return;
    let alive = true;
    void (async () => {
      const [recents, profile, guestArea] = await Promise.all([
        loadRecentPlaces().catch(() => []),
        userId ? getProfile(userId).catch(() => null) : Promise.resolve(null),
        userId ? Promise.resolve(null) : readGuestArea(),
      ]);
      const d = pickDefaultPlace(recents, profile, guestArea);
      if (alive && d && !placeRef.current) setPlace({ label: d.label, area: d.area, lat: d.lat, lng: d.lng });
    })();
    return () => {
      alive = false;
    };
  }, [visible, userId, guest]);

  const post = async (safetySeen = false) => {
    // Taken on the tap itself (as on the AI post screen): the safety-card read below waits on storage, and a
    // second tap in that gap used to pass the `busy` check too and post the emergency twice.
    if (busy || postingRef.current) return;
    postingRef.current = true;
    try {
      await postOnce(safetySeen);
    } finally {
      postingRef.current = false;
    }
  };
  const postOnce = async (safetySeen: boolean) => {
    const draft = nowDraft(choice, line);
    if (!draft) {
      flash(choice === 'other' ? 'Say in a few words what you need' : 'Pick what you need');
      return;
    }
    if (choice === 'other' && !looksLikeEmergency(line)) {
      setNotEmergency(true);
      return;
    }
    if (!place) {
      flash('Set where you are');
      setPickPlace(true);
      return;
    }
    if (price < NOW_PRICE_MIN) {
      flash(`The least is ${rupees(NOW_PRICE_MIN)}`);
      return;
    }
    if (guest) return needAccount('post', () => postRef.current());
    if (!userId) {
      flash('Sign in to post a task');
      return;
    }
    // An emergency task is always at a place, so a first-time poster reads the safety card first, as on the other post screens.
    if (!safetySeen && (await needsSafetyCard(userId))) {
      setSafetyOpen(true);
      return;
    }
    setBusy(true);
    try {
      const due = new Date(Date.now() + NOW_MINUTES * 60000);
      const task = await createTask({
        posterId: userId,
        pillar: draft.pillar,
        title: draft.title,
        description: draft.description,
        benchmarkMinor: price * 100,
        timeLimitMinutes: NOW_MINUTES,
        flag: 'emergency',
        kind: 'request',
        category: draft.category,
        skills: [],
        difficulty: 'medium',
        assignmentMode: 'bids',
        dueAt: due.toISOString(),
        locLabel: place.label,
        locArea: areaOfPlace(place) ?? null,
        locLat: place.lat,
        locLng: place.lng,
      });
      onClose();
      celebrate('Emergency task posted');
      reset('myTasks');
      go('taskManage', { taskId: task.id, posted: true });
    } catch (e) {
      if (isNeedsAccount(e)) return;
      flash(e instanceof Error ? e.message : 'Could not post your task');
    } finally {
      setBusy(false);
    }
  };
  postRef.current = () => post();

  const onPick = (p: PickedPlace) => {
    if (p.lat != null && p.lng != null) setPlace({ label: p.label, area: areaOfPlace(p) ?? '', lat: p.lat, lng: p.lng });
    setPickPlace(false);
  };

  const stepper = (label: string, sign: '−' | '+', dir: 1 | -1) => (
    <Pressable
      onPress={() => setPrice((p) => stepNowPrice(p, dir, MAX_PRICE_INR))}
      accessibilityRole="button"
      accessibilityLabel={label}
      style={({ pressed }) => ({
        width: 44,
        height: 44,
        borderRadius: 22,
        borderWidth: 1,
        borderColor: t.colors.line,
        backgroundColor: t.colors.surface,
        alignItems: 'center',
        justifyContent: 'center',
        transform: [{ scale: pressed ? 0.94 : 1 }],
      })}
    >
      <RNText style={tx('700', 22, t.colors.ink)}>{sign}</RNText>
    </Pressable>
  );

  const whereText = place ? (roughPlace(place.label) ?? place.label) : 'Not set yet';

  return (
    <>
      <BottomSheet
        visible={visible}
        onClose={onClose}
        maxHeight="94%"
        footer={
          <View style={{ gap: 8 }}>
            <Pressy
              onPress={() => void post()}
              disabled={busy}
              label="Post emergency"
              style={{ height: 58, borderRadius: 18, backgroundColor: t.colors.nowFill, alignItems: 'center', justifyContent: 'center', opacity: busy ? 0.7 : 1 }}
            >
              <RNText style={tx('800', 17, t.colors.onNow)}>{busy ? 'Posting…' : 'Post emergency'}</RNText>
            </Pressy>
            <RNText style={tx('400', 12, t.colors.muted, { textAlign: 'center' })}>Your task shows in red on the map and in the list. {cancelCostLine(cancelPct)}</RNText>
          </View>
        }
      >
        <View style={{ gap: 16 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
            <View style={{ width: 36, height: 36, borderRadius: 18, backgroundColor: t.colors.nowFill, alignItems: 'center', justifyContent: 'center' }}>
              <Icon name="siren" size={18} color={t.colors.onNow} />
            </View>
            <RNText accessibilityRole="header" style={tx('800', 22, t.colors.ink, { letterSpacing: -0.5, flex: 1 })}>
              What is the emergency?
            </RNText>
          </View>

          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10 }}>
            {NOW_CHOICES.map((c) => {
              const on = choice === c.key;
              return (
                <Pressable
                  key={c.key}
                  onPress={() => {
                    setChoice(c.key);
                    setNotEmergency(false);
                  }}
                  accessibilityRole="button"
                  accessibilityLabel={c.label}
                  accessibilityState={{ selected: on }}
                  style={({ pressed }) => ({
                    width: '48%',
                    flexGrow: 1,
                    minHeight: 48,
                    paddingHorizontal: 8,
                    borderRadius: 14,
                    borderWidth: on ? 2 : 1,
                    borderColor: on ? t.colors.nowDeep : t.colors.line,
                    backgroundColor: on ? t.colors.nowSoft : t.colors.surface,
                    alignItems: 'center',
                    justifyContent: 'center',
                    transform: [{ scale: pressed ? 0.97 : 1 }],
                  })}
                >
                  <RNText style={tx(on ? '800' : '700', 14, on ? t.colors.nowDeep : t.colors.ink, { textAlign: 'center' })}>{c.label}</RNText>
                </Pressable>
              );
            })}
          </View>

          <View style={{ gap: 6 }}>
            <RNText style={tx('700', 13, t.colors.text)}>{choice === 'other' ? 'Say what you need' : 'Add one line (optional)'}</RNText>
            <TextInput
              value={line}
              onChangeText={(v) => {
                setLine(v);
                setNotEmergency(false);
              }}
              maxLength={NOW_LINE_MAX}
              placeholder="Where exactly, what happened"
              placeholderTextColor={t.colors.muted}
              accessibilityLabel="Add one line about what you need"
              style={{
                height: 50,
                borderRadius: 14,
                borderWidth: 1,
                borderColor: t.colors.line,
                backgroundColor: t.colors.bg,
                paddingHorizontal: 14,
                fontFamily: tx('400', 14, t.colors.ink).fontFamily,
                fontSize: 14,
                color: t.colors.ink,
              }}
            />
          </View>

          {notEmergency ? (
            <View
              accessibilityLiveRegion="polite"
              style={{ gap: 10, padding: 14, borderRadius: 14, borderWidth: 1, borderColor: t.colors.signal, backgroundColor: t.colors.signalSoft }}
            >
              <RNText style={tx('700', 13, t.colors.signalDeep, { lineHeight: 18 })}>
                This does not read like an emergency. Emergency is only for things that cannot wait, like a puncture, a lock-out or urgent medicine.
              </RNText>
              <Pressable
                onPress={() => {
                  const prompt = line.trim();
                  onClose();
                  go('aiPost', { prompt });
                }}
                accessibilityRole="button"
                accessibilityLabel="Post it as a normal task"
                style={({ pressed }) => ({
                  minHeight: 44,
                  borderRadius: 12,
                  borderWidth: 1.5,
                  borderColor: t.colors.signalDeep,
                  alignItems: 'center',
                  justifyContent: 'center',
                  paddingHorizontal: 14,
                  transform: [{ scale: pressed ? 0.97 : 1 }],
                })}
              >
                <RNText style={tx('800', 14, t.colors.signalDeep)}>Post it as a normal task</RNText>
              </Pressable>
            </View>
          ) : null}

          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 14, paddingVertical: 8, borderRadius: 14, borderWidth: 1, borderColor: t.colors.line, backgroundColor: t.colors.surface }}>
            <Icon name="pin" size={22} color={t.colors.accentDeep} />
            <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
              <RNText style={tx('600', 12, t.colors.muted)}>Where</RNText>
              <RNText style={tx('700', 14, t.colors.ink)} numberOfLines={1}>
                {whereText}
              </RNText>
            </View>
            <Pressable
              onPress={() => setPickPlace(true)}
              accessibilityRole="button"
              accessibilityLabel="Change where"
              style={{ minHeight: 44, minWidth: 44, justifyContent: 'center', alignItems: 'flex-end' }}
            >
              <RNText style={tx('700', 13, t.colors.accentDeep)}>{place ? 'Change' : 'Set'}</RNText>
            </Pressable>
          </View>

          <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
            <View style={{ flex: 1, gap: 2 }}>
              <RNText style={tx('700', 13, t.colors.text)}>Your price</RNText>
              <RNText style={tx('400', 12, t.colors.muted)}>You decide. You can raise it later.</RNText>
            </View>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
              {stepper('Lower the price', '−', -1)}
              <RNText style={tx('800', 30, t.colors.ink, { letterSpacing: -0.8, fontVariant: ['tabular-nums'] })}>{rupees(price)}</RNText>
              {stepper('Raise the price', '+', 1)}
            </View>
          </View>

          <RNText style={tx('400', 12, t.colors.muted)}>In danger or badly hurt? Call 112 first.</RNText>
        </View>
      </BottomSheet>
      <SafetyCardSheet
        visible={safetyOpen}
        doneLabel="Got it, post my task"
        onClose={() => setSafetyOpen(false)}
        onDone={() => {
          setSafetyOpen(false);
          if (userId) void markSafetyCardSeen(userId);
          void post(true);
        }}
      />
      <LocationSheet visible={pickPlace} onCancel={() => setPickPlace(false)} onPick={onPick} askForDetails />
    </>
  );
}
