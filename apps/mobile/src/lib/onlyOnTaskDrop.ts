/**
 * "Only on TaskDrop" is a kind of task, not a flag (owner, 3 Dec 2026: Unique, option 2; migration 321). A post made
 * from one of Home's Only on TaskDrop kinds says which one when it is posted (`idea`), and the server works out the
 * badge (tasks.only_on_taskdrop) from that kind, or from a City Hunt. The app only reads the badge; it never sets it.
 * The urgency flag keeps Urgent or Emergency, so the badge can sit beside Urgent. Pure, no React.
 */

/** The kinds a request can start from (the same list as the api's IDEA_KINDS and migration 321's check). */
export const IDEA_KINDS = ['big_day', 'many_hands', 'opinions', 'price_check', 'idea'] as const;
export type IdeaKind = (typeof IDEA_KINDS)[number];

/** A navigation param read back as a kind; anything else is no kind. */
export function ideaKindOf(v: unknown): IdeaKind | undefined {
  return typeof v === 'string' && (IDEA_KINDS as readonly string[]).includes(v) ? (v as IdeaKind) : undefined;
}

/** Whether a task card shows the badge: only what the server worked out. */
export function isOnlyOnTaskDrop(task: { only_on_taskdrop?: boolean | null } | null | undefined): boolean {
  return task?.only_on_taskdrop === true;
}

/** The words on the badge (and what a screen reader hears). */
export const ONLY_ON_TASKDROP = 'Only on TaskDrop';
