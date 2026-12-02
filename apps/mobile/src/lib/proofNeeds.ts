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
