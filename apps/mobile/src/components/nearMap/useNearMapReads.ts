import { useEffect, useRef, useState } from 'react';
import { attachPosters } from '../../data/api';
import { remoteTasks, tasksNear, workersNear, type NearbyWorker } from '../../data/extras';
import { activeFirst, kmBetween } from '../mapPins';
import { isFresh } from '../../lib/mapMotion';
import { refreshKey } from '../../lib/mapRefresh';
import type { MapJob } from '../NearMapParts';
import { ITEMS, REMOTE_ITEMS, WIDE_KM, helpersCache, jobsCache, once, type Point } from './shared';

/**
 * What the map has read: the jobs around the place (or the helpers), the from-home jobs, and whether a read is on
 * its way, failed or came back full. Reads again when the search point, the distance, the side or a return to the
 * screen changes (cached for a few minutes, see lib/mapRefresh).
 */
export function useNearMapReads({
  mode,
  kind,
  home,
  radius,
  tick,
  searchAt,
}: {
  mode: 'jobs' | 'people';
  kind: 'jobs' | 'people';
  home: Point | null;
  radius: number;
  tick: number;
  searchAt: Point | null;
}) {
  // From-home jobs: no pin, so they are asked for on their own and only join the list.
  const [remoteJobs, setRemoteJobs] = useState<MapJob[] | null>(null);
  // A search is on its way.
  const [busy, setBusy] = useState(false);
  const [jobs, setJobs] = useState<MapJob[] | null>(null);
  // The read around you within the distance came back full, so its count is "at least" (B170).
  const [nearFull, setNearFull] = useState(false);
  // The last read failed with nothing to show: say so with a retry, not "No jobs within 10 km yet".
  const [failed, setFailed] = useState(false);
  const [retry, setRetry] = useState(0);
  // The focus count the last read ran for: coming back to the tab reads again, past the 5-minute cache, so a
  // job taken or cancelled meanwhile leaves the map.
  const readTick = useRef({ tick, retry });
  const [people, setPeople] = useState<NearbyWorker[] | null>(null);
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    if (!searchAt) return;
    let alive = true;
    const at = Date.now();
    const homeKey = home ? `${home.lat.toFixed(2)},${home.lng.toFixed(2)}` : '-';
    // Distances are always from you, even when the map searched somewhere else.
    const from = (lat: number | null, lng: number | null, km: number) => (home && lat != null && lng != null ? kmBetween(home, { lat, lng }) : km);
    const done = () => alive && setBusy(false);
    // A retry or a return to the tab reads again; otherwise a recent answer for the same place is reused.
    const fresh = readTick.current.tick !== tick || readTick.current.retry !== retry;
    readTick.current = { tick, retry };
    if (mode === 'jobs') {
      const key = refreshKey(`jobs:${homeKey}:${radius}`, searchAt, WIDE_KM);
      const hit = fresh ? undefined : jobsCache.get(key, at);
      if (hit) {
        setNow(at);
        setJobs(hit.rows);
        setNearFull(hit.nearFull);
        setFailed(false);
        setBusy(false);
        return () => {
          alive = false;
        };
      }
      setBusy(true);
      // Posters ride along for the job card a tap opens (the pins themselves never show who posted: task 1.21 row A).
      void once(key, async () => {
        // The country-wide read is the newest 200 anywhere (for zooming out); past that many, an older job a few km
        // away was missing from the list, the cards and the count while the Find work list had it. The read around
        // you within the chosen distance gets a box on the server, so it holds those, and fills the gap.
        const [wide, near] = await Promise.all([
          tasksNear(searchAt, WIDE_KM, ITEMS),
          home ? tasksNear(home, radius, ITEMS) : Promise.resolve([] as Awaited<ReturnType<typeof tasksNear>>),
        ]);
        const seen = new Set(wide.map((x) => x.id));
        const r = [...wide, ...near.filter((x) => !seen.has(x.id))];
        const withPeople = await attachPosters(r);
        return {
          rows: withPeople.map((x, i) => ({ ...x, km: from(x.loc_lat, x.loc_lng, r[i]!.km), fresh: isFresh(x.created_at, at) })),
          nearFull: home ? near.length >= ITEMS : wide.length >= ITEMS,
        };
      })
        .then((res) => {
          jobsCache.set(key, res, Date.now());
          if (alive) {
            setNow(at);
            setJobs(res.rows);
            setNearFull(res.nearFull);
            setFailed(false);
          }
        })
        .catch(() => {
          if (!alive) return;
          setJobs((cur) => cur ?? []);
          setFailed(true);
        })
        .finally(done);
    } else {
      const key = refreshKey(`helpers:${homeKey}`, searchAt, WIDE_KM);
      const hit = fresh ? undefined : helpersCache.get(key, at);
      if (hit) {
        setNow(at);
        setPeople(hit);
        setBusy(false);
        return () => {
          alive = false;
        };
      }
      setBusy(true);
      void once(key, async () => {
        const r = await workersNear(searchAt, WIDE_KM, ITEMS);
        return activeFirst(r.map((w) => ({ ...w, km: from(w.loc_lat, w.loc_lng, w.km) })), at);
      })
        .then((rows) => {
          helpersCache.set(key, rows, Date.now());
          if (alive) {
            setNow(at);
            setPeople(rows);
            setFailed(false);
          }
        })
        .catch(() => {
          if (!alive) return;
          setPeople((cur) => cur ?? []);
          setFailed(true);
        })
        .finally(done);
    }
    return () => {
      alive = false;
    };
    // The point arrives as a fresh object each time; its numbers are what matter. The distance only changes the
    // jobs read (its key); for helpers the same key hits the cache.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [kind, searchAt?.lat, searchAt?.lng, radius, tick, retry]);

  // From-home jobs (Jobs layer): they have no pin, so they join the list and the best offer, never the map.
  useEffect(() => {
    if (mode !== 'jobs') return;
    let alive = true;
    void once('remote', async () => {
      const r = await remoteTasks(REMOTE_ITEMS);
      const at = Date.now();
      return (await attachPosters(r)).map((x) => ({ ...x, km: 0, fresh: isFresh(x.created_at, at), remote: true }));
    })
      .then((rows) => alive && setRemoteJobs(rows))
      .catch(() => alive && setRemoteJobs((cur) => cur ?? []));
    return () => {
      alive = false;
    };
  }, [mode, tick]);

  return { jobs, people, remoteJobs, busy, failed, nearFull, now, retry, setRetry };
}
