import { useCallback, useEffect, useState } from 'react';
import { View, Text as RNText, Pressable, Switch } from 'react-native';
import { Screen, cardSurface } from '../components/ui';
import { Icon } from '../components/Icon';
import { BottomSheet, LoadFailed, PrimaryButton, Shimmer, TopBar } from '../components/kit';
import { tx } from '../components/primitives';
import { ShowMore, useShowMore } from '../components/ShowMore';
import { useTheme, PersonTheme } from '../providers/ThemeProvider';
import { useNav } from '../providers/NavProvider';
import { useMode } from '../providers/ModeProvider';
import { useActions } from '../providers/AppStateProvider';
import { PromotePicker } from '../components/PromotePicker';
import { listPromotions, promotionResults, setPromoAlerts, type Promotion, type PromotionResults } from '../data/api';
import { messageOf, reportError } from '../lib/errors';
import { moneyText, promoState, type PromoState } from '../lib/promoteText';

/** What a row says about itself before (or without) its results: waiting, live or ended. */
function stateOf(p: Promotion, r: PromotionResults | undefined): PromoState {
  if (r) return promoState(r);
  return p.status === 'pending' ? 'waiting' : p.status === 'active' ? 'live' : 'ended';
}

const STATE_WORDS: Record<PromoState, string> = {
  waiting: 'WAITING FOR PAYMENT',
  empty: 'LIVE',
  live: 'LIVE',
  paused: 'PAUSED TODAY',
  ended: 'ENDED',
};

/**
 * The one Promotions screen (owner, 5 Dec 2026): a short header with "Promote an existing task" (a picker that
 * opens the task at its Promote my task card) and "How promoting works" (a walkthrough), then every promotion the
 * person has bought, current and past (tap one to open its results). Tasks are not listed here.
 */
export function PromotionsScreen() {
  const t = useTheme();
  const promoList = useShowMore(5, 5);
  const { back, go } = useNav();
  const { mode } = useMode();
  const { flash } = useActions();
  const [rows, setRows] = useState<Promotion[] | null>(null);
  const [results, setResults] = useState<Record<string, PromotionResults>>({});
  const [failed, setFailed] = useState(false);
  // No getter for this switch yet, so it starts on (the default) and shows what was last set here.
  const [alertsOn, setAlertsOn] = useState(true);
  const [picking, setPicking] = useState(false);
  const [guide, setGuide] = useState(false);

  const load = useCallback(async () => {
    setFailed(false);
    try {
      const list = await listPromotions();
      setRows(list);
      // The top-show counts and "paused today" come from each one's results; they fill in as they arrive.
      for (const p of list) {
        if (p.status === 'pending') continue;
        void promotionResults(p.id)
          .then((r) => setResults((cur) => ({ ...cur, [p.id]: r })))
          .catch((e) => reportError(e, 'promotions-row'));
      }
    } catch (e) {
      reportError(e, 'promotions');
      setFailed(true);
    }
  }, []);
  useEffect(() => {
    void load();
  }, [load]);

  const toggleAlerts = async (on: boolean) => {
    setAlertsOn(on);
    try {
      await setPromoAlerts(on);
    } catch (e) {
      setAlertsOn(!on);
      flash(messageOf(e, 'Could not change that'));
    }
  };

  const sorted = [...(rows ?? [])].sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime());
  const worker = mode === 'worker';

  return (
    <Screen scroll padded={false} onRefresh={() => void load()}>
      <TopBar title="Promotions" onBack={back} />
      <View style={{ paddingHorizontal: 20, paddingBottom: 30 }}>
        <PersonTheme role={worker ? 'worker' : 'poster'}>
          <View style={{ ...cardSurface(t, 18), padding: 16, marginTop: 14 }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
              <Icon name="trending" size={16} color={t.colors.accentDeep} />
              <RNText style={tx('800', 15, t.colors.ink, { flex: 1 })}>{worker ? 'Promote a service' : 'Promote a task'}</RNText>
            </View>
            <RNText style={tx('400', 13, t.colors.muted, { marginTop: 6, lineHeight: 19 })}>
              {worker ? 'Show your service to more customers.' : 'Show it to more workers.'}
            </RNText>
            <View style={{ gap: 8, marginTop: 14 }}>
              <PrimaryButton label={worker ? 'Promote an existing service' : 'Promote an existing task'} onPress={() => setPicking(true)} />
              <PrimaryButton label="How promoting works" tone="quiet" onPress={() => setGuide(true)} />
            </View>
          </View>
        </PersonTheme>

        <View style={{ marginTop: 14 }}>{sectionLabel(t, 'YOUR PROMOTIONS')}</View>
        {failed && !rows ? (
          <LoadFailed title="Couldn’t load your promotions" onRetry={() => void load()} />
        ) : !rows ? (
          <View style={{ gap: 12, marginTop: 16 }}>
            <Shimmer height={64} />
            <Shimmer height={64} />
          </View>
        ) : sorted.length === 0 ? (
          <RNText style={tx('400', 13, t.colors.muted, { lineHeight: 19 })}>
            {worker ? 'You have not promoted a service yet. ' : 'You have not promoted a task yet. '}A promotion you start shows up here with how it did.
          </RNText>
        ) : (
          <>
            {sorted.slice(0, promoList.count).map((p) => (
              <PromotionRow key={p.id} p={p} r={results[p.id]} onOpen={() => go('promote', { taskId: p.task_id, results: true })} />
            ))}
            {sorted.length > 5 ? (
              <ShowMore
                shown={Math.min(promoList.count, sorted.length)}
                total={sorted.length}
                step={5}
                onMore={promoList.more}
                onLess={promoList.count > 5 ? promoList.less : undefined}
              />
            ) : null}
          </>
        )}

        {worker ? (
          <View style={{ ...cardSurface(t, 16), padding: 14, marginTop: 16, flexDirection: 'row', alignItems: 'center', gap: 12 }}>
            <View style={{ flex: 1 }}>
              <RNText style={tx('700', 14, t.colors.ink)}>Promoted task alerts</RNText>
              <RNText style={tx('400', 12, t.colors.muted, { marginTop: 3, lineHeight: 17 })}>
                Alerts when someone promotes a task near you. At most 3 a day, never at night.
              </RNText>
            </View>
            <Switch
              value={alertsOn}
              onValueChange={(v) => void toggleAlerts(v)}
              trackColor={{ true: t.colors.accent, false: t.colors.line }}
              thumbColor={t.colors.surface}
              accessibilityLabel="Promoted task alerts"
            />
          </View>
        ) : null}
      </View>
      <BottomSheet
        visible={picking}
        onClose={() => setPicking(false)}
        title={worker ? 'Which service?' : 'Which task?'}
        subtitle={worker ? 'Pick one of your open services.' : 'Pick one of your open tasks. It opens at Promote my task.'}
      >
        <PersonTheme role={worker ? 'worker' : 'poster'}>
          <PromotePicker
            kind={worker ? 'service' : 'request'}
            onPick={(p) => {
              setPicking(false);
              go(worker ? 'promote' : 'taskManage', worker ? { taskId: p.id } : { taskId: p.id, focus: 'promote' });
            }}
            onPost={() => {
              setPicking(false);
              go(worker ? 'listing' : 'aiPost');
            }}
          />
        </PersonTheme>
      </BottomSheet>
      <BottomSheet visible={guide} onClose={() => setGuide(false)} title="How promoting works">
        <PersonTheme role={worker ? 'worker' : 'poster'}>
          <View style={{ gap: 14, paddingBottom: 6 }}>
            {(worker ? SERVICE_STEPS : TASK_STEPS).map((step, i) => (
              <View key={step.title} style={{ flexDirection: 'row', gap: 12 }}>
                <View style={{ width: 28, height: 28, borderRadius: 14, backgroundColor: t.colors.accentSoft, alignItems: 'center', justifyContent: 'center' }}>
                  <RNText style={tx('800', 13, t.colors.accentDeep)}>{i + 1}</RNText>
                </View>
                <View style={{ flex: 1 }}>
                  <RNText style={tx('700', 14, t.colors.ink)}>{step.title}</RNText>
                  <RNText style={tx('400', 13, t.colors.muted, { marginTop: 2, lineHeight: 19 })}>{step.body}</RNText>
                </View>
              </View>
            ))}
            <PrimaryButton
              label={worker ? 'Pick a service' : 'Pick a task'}
              onPress={() => {
                setGuide(false);
                setPicking(true);
              }}
            />
          </View>
        </PersonTheme>
      </BottomSheet>
    </Screen>
  );
}

const TASK_STEPS = [
  { title: 'Open your task', body: 'Go to My tasks and open a task that is still open.' },
  { title: 'Tap Promote my task', body: 'It is on the task page, below the activity.' },
  { title: 'Choose a budget and how long', body: 'You pay once. It stops when the budget or the days run out.' },
  { title: 'See results here', body: 'Your promotion shows on this page with how many workers it reached.' },
];
const SERVICE_STEPS = [
  { title: 'Open your service', body: 'Go to your services and open one that is live.' },
  { title: 'Tap Promote', body: 'Choose the service you want to show to more customers.' },
  { title: 'Choose a budget and how long', body: 'You pay once. It stops when the budget or the days run out.' },
  { title: 'See results here', body: 'Your promotion shows on this page with how many customers it reached.' },
];

function sectionLabel(t: ReturnType<typeof useTheme>, text: string) {
  return <RNText style={tx('800', 11, t.colors.muted, { letterSpacing: 1.3, marginTop: 14, marginBottom: 10 })}>{text}</RNText>;
}

/** Tasks in jade and services in blue, so a person who does both can tell them apart. */
function PromotionRow({ p, r, onOpen }: { p: Promotion; r: PromotionResults | undefined; onOpen: () => void }) {
  const service = p.task?.kind === 'service';
  return (
    <PersonTheme role={service ? 'worker' : 'poster'}>
      <RowBody p={p} r={r} service={service} onOpen={onOpen} />
    </PersonTheme>
  );
}

function RowBody({ p, r, service, onOpen }: { p: Promotion; r: PromotionResults | undefined; service: boolean; onOpen: () => void }) {
  const t = useTheme();
  const state = stateOf(p, r);
  const spent = r?.spentMinor ?? p.spent_minor ?? 0;
  const running = state === 'live' || state === 'empty' || state === 'paused';
  // A hired task is not shown as promoted; if it opens again before the days are over, it is shown again (333).
  const hired = running && p.task != null && p.task.status !== 'OPEN';
  const word = hired ? 'NOT SHOWN WHILE HIRED' : STATE_WORDS[state];
  const parts = [
    service ? 'Service' : 'Task',
    running ? `${moneyText(spent)} of ${moneyText(p.amount_minor)}` : `${moneyText(spent)} spent`,
    r ? `${r.topShows.toLocaleString('en-IN')} top shows` : '',
  ].filter(Boolean);
  const bg = state === 'paused' || hired ? t.colors.goldSoft : state === 'ended' || state === 'waiting' ? t.colors.surface2 : t.colors.accentSoft;
  const fg = state === 'paused' || hired ? t.colors.goldInk : state === 'ended' || state === 'waiting' ? t.colors.muted : t.colors.accentDeep;
  return (
    <Pressable
      onPress={onOpen}
      accessibilityRole="button"
      accessibilityLabel={`${p.task?.title ?? 'Your post'}, ${word.toLowerCase()}`}
      style={({ pressed }) => ({
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: 10,
        paddingVertical: 12,
        borderBottomWidth: 1,
        borderBottomColor: t.colors.line,
        opacity: pressed ? 0.7 : 1,
      })}
    >
      <View style={{ flex: 1, minWidth: 0 }}>
        <RNText style={tx('700', 14, t.colors.ink)} numberOfLines={1}>
          {p.task?.title ?? 'Your post'}
        </RNText>
        <RNText style={tx('400', 12, t.colors.muted, { marginTop: 2 })} numberOfLines={1}>
          {parts.join(' · ')}
        </RNText>
      </View>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5, backgroundColor: bg, borderRadius: 999, paddingHorizontal: 9, paddingVertical: 4 }}>
        {state === 'ended' || state === 'waiting' ? null : <View style={{ width: 6, height: 6, borderRadius: 3, backgroundColor: fg }} />}
        <RNText style={tx('800', 10, fg, { letterSpacing: 1.1 })}>{word}</RNText>
      </View>
    </Pressable>
  );
}
