// @ts-expect-error TS5097: the unit tests run this file in plain Node, which needs the .ts extension
import { type Topic, x } from './topicTypes.ts';
// @ts-expect-error TS5097: the unit tests run this file in plain Node, which needs the .ts extension
import { PLACE } from './language.ts';
// @ts-expect-error TS5097: the unit tests run this file in plain Node, which needs the .ts extension
import { REPAIRS_TOPICS } from './topics/repairs.ts';
// @ts-expect-error TS5097: the unit tests run this file in plain Node, which needs the .ts extension
import { HOME_SERVICES_TOPICS } from './topics/homeServices.ts';
// @ts-expect-error TS5097: the unit tests run this file in plain Node, which needs the .ts extension
import { ERRANDS_SHOPPING_TOPICS } from './topics/errandsShopping.ts';
// @ts-expect-error TS5097: the unit tests run this file in plain Node, which needs the .ts extension
import { TECH_CREATIVE_TOPICS } from './topics/techCreative.ts';
// @ts-expect-error TS5097: the unit tests run this file in plain Node, which needs the .ts extension
import { LEARNING_BUSINESS_TOPICS } from './topics/learningBusiness.ts';
// @ts-expect-error TS5097: the unit tests run this file in plain Node, which needs the .ts extension
import { EVENTS_ADMIN_TOPICS } from './topics/eventsAdmin.ts';

/** Every topic the quick writer knows, in matching order. */
export const TOPICS: Topic[] = [...REPAIRS_TOPICS, ...HOME_SERVICES_TOPICS, ...ERRANDS_SHOPPING_TOPICS, ...TECH_CREATIVE_TOPICS, ...LEARNING_BUSINESS_TOPICS, ...EVENTS_ADMIN_TOPICS];

/** Anything that matches no topic: still a good post, with the basics. */
export const FALLBACK: Topic = {
  key: 'other',
  category: 'Other',
  noun: 'help',
  strong: /$^/,
  asks: [
    { question: 'What kind of help is this?', label: 'Help', options: ['Hands-on work', 'Find or buy something', 'Check something in person', 'Online or computer work', 'Advice'] },
    { question: 'Where should it happen?', label: 'Location', options: ['At my home', 'At my office', 'Somewhere nearby', 'Online'], skipIf: PLACE },
    { question: 'How long might it take?', label: 'Time', options: [x('Under an hour', 0.6), x('A few hours', 1.2), x('A full day', 2.5), x('Several days', 4)] },
  ],
  bullets: ['Confirm the details in chat before starting', 'Do the work as described', 'Share photos or proof once done'],
  skills: [],
  budget: [300, 1200],
  difficulty: 'medium',
  onSite: false,
};

// --------------------------------------------------------------- matching ----

