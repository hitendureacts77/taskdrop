import { useRef } from 'react';
import { PanResponder } from 'react-native';
import { type MapArea, type MapJob } from '../NearMapParts';
import { areaName } from '../mapPins';

/** Open tasks by area for "Best-paying areas": each area's biggest offer, highest first. */
export function bestAreas(jobs: MapJob[]): MapArea[] {
  const by = new Map<string, MapArea>();
  for (const j of jobs) {
    if (j.loc_lat == null) continue;
    const name = areaName(j.loc_label);
    const a = by.get(name);
    if (!a) by.set(name, { name, top: j, count: 1, km: j.km });
    else {
      a.count += 1;
      a.km = Math.min(a.km, j.km);
      if (j.benchmark_minor > a.top.benchmark_minor) a.top = j;
    }
  }
  return [...by.values()].sort((a, b) => b.top.benchmark_minor - a.top.benchmark_minor);
}

/** Swipe a card left or right; the handler is made once, so it reads the latest callbacks through a ref. */
export function useSwipe(onNext: () => void, onPrev: () => void) {
  const latest = useRef({ onNext, onPrev });
  latest.current = { onNext, onPrev };
  return useRef(
    PanResponder.create({
      onMoveShouldSetPanResponder: (_e, g) => Math.abs(g.dx) > 12 && Math.abs(g.dx) > Math.abs(g.dy) * 1.5,
      onPanResponderRelease: (_e, g) => {
        if (g.dx < -60) latest.current.onNext();
        else if (g.dx > 60) latest.current.onPrev();
      },
    }),
  ).current;
}

/** The most common label in a list, with how many share it. */
export function topLabel(labels: string[]): { name: string; n: number } | null {
  const by = new Map<string, { name: string; n: number }>();
  for (const l of labels) {
    const k = l.trim().toLowerCase();
    if (!k) continue;
    const e = by.get(k);
    if (e) e.n += 1;
    else by.set(k, { name: l.trim(), n: 1 });
  }
  return [...by.values()].sort((a, b) => b.n - a.n)[0] ?? null;
}
