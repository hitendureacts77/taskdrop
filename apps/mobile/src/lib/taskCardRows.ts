/**
 * The facts under a task's description, as one list (task 1.34, owner 6 Dec 2026: "the card will be same for both
 * poster and worker"). The poster's page and the worker's page build their rows here so the two cards read the same;
 * the worker never gets the poster-only rows (offers, accepted offer, your payment, assignment).
 * Pure: the caller hands in the words, nothing here reads the clock or the network.
 */

export type CardFact = { label: string; value: string };
export type CardRow = { label: string; value?: string; chips?: string[] };

export type TaskCardInput = {
  viewer: 'poster' | 'worker';
  /** The facts the description text already carries ("Location: …"), so a row never says the same thing twice. */
  descFacts: CardFact[];
  budget: string;
  /** Poster only. null leaves the row out. */
  offers?: string | null;
  acceptedOffer?: string | null;
  payment?: string | null;
  assignment?: string | null;
  /** "Closes by" text; null leaves the row out (the progress card says it). */
  closes: string | null;
  category: string;
  difficulty?: string | null;
  location: string | null;
  /** Worker only: how far the work is, when known. */
  distance?: string | null;
  skills?: string[];
};

export function taskCardTitle(viewer: 'poster' | 'worker'): string {
  return viewer === 'poster' ? 'Your task' : 'The task';
}

export function taskCardRows(i: TaskCardInput): CardRow[] {
  const rows: CardRow[] = [];
  const add = (label: string, value: string | null | undefined) => {
    if (value == null || value === '') return;
    const same = i.descFacts.find((f) => f.label.toLowerCase() === label.toLowerCase());
    if (same && same.value.trim().toLowerCase() === value.trim().toLowerCase()) return;
    rows.push({ label: same ? (label === 'Location' ? 'Address' : `${label} (task)`) : label, value });
  };
  const poster = i.viewer === 'poster';
  if (poster) add('Offers', i.offers);
  add('Budget', i.budget);
  if (poster) {
    add('Accepted offer', i.acceptedOffer);
    add('Your payment', i.payment);
  }
  add('Closes by', i.closes);
  add('Category', i.category);
  if (i.difficulty) add('Difficulty', i.difficulty.charAt(0).toUpperCase() + i.difficulty.slice(1));
  if (poster) add('Assignment', i.assignment);
  add('Location', i.location);
  if (!poster) add('Distance', i.distance);
  if ((i.skills ?? []).length > 0) rows.push({ label: 'Skills required', chips: i.skills });
  return rows;
}

/**
 * Where the work is, as each side may see it. The poster sees what they typed. A worker sees the typed address only
 * when the server gave one (it does so once they are hired), else the rough area, else "Remote / online" for no pin.
 */
export function taskCardLocation(
  viewer: 'poster' | 'worker',
  p: { address?: string | null; locLabel?: string | null; hasPin: boolean; rough: (label: string | null | undefined) => string | null },
): string | null {
  if (viewer === 'poster') return p.address ?? p.locLabel ?? (p.hasPin ? 'Not set' : 'Remote / online');
  return p.address ?? p.rough(p.locLabel) ?? (p.hasPin ? null : 'Remote / online');
}
