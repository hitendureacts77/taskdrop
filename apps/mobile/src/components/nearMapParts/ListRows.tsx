import { View, Text as RNText, Pressable } from 'react-native';
import { useTheme } from '../../providers/ThemeProvider';
import type { NearbyWorker } from '../../data/extras';
import { presenceOf } from '../../lib/presence';
import { areaName, farText, firstName, offerOf, taskIcon } from '../mapPins';
import { type MapTone } from '../JobsMap';
import { TopUpBadge } from '../TopUpBadge';
import { NowBadge } from '../NowParts';
import { isNowTask } from '../../lib/nowTask';
import { Icon } from '../Icon';
import { rupees } from '../kit';
import { tx } from '../primitives';
import { unitLine } from '../../lib/priceUnit';
import { PromotedPill } from '../PromotedPill';
import { isOnlyOnTaskDrop } from '../../lib/onlyOnTaskDrop';
import { OnlyOnTaskDropPill } from '../OnlyOnTaskDropPill';
import { type MapJob, ROW_H, useTone } from './shared';

function IconTile({ name, tone, size = 40 }: { name: React.ComponentProps<typeof Icon>['name']; tone: MapTone; size?: number }) {
  const c = useTone(tone);
  return (
    <View style={{ width: size, height: size, borderRadius: 12, backgroundColor: c.soft, alignItems: 'center', justifyContent: 'center' }}>
      <Icon name={name} size={18} color={c.ink} />
    </View>
  );
}

export function JustPosted({ tone }: { tone: MapTone }) {
  const c = useTone(tone);
  return (
    <View style={{ paddingHorizontal: 7, paddingVertical: 2, borderRadius: 999, backgroundColor: c.soft }}>
      <RNText style={tx('800', 10, c.ink)}>Just posted</RNText>
    </View>
  );
}

/** "Madhapur · under 1 km · by Ravi", or "From home · by Ravi". */
export function jobMeta(j: MapJob): string {
  const by = j.poster ? ` · by ${firstName(j.poster.display_name || j.poster.username)}` : '';
  return j.remote ? `From home${by}` : `${areaName(j.loc_label)} · ${farText(j.km)}${by}`;
}

/** One job in the list. The picked one is outlined; tapping a row flies the map to it. */
export function JobRow({ job: j, on, onPress }: { job: MapJob; on: boolean; onPress: () => void }) {
  const t = useTheme();
  const c = useTone('jobs');
  const price = rupees(j.benchmark_minor / 100);
  // An emergency task: a red card, white text, the EMERGENCY badge (docs/design/now-button).
  const now = isNowTask(j);
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityState={{ selected: on }}
      accessibilityLabel={`${now ? 'Needs help now. ' : ''}${j.title}, ${price}, ${jobMeta(j)}${j.fresh ? ', just posted' : ''}`}
      style={({ pressed }) => ({
        height: ROW_H,
        flexDirection: 'row',
        alignItems: 'center',
        gap: 12,
        paddingHorizontal: 10,
        borderRadius: 16,
        borderWidth: 1.5,
        borderColor: now ? (on ? t.colors.onNow : t.colors.nowFill) : on ? c.hue : 'transparent',
        backgroundColor: now ? t.colors.nowFill : on ? c.soft : pressed ? t.colors.surface2 : 'transparent',
      })}
    >
      {/* The Earn list keeps the Earn blue for every job, remote ones too (owner rule: never the Hire jade here). */}
      {now ? (
        <View style={{ width: 40, height: 40, borderRadius: 12, backgroundColor: t.colors.onNow, alignItems: 'center', justifyContent: 'center' }}>
          <Icon name="siren" size={22} color={t.colors.nowDeep} />
        </View>
      ) : (
        <IconTile name={j.remote ? 'home' : taskIcon(j)} tone="jobs" />
      )}
      <View style={{ flex: 1, minWidth: 0, gap: 3 }}>
        <RNText style={tx('700', 13.5, now ? t.colors.onNow : t.colors.ink)} numberOfLines={1}>
          {j.title}
        </RNText>
        {/* Unique, option 2: the badge sits on the meta line so the row keeps its fixed height. */}
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, minWidth: 0 }}>
          {isOnlyOnTaskDrop(j) ? <OnlyOnTaskDropPill compact /> : null}
          <RNText style={tx('600', 11.5, now ? t.colors.onNowSoft : t.colors.muted, { flexShrink: 1 })} numberOfLines={1}>
            {jobMeta(j)}
          </RNText>
        </View>
      </View>
      <View style={{ alignItems: 'flex-end', gap: 3 }}>
        <RNText style={tx('800', 15, now ? t.colors.onNow : t.colors.ink, { fontVariant: ['tabular-nums'] })}>{price}</RNText>
        {unitLine(j) ? <RNText style={tx('600', 11, now ? t.colors.onNowSoft : t.colors.muted, { fontVariant: ['tabular-nums'] })} numberOfLines={1}>{unitLine(j)}</RNText> : null}
        {now ? <NowBadge /> : j.fresh ? <JustPosted tone="jobs" /> : <TopUpBadge pct={j.topup_pct} compact />}
      </View>
    </Pressable>
  );
}

export type MapArea = { name: string; top: MapJob; count: number; km: number };

/** One area in "Best-paying areas": its biggest offer against the best one, and how many tasks. */
export function AreaRow({ area: a, best, first, onPress }: { area: MapArea; best: number; first: boolean; onPress: () => void }) {
  const t = useTheme();
  const c = useTone('jobs');
  const price = rupees(a.top.benchmark_minor / 100);
  const tasks = `${a.count} ${a.count === 1 ? 'task' : 'tasks'}`;
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={`${a.name}, biggest offer ${price}, ${tasks}, ${farText(a.km)}`}
      style={({ pressed }) => ({ height: ROW_H, flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 10, borderRadius: 16, backgroundColor: pressed ? t.colors.surface2 : 'transparent' })}
    >
      
      <View style={{ flex: 1, minWidth: 0, gap: 6 }}>
        <View style={{ flexDirection: 'row', alignItems: 'baseline', gap: 8 }}>
          <RNText style={tx('700', 13.5, t.colors.ink, { flexShrink: 1 })} numberOfLines={1}>
            {a.name}
          </RNText>
          <RNText style={tx('600', 11.5, t.colors.muted)} numberOfLines={1}>
            {tasks} · {farText(a.km)}
          </RNText>
        </View>
        <View style={{ height: 8, borderRadius: 4, backgroundColor: t.colors.line, overflow: "hidden" }}>
          <View style={{ width: `${Math.round((100 * a.top.benchmark_minor) / (best || 1))}%`, height: 8, borderRadius: 4, backgroundColor: first ? c.hue : t.colors.muted }} />
        </View>
      </View>
      <RNText style={tx('800', 15, t.colors.ink, { fontVariant: ['tabular-nums'] })}>{price}</RNText>
    </Pressable>
  );
}

/** One helper in the list: what they offer and their area, never a name (plan D13). */
export function HelperRow({ worker: w, now, on, onPress, promoted = false }: { worker: NearbyWorker; now: number; on: boolean; onPress: () => void; promoted?: boolean }) {
  const t = useTheme();
  const c = useTone('people');
  const o = offerOf(w);
  const live = presenceOf(w.last_seen_at, now).online;
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityState={{ selected: on }}
      accessibilityLabel={`${promoted ? 'Promoted. ' : ''}${o.what}${o.price ? `, from ${o.price}` : o.listed ? ', ask for a price' : ''}${live ? ', active now' : ''}, ${areaName(w.loc_label)} area`}
      style={({ pressed }) => ({
        height: ROW_H,
        flexDirection: 'row',
        alignItems: 'center',
        gap: 12,
        paddingHorizontal: 10,
        borderRadius: 16,
        borderWidth: 1.5,
        borderColor: on || promoted ? c.hue : 'transparent',
        backgroundColor: on ? c.soft : pressed ? t.colors.surface2 : 'transparent',
      })}
    >
      <IconTile name={o.icon} tone="people" />
      <View style={{ flex: 1, minWidth: 0, gap: 3 }}>
        {/* The service leads; its price, when set, is a quiet second line (owner, 1 Dec 2026). */}
        <RNText style={tx('800', 14.5, t.colors.ink)} numberOfLines={1}>
          {o.what}
          {o.more > 0 ? <RNText style={tx('600', 11.5, t.colors.muted)}>{`  +${o.more} more`}</RNText> : null}
        </RNText>
        <RNText style={tx('600', 11.5, t.colors.muted)} numberOfLines={1}>
          {o.price ? `from ${o.price} · ` : o.listed ? 'Ask for a price · ' : 'Skills only · '}
          {areaName(w.loc_label)} · {farText(w.km)}
        </RNText>
      </View>
      <View style={{ alignItems: 'flex-end', gap: 3 }}>
        {promoted ? <PromotedPill side="hire" /> : null}
        {live ? <RNText style={tx('800', 10, t.colors.online)}>● Active</RNText> : null}
      </View>
    </Pressable>
  );
}
