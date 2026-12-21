import { type IconName } from '../../components/Icon';
import { TOP_UP_PCTS } from '@taskdrop/rules';
import { type Task } from '../../data/api';
import { type WhenKey } from '../../lib/taskBrief';

export type Phase = 'what' | 'picks' | 'brief' | 'when' | 'budget' | 'providers' | 'options' | 'review';

export const ORDER: Phase[] = ['what', 'picks', 'brief', 'when', 'budget', 'providers', 'options', 'review'];
export const at = (p: Phase) => ORDER.indexOf(p);

export const STEP_LABEL: Record<Phase, string> = {
  what: 'Ask',
  picks: 'Details',
  brief: 'Your post',
  when: 'When',
  budget: 'Budget',
  providers: 'Place',
  options: 'Extras',
  review: 'Review',
};

/** The "How it sounds" tone chips on the Post step. Hidden for now (owner video, 2026-11-04); the tone stays 'professional'. */
export const SHOW_TONE = false;


export const OTHER = 'Something else';

/** One picture per "when" choice, so the rows tell apart at a glance. */
export const WHEN_ICONS: Record<WhenKey, IconName> = { now: 'bolt', today: 'sun', tomorrow: 'calendar', '2days': 'calendarTwo', weekend: 'calendar', week: 'calendarWeek' };

export function isTask(v: unknown): v is Task {
  return !!v && typeof v === 'object' && 'title' in v && 'benchmark_minor' in v;
}

/** Checklist steps for a split job, by how many parts. Percentages add to 100. */
export const MILESTONE_PLANS: Record<number, { title: string; pct: number }[]> = {
  2: [
    { title: 'Work started', pct: 50 },
    { title: 'Work completed', pct: 50 },
  ],
  3: [
    { title: 'Plan agreed', pct: 30 },
    { title: 'First draft or half done', pct: 30 },
    { title: 'Work completed', pct: 40 },
  ],
  4: [
    { title: 'Plan agreed', pct: 20 },
    { title: 'Work started', pct: 25 },
    { title: 'Half done, shared for review', pct: 25 },
    { title: 'Work completed', pct: 30 },
  ],
  5: [
    { title: 'Plan agreed', pct: 15 },
    { title: 'Work started', pct: 20 },
    { title: 'Half done, shared for review', pct: 20 },
    { title: 'Changes made', pct: 20 },
    { title: 'Work completed', pct: 25 },
  ],
  6: [
    { title: 'Plan agreed', pct: 10 },
    { title: 'Materials or access ready', pct: 15 },
    { title: 'Work started', pct: 15 },
    { title: 'Half done, shared for review', pct: 20 },
    { title: 'Changes made', pct: 20 },
    { title: 'Work completed', pct: 20 },
  ],
};

/** The top-up bar's stops: an extra share of the poster's own price, to stand out (the server accepts only these). */
export const TOP_UP_STOPS = TOP_UP_PCTS;
