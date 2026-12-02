/** Poster and worker reputations never mix: a review is shown only on the side it was written about. */
export type RoleName = 'poster' | 'worker' | 'admin';

/** Keeps the rows written about `role` (rows with no about_role are kept: the server already filtered them). */
export function reviewsForRole<T extends { about_role?: string | null }>(rows: readonly T[], role: RoleName): T[] {
  return rows.filter((r) => !r.about_role || r.about_role === role);
}

/** A loaded list remembers the side it was fetched for; the other side's list is never shown in its place. */
export type RoleList<T> = { role: RoleName; rows: T[] } | null;

export function visibleForRole<T>(held: RoleList<T>, role: RoleName): T[] | null {
  return held && held.role === role ? held.rows : null;
}
