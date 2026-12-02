import type { Task } from '../data/api';
import type { NearbyWorker } from '../data/extras';
import { isFresh } from '../lib/mapMotion';
import { presenceOf } from '../lib/presence';
import { roughPlace } from '../lib/place';
import { isNowTask } from '../lib/nowTask';
import { rupees } from './kit';
import type { JobPin } from './JobsMap';
import type { IconName } from './Icon';
import { categoryLabel, workIcon } from './WorkCard';
import { servicePriceMinor, shortService } from '../lib/serviceWords';

/**
 * The icon for what a task is: what its title says ("tutor" a cap), else its category's icon, or for a task
 * with no known category (a custom skill, an older post) one that fits its kind: products a tag, local checks
 * a pin, everything else a briefcase.
 */
export function taskIcon(task: Pick<Task, 'category' | 'pillar'> & { title?: string | null }): IconName {
  const icon = workIcon(task.title, task.category);
  if (icon !== 'sparkle') return icon;
  return task.pillar === 'procurement' ? 'tag' : task.pillar === 'local_intel' ? 'pin' : 'briefcase';
}

/**
 * A task on the map (task 1.21 row A): what the work is (its service icon) and what it pays (as text and in
 * rupees, so an area can show its biggest offer), its area, and whether it was posted a few minutes ago. Never
 * the poster's name or face, and not the post's title: those show once a worker taps it (the job card).
 * It sits at the task's own place (the one the poster chose for the work, published rounded); a remote task
 * has no place and no pin.
 */
export function jobPin(task: Task, now: number, label?: string): JobPin | null {
  if (task.loc_lat == null || task.loc_lng == null) return null;
  return {
    id: task.id,
    lat: task.loc_lat,
    lng: task.loc_lng,
    // A City Hunt pin says so (D19): the reward goes to whoever finds it.
    label: label ?? (task.hunt_until ? `Hunt ${rupees(task.benchmark_minor / 100)}` : rupees(task.benchmark_minor / 100)),
    amount: task.benchmark_minor / 100,
    fresh: isFresh(task.created_at, now),
    ...(isNowTask(task) ? { now: true } : null),
    area: areaName(task.loc_label),
    what: categoryLabel(task),
    face: { initials: '', live: false, icon: taskIcon(task) },
  };
}

/** "Asha" from "Asha Rao" or "@asha_r". */
export function firstName(name: string | null | undefined): string {
  return (name ?? '').replace(/^@/, '').trim().split(/\s+/)[0] || 'Someone';
}

/** Two letters for a face with no photo. */
export function initialsOf(name: string | null | undefined): string {
  // Letters and digits only, so "Asha (seed poster)" is "AS", not "A(".
  const words = (name ?? '')
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  const two = words.length > 1 ? words[0]![0]! + words[1]![0]! : (words[0] ?? '?').slice(0, 2);
  return two.toUpperCase();
}

/** The skill a helper leads with, as people say it ("deep_cleaning" -> "Deep cleaning"). */
export function mainSkill(skills: string[] | null | undefined): string {
  const first = (skills ?? [])[0];
  if (!first) return 'Helper';
  const words = first.replace(/[_-]+/g, ' ').trim();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

/** "4.8" once someone has a review, otherwise nothing. */
export function ratingOf(w: Pick<NearbyWorker, 'worker_rating_avg' | 'worker_rating_count'>): string | null {
  return w.worker_rating_count > 0 ? Number(w.worker_rating_avg).toFixed(1) : null;
}

/** "₹399", "₹1.2k", "₹25k": short enough for a pin's tag. */
export function shortPrice(minor: number): string {
  const r = Math.round(minor / 100);
  if (r < 1000) return '₹' + r;
  const k = r / 1000;
  return '₹' + (k >= 10 || Number.isInteger(k) ? Math.round(k) : k.toFixed(1)) + 'k';
}

/**
 * What a helper offers: their newest service in a few words ("Maths tutor", owner 1 Dec 2026: the service
 * leads, not the money), its full title, its price when they set one (a price is optional: null means "ask
 * for a price"), and whether they list a service at all (`listed` false: skills only).
 */
export function offerOf(w: NearbyWorker): { what: string; title: string; price: string | null; listed: boolean; icon: IconName; more: number } {
  const s = w.top_service;
  const skill = mainSkill(w.skills);
  if (s) {
    const minor = servicePriceMinor(s.price_minor);
    return {
      what: shortService(s.title, skill),
      title: s.title.trim() || skill,
      price: minor === null ? null : shortPrice(minor),
      listed: true,
      icon: workIcon(s.title, s.category),
      more: Math.max(0, (w.service_count ?? 1) - 1),
    };
  }
  return { what: skill, title: skill, price: null, listed: false, icon: workIcon(skill, null) === 'sparkle' ? 'wrench' : workIcon(skill, null), more: 0 };
}

/**
 * A helper on a poster's map (plan D13): a service icon, what they offer in a few words, and their area. No
 * price on the pin (owner, 1 Dec 2026: a poster scans for services; the price shows once they tap). Never
 * their name, photo or initials: those show only once the poster taps them.
 */
export function personPin(w: NearbyWorker, now: number): JobPin | null {
  if (w.loc_lat == null || w.loc_lng == null) return null;
  const o = offerOf(w);
  return {
    id: w.id,
    lat: w.loc_lat,
    lng: w.loc_lng,
    label: o.what,
    price: null,
    skillOnly: !o.listed,
    more: o.more,
    area: areaName(w.loc_label),
    face: { initials: '', live: presenceOf(w.last_seen_at, now).online, icon: o.icon },
  };
}

/** People with TaskDrop open come first, then nearest. */
export function activeFirst<T extends { last_seen_at: string | null; km: number }>(list: T[], now: number): T[] {
  const live = (w: T) => (presenceOf(w.last_seen_at, now).online ? 0 : 1);
  return [...list].sort((a, b) => live(a) - live(b) || a.km - b.km);
}

/** "Madhapur" from a saved place, never a street. */
export function areaName(label: string | null | undefined): string {
  return (label ? roughPlace(label)?.split(',')[0] : null) || 'Nearby';
}

/** Straight-line distance in km, for "how far from you" once the map searches somewhere else. */
export function kmBetween(a: { lat: number; lng: number }, b: { lat: number; lng: number }): number {
  const rad = Math.PI / 180;
  const dLat = (b.lat - a.lat) * rad;
  const dLng = (b.lng - a.lng) * rad;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLng / 2) ** 2;
  return 12742 * Math.asin(Math.min(1, Math.sqrt(h)));
}

export function farText(km: number): string {
  return km < 1 ? 'under 1 km' : `~${km.toFixed(km < 10 ? 1 : 0)} km`;
}
