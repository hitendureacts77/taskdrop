/**
 * Why "Mark work done" cannot be pressed yet (B11), or null when it can: the one rule behind both the greyed
 * button and the line under it. No React Native imports, so this can be tested from Node.
 */
export function proofStillNeeded(x: {
  wantPhotos: boolean;
  liveAnswer: boolean;
  files: readonly { kind: string; label?: string | null }[];
  summary: string;
  uploading: boolean;
}): string | null {
  if (x.uploading) return 'Wait for the upload to finish.';
  const need: string[] = [];
  if (x.wantPhotos && !x.files.some((f) => f.label === 'before')) need.push('the before photo');
  if (x.wantPhotos && !x.files.some((f) => f.label === 'after')) need.push('the after photo');
  if (x.liveAnswer && !x.files.some((f) => f.kind === 'image')) need.push('a live photo');
  if (x.summary.trim().length < 10) need.push('at least 10 characters about what you did');
  if (need.length === 0) return null;
  const list = need.length === 1 ? need[0] : `${need.slice(0, -1).join(', ')} and ${need[need.length - 1]}`;
  return `Still needed: ${list}.`;
}

/** What the server says (migration 310) and the app shows when a resend after "Ask for changes" has nothing new. */
export const NEW_PROOF_NEEDED = 'Add a new photo or note showing the changes';

type SentProof = { summary: string; files: readonly { path: string }[]; created_at: string };

/**
 * The proof sent up to the poster's last "Ask for changes": the job's history. With no time known, every proof
 * loaded counts as earlier.
 */
export function proofsBefore<T extends SentProof>(proofs: readonly T[], revisionRequestedAt: string | null | undefined): T[] {
  if (!revisionRequestedAt) return [...proofs];
  const at = new Date(revisionRequestedAt).getTime();
  return proofs.filter((p) => new Date(p.created_at).getTime() <= at);
}

/**
 * After "Ask for changes", Mark done needs something new: a file no earlier proof had, or words different from
 * every earlier proof. NEW_PROOF_NEEDED when the form holds nothing new, else null. The same rule as
 * public.mark_work_done (migration 310); the server decides, this only greys the button and says why.
 */
export function newProofNeeded(x: {
  status: string | null | undefined;
  revisionRequestedAt: string | null | undefined;
  proofs: readonly SentProof[];
  summary: string;
  files: readonly { path: string }[];
}): string | null {
  if (x.status !== 'REVISION_REQUESTED') return null;
  const earlier = proofsBefore(x.proofs, x.revisionRequestedAt);
  if (earlier.length === 0) return null;
  const seen = new Set(earlier.flatMap((p) => p.files.map((f) => f.path)));
  if (x.files.some((f) => !seen.has(f.path))) return null;
  const words = x.summary.trim();
  if (words && !earlier.some((p) => p.summary.trim() === words)) return null;
  return NEW_PROOF_NEEDED;
}
