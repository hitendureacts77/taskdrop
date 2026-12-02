/**
 * The count-up of the money figures (CountUp): where the number is after `elapsed` ms. Waits `delay` ms, then eases
 * out over `duration` ms and lands exactly on `to`. `quint` slows down longer at the end, so the last digits settle
 * gently instead of ticking. Pure, tested in Node (countEase.test.ts).
 */
export type CountEase = 'cubic' | 'quint';

export function easeOut(p: number, ease: CountEase = 'cubic'): number {
  const c = Math.min(1, Math.max(0, p));
  return 1 - Math.pow(1 - c, ease === 'quint' ? 5 : 3);
}

export function countUpAt(from: number, to: number, elapsed: number, duration: number, delay = 0, ease: CountEase = 'cubic'): number {
  if (duration <= 0) return to;
  const p = (elapsed - delay) / duration;
  if (p >= 1) return to;
  if (p <= 0) return from;
  return Math.round(from + (to - from) * easeOut(p, ease));
}
