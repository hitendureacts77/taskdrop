/**
 * A name the server or an old sign-in made up, not one the person chose: a phone number's digits ("p9198..."),
 * "Tasker 0077" (old phone sign-ups), an email, "New user", or the guest quick finish's "Neighbour asha" (neighbourName
 * below). Forms never offer these as the person's name.
 */
export function isPlaceholderName(name: string | null | undefined): boolean {
  const n = (name ?? '').trim();
  if (!n) return true;
  return /^p\d{10}$/.test(n) || /^tasker \d{4}$/i.test(n) || n.includes('@') || n === 'New user' || NEIGHBOUR.test(n);
}

/** Exactly what neighbourName makes: a capital N, then a lowercase handle part. "Neighbour Joe" is a real name. */
const NEIGHBOUR = /^Neighbour( [a-z0-9]{1,20})?$/;

/**
 * The name the guest's quick finish gives an account that only has a made-up one: "Neighbour" and the username up to
 * its first _ or . (a leading one is passed over). From the username, never the phone; at most 40 characters.
 */
export function neighbourName(username: string): string {
  const part = username.split(/[_.]/).find(Boolean) ?? '';
  return `Neighbour ${part}`.trim().slice(0, 40);
}
