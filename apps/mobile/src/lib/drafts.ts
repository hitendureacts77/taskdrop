import AsyncStorage from '@react-native-async-storage/async-storage';
import { GUEST_DRAFTS_OWNER } from './guest';
import { noteChange } from './freshness';
import { markDraftAi, putDraft, type PostDraft } from './postAiOnce';

/**
 * Half-written posts. Leaving the posting flow with something typed keeps the
 * words here, on this device and for this account, and My Tasks lists them under
 * Drafts. Only the request text is kept: the steps after it are asked again,
 * which also refreshes the price and the deadline. A draft also remembers that
 * its post has had its one AI rewrite.
 */
export type { PostDraft };

const KEY = (userId: string) => `taskdrop.postDrafts.v1.${userId}`;
const MAX = 10;

export async function listDrafts(userId: string): Promise<PostDraft[]> {
  try {
    const raw = await AsyncStorage.getItem(KEY(userId));
    const rows = raw ? (JSON.parse(raw) as PostDraft[]) : [];
    return rows.filter((d) => d && typeof d.id === 'string' && typeof d.prompt === 'string').sort((a, b) => b.savedAt - a.savedAt);
  } catch {
    return [];
  }
}

async function write(userId: string, rows: PostDraft[]) {
  try {
    await AsyncStorage.setItem(KEY(userId), JSON.stringify(rows.slice(0, MAX)));
    // My Tasks keeps its read for half a minute: tell it a draft changed so its Drafts pill shows at once.
    noteChange();
  } catch {
    // A draft that cannot be kept is not worth an error: the person is leaving.
  }
}

/** Keeps the text as a draft; an existing draft id is updated in place. Returns its id. */
export async function saveDraft(userId: string, prompt: string, id?: string | null, aiUsed?: boolean): Promise<string> {
  const draftId = id || `d${Date.now().toString(36)}`;
  await write(userId, putDraft(await listDrafts(userId), { id: draftId, prompt: prompt.trim(), savedAt: Date.now(), aiUsed }));
  return draftId;
}

/** The post picked up from this draft has had its AI rewrite, whether or not it is saved again. */
export async function markDraftAiUsed(userId: string, id: string): Promise<void> {
  await write(userId, markDraftAi(await listDrafts(userId), id));
}

export async function removeDraft(userId: string, id: string): Promise<void> {
  await write(userId, (await listDrafts(userId)).filter((d) => d.id !== id));
}

/**
 * Forget every draft kept for this owner (an account id, or GUEST_DRAFTS_OWNER). On sign-out the person's
 * drafts go, so the next person on this phone or browser never finds them in storage (B31).
 */
export async function clearDrafts(userId: string): Promise<void> {
  try {
    await AsyncStorage.removeItem(KEY(userId));
  } catch {
    // Left behind: still shown only to that same owner.
  }
}

/**
 * A guest's drafts (kept under GUEST_DRAFTS_OWNER, lib/guest.ts) move into the account once there is one,
 * so the Drafts list in My Tasks still has them. Only for the guest's own sign-in from the pop-up
 * (AuthProvider, lib/guestHandoff.ts); anyone else's sign-in drops them with clearDrafts instead.
 * Best-effort, like every draft write.
 */
export async function moveGuestDrafts(userId: string): Promise<void> {
  const theirs = await listDrafts(GUEST_DRAFTS_OWNER);
  if (theirs.length === 0 || userId === GUEST_DRAFTS_OWNER) return;
  const mine = await listDrafts(userId);
  const texts = new Set(mine.map((d) => d.prompt));
  await write(userId, [...theirs.filter((d) => !texts.has(d.prompt)), ...mine].sort((a, b) => b.savedAt - a.savedAt));
  try {
    await AsyncStorage.removeItem(KEY(GUEST_DRAFTS_OWNER));
  } catch {
    // Left behind: they would move again next time, and duplicates are skipped.
  }
}
