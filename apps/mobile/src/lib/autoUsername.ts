/**
 * The username a guest's account gets when they post from the sign-in sheet (review A2, 3 Dec 2026): picked for
 * them, so posting needs no extra screen, and changeable any time in Account. From the account's own name when it has
 * a real one ("Asha Rao" gives asha_4821), else "neighbour_4821". Never from the phone number. Pure, so it is
 * unit-tested; the sheet (components/GuestPostSheet) checks it is free and saves it.
 */

/** Matches the database rule (migration 048): 3 to 20 of a-z, 0-9 and _. */
const FORMAT = /^[a-z0-9_]{3,20}$/;

/** The first word of a real name, as username letters; null when nothing usable is left. */
export function usernameBase(realName: string | null | undefined): string | null {
  const first = (realName ?? '').trim().split(/\s+/)[0] ?? '';
  const letters = first
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z]/g, '')
    .slice(0, 14);
  return letters.length >= 3 ? letters : null;
}

/** One candidate: the base, an underscore and four digits from `random` (0 to 1). */
export function autoUsername(realName: string | null | undefined, random: () => number = Math.random): string {
  const base = usernameBase(realName) ?? 'neighbour';
  const digits = String(1000 + Math.floor(random() * 9000)).slice(0, 4);
  const u = `${base}_${digits}`;
  return FORMAT.test(u) ? u : `neighbour_${digits}`;
}
