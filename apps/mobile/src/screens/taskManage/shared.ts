import { type IconName } from '../../components/Icon';
import { type TimelineStage } from '../../lib/taskProgress';

export type QuoteFilter = 'newest' | 'cheapest' | 'budget' | 'rated' | 'fastest';
export const QUOTE_FILTERS: { key: QuoteFilter; label: string }[] = [
  { key: 'newest', label: 'Newest' },
  { key: 'cheapest', label: 'Lowest price' },
  { key: 'budget', label: 'Within budget' },
  { key: 'rated', label: 'Top rated' },
  { key: 'fastest', label: 'Fastest' },
];

export type Event = { at: string; title: string; body?: string; icon: IconName; stage: TimelineStage };

/** Statuses that may carry a report: open now, or decided (the task then ends COMPLETED or CANCELLED). */
export const REPORT_STATUSES = ['DISPUTED', 'COMPLETED', 'AUTO_COMPLETED', 'CANCELLED'];
