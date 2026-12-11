import { useEffect, useState } from 'react';
import { View, Text as RNText, Pressable } from 'react-native';
import { useTheme } from '../../providers/ThemeProvider';
import { useFocusTick, useNav } from '../../providers/NavProvider';
import { useApp } from '../../providers/AppStateProvider';
import { useAuth } from '../../providers/AuthProvider';
import { listMyAssignments, listMyBids } from '../../data/api';
import { workerRows, openRow, type ViewRow } from '../../lib/taskRows';
import { Icon } from '../Icon';
import { tx } from '../primitives';
import { cardSurface } from '../ui';
import { RailCard, RailRow } from './Tiles';

/** The distance choices as one segmented control, for the "Jobs near" card's header. */
export function RadiusSegments({ radii, value, onPick }: { radii: number[]; value: number; onPick: (km: number) => void }) {
  const t = useTheme();
  return (
    <View style={{ flexDirection: 'row', padding: 3, borderRadius: 10, backgroundColor: t.colors.surface2, borderWidth: 1, borderColor: t.colors.line }}>
      {radii.map((km) => {
        const on = value === km;
        return (
          <Pressable
            key={km}
            onPress={() => onPick(km)}
            accessibilityRole="button"
            accessibilityState={{ selected: on }}
            style={{ paddingVertical: 6, paddingHorizontal: 12, borderRadius: 8, backgroundColor: on ? t.colors.surface : 'transparent' }}
          >
            <RNText style={tx(on ? '800' : '600', 12.5, on ? t.colors.accentDeep : t.colors.text)}>{km} km</RNText>
          </Pressable>
        );
      })}
    </View>
  );
}

/**
 * "On the go" (WebEarn rail): the worker's jobs in hand and offers waiting for an answer, from the same reads
 * and labels as My Work (lib/taskRows). Signed-in workers only.
 */
export function OnTheGoCard() {
  const t = useTheme();
  const { go } = useNav();
  const { flash, setOpenTask } = useApp();
  const { userId } = useAuth();
  const tick = useFocusTick();
  const [rows, setRows] = useState<ViewRow[] | null>(null);
  useEffect(() => {
    if (!userId) return;
    let alive = true;
    void Promise.all([listMyAssignments(userId), listMyBids(userId)])
      .then(([assignments, bids]) => {
        if (!alive) return;
        const all = workerRows(assignments, bids);
        // In hand first (bucket 1), then offers still waiting (bucket 2); closed ones stay on My Work.
        setRows([...all.filter((r) => r.bucket === 1), ...all.filter((r) => r.bucket === 2)].slice(0, 4));
      })
      .catch(() => alive && setRows((cur) => cur ?? []));
    return () => {
      alive = false;
    };
  }, [userId, tick]);
  if (!userId) return null;
  return (
    <RailCard title="On the go" link="Open My Work" onLink={() => go('myTasks')}>
      {rows === null ? null : rows.length === 0 ? (
        <RNText style={tx('500', 12.5, t.colors.muted, { paddingHorizontal: 16, paddingVertical: 12 })}>
          Nothing on the go yet. Tasks you apply for show here.
        </RNText>
      ) : (
        rows.map((row, i) => (
          <RailRow
            key={`${row.taskId}-${i}`}
            first={i === 0}
            title={row.title}
            sub={row.meta}
            // A waiting offer opens on My Work, where it can be edited; a job in hand opens like it does there.
            onPress={() => (row.bucket === 2 ? go('myTasks') : openRow(row, { go, flash, setOpenTask }))}
          />
        ))
      )}
    </RailCard>
  );
}

/**
 * "How TaskDrop works for earning" (WebEarn rail): opens the walkthrough on the Earn side (plan 1.19 row N).
 */
export function EarnHowCard() {
  const t = useTheme();
  const { go } = useNav();
  return (
    <View style={[cardSurface(t, 16), { padding: 16, gap: 10 }]}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
        <View style={{ width: 26, height: 26, borderRadius: 999, borderWidth: 1, borderColor: t.colors.line, alignItems: 'center', justifyContent: 'center' }}>
          <Icon name="help" size={14} color={t.colors.accentDeep} />
        </View>
        <RNText accessibilityRole="header" style={tx('800', 14.5, t.colors.ink, { flex: 1 })}>
          How TaskDrop works for earning
        </RNText>
      </View>
      <RNText style={tx('500', 12.5, t.colors.muted, { lineHeight: 18 })}>
        Step by step, from finding a task to getting paid.
      </RNText>
      <Pressable onPress={() => go('intro', { replay: true, side: 'earn' })} accessibilityRole="button" hitSlop={6}>
        <RNText style={tx('700', 13, t.colors.accentDeep)}>See the steps ›</RNText>
      </Pressable>
    </View>
  );
}
