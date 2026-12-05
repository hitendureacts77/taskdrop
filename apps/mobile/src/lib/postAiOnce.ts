/**
 * "Enhance my post with AI" works once per post (owner, 30 Nov 2026). The rules for that, pure so they can be
 * unit tested (postAiOnce.test.ts). The flag itself is kept with the saved steps (lib/postWizard) and with
 * the draft (lib/drafts), and only a rewrite that reached the post sets it.
 */

export type PostDraft = { id: string; prompt: string; savedAt: number; aiUsed?: boolean };

/**
 * Whether the button is offered: to anyone whose post has not had its one rewrite. A guest sees it too (owner,
 * 5 Dec 2026: it looked missing on taskdrop.in); their tap asks them to sign in first (WhatsApp or Google), and
 * the server still answers only a signed-in person.
 */
export function offerEnhance(s: { used: boolean; busy: boolean; unavailable: boolean }): boolean {
  return !s.used && !s.busy && !s.unavailable;
}

/**
 * A post opened with words while another is still kept: whether it is that same post again (the same words, or
 * the same draft) and that one has had its rewrite. A different post starts fresh.
 */
export function keptAiCarries(
  kept: { prompt: string; draftId: string | null; aiUsed: boolean } | null,
  next: { prompt: string; draftId: string | null },
): boolean {
  if (!kept?.aiUsed) return false;
  return kept.prompt.trim() === next.prompt.trim() || (kept.draftId !== null && kept.draftId === next.draftId);
}

/**
 * The drafts with this one put first. The same id, or the same words, is the same draft: it takes the older
 * row's place and keeps its "AI used" mark.
 */
export function putDraft(rows: PostDraft[], draft: PostDraft): PostDraft[] {
  const same = (d: PostDraft) => d.id === draft.id || d.prompt === draft.prompt;
  const aiUsed = draft.aiUsed === true || rows.some((d) => same(d) && d.aiUsed === true);
  const { aiUsed: _, ...row } = draft;
  return [aiUsed ? { ...row, aiUsed } : row, ...rows.filter((d) => !same(d))];
}

/** The drafts with this one marked as having had its rewrite. */
export function markDraftAi(rows: PostDraft[], id: string): PostDraft[] {
  return rows.map((d) => (d.id === id ? { ...d, aiUsed: true } : d));
}

/** The parts of the post an "Enhance" may touch, and the one it never may (owner, 2 Dec 2026: the category). */
export type PostText = { title: string; description: string; category: string };

export type EnhanceReply =
  | { title: string; description: string; left?: number }
  | { no: 'off' | 'not_set' | 'sign_in' | 'blocked' | 'limit_you' | 'limit_all' | 'busy' | 'unsafe'; left?: number };

/**
 * What one reply from the AI does to the post. A rewrite changes the title and description only, with every
 * answer the person gave kept (`keepDetails`, lib/aiHelper withAllDetails); the category, and everything else,
 * stays exactly as it was. Any "no", a slow or broken reply, or a rewrite too long to post changes nothing and
 * does not use up the one rewrite.
 */
export function enhanceOutcome(
  current: PostText,
  reply: EnhanceReply,
  keepDetails: (title: string, description: string) => string | null,
):
  | { applied: true; next: PostText }
  | { applied: false; message: string; usedUp?: true; gone?: true } {
  if ('no' in reply) {
    if (reply.no === 'limit_you') return { applied: false, usedUp: true, message: "You have used today's AI help." };
    if (reply.no === 'off' || reply.no === 'not_set' || reply.no === 'blocked' || reply.no === 'limit_all') {
      return { applied: false, gone: true, message: 'AI help is not available right now. Your post is unchanged.' };
    }
    return { applied: false, message: 'AI could not improve this just now. Your post is unchanged.' };
  }
  const description = keepDetails(reply.title, reply.description);
  if (description === null) return { applied: false, message: 'AI could not improve this just now. Your post is unchanged.' };
  return { applied: true, next: { title: reply.title, description, category: current.category } };
}
