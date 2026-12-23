/**
 * The public link for a task and the words that go with it when a poster shares it (task 128).
 *
 * Pure (no React Native), so it can be unit tested. lib/links.ts picks the site origin; this file only builds
 * the link and the message from it.
 *
 * Privacy: the message names the task and its rough area ("Kondapur, Hyderabad"), never the door-level address.
 * The area comes from roughPlace (lib/place.ts), passed in as `rough` so this file stays free of imports.
 */

/** Staging's web address: where a phone build without EXPO_PUBLIC_APP_URL sends its links. */
export const STAGING_SITE = 'https://staging.taskdrop.in';

/** The line that asks for help, between the task and its link. */
export const SHARE_ASK = 'Can you help? Send an offer on TaskDrop:';

/** A task's public page on the website: <origin>/task/<id>. Null when there is no usable origin or id. */
export function taskLink(origin: string | null | undefined, taskId: string | null | undefined): string | null {
  const base = (origin ?? '').trim().replace(/[/]+$/, '');
  if (!/^https?:\/\/[^/\s]+$/i.test(base)) return null;
  const id = (taskId ?? '').trim();
  if (!id) return null;
  return `${base}/task/${encodeURIComponent(id)}`;
}

type SharedTask = { id: string; title: string; loc_label?: string | null; benchmark_minor?: number | null };

/** "₹1,500" from paise; null when there is no budget to show. */
export function budgetText(minor: number | null | undefined): string | null {
  if (typeof minor !== 'number' || !Number.isFinite(minor) || minor <= 0) return null;
  return `₹${Math.round(minor / 100).toLocaleString('en-IN')}`;
}

/** richMessage is the same words with a *bold* title, for WhatsApp only. */
export type TaskShare = { title: string; message: string; url: string; richMessage: string };

/**
 * What a poster shares: the title on its own line, budget and rough area, one line asking for an offer, then the link.
 * The share sheet adds the link on its own line after the message.
 */
export function taskShare(
  task: SharedTask,
  origin: string | null | undefined,
  rough: (label: string | null) => string | null,
): TaskShare | null {
  const url = taskLink(origin, task.id);
  if (!url) return null;
  const title = task.title.trim() || 'A task on TaskDrop';
  const area = rough(task.loc_label ?? null);
  const budget = budgetText(task.benchmark_minor);
  const facts = [budget ? `Budget ${budget}` : null, area].filter(Boolean).join(' · ');
  const NL = '\n';
  const tail = facts ? [facts, SHARE_ASK].join(NL) : SHARE_ASK;
  return { title, message: [title, tail].join(NL), richMessage: [`*${title}*`, tail].join(NL), url };
}
