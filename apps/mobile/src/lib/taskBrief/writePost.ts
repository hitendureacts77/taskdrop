// @ts-expect-error TS5097: the unit tests run this file in plain Node, which needs the .ts extension
import { type Category, pillarFor } from './categories.ts';
import type { WritingStyle, Answer, Brief } from './briefTypes.ts';
// @ts-expect-error TS5097: the unit tests run this file in plain Node, which needs the .ts extension
import { type Ask, type Topic, x } from './topicTypes.ts';
// @ts-expect-error TS5097: the unit tests run this file in plain Node, which needs the .ts extension
import { normalise, URGENT, REGULAR } from './language.ts';
// @ts-expect-error TS5097: the unit tests run this file in plain Node, which needs the .ts extension
import { JOB_SIZE } from './sharedAsks.ts';
// @ts-expect-error TS5097: the unit tests run this file in plain Node, which needs the .ts extension
import { FALLBACK } from './topicList.ts';
// @ts-expect-error TS5097: the unit tests run this file in plain Node, which needs the .ts extension
import { REPAIR_WORDS, topicFor } from './subject.ts';
// @ts-expect-error TS5097: the unit tests run this file in plain Node, which needs the .ts extension
import { titleFrom, factLabel } from './title.ts';
// @ts-expect-error TS5097: the unit tests run this file in plain Node, which needs the .ts extension
import { niceRupees, costFactor, promptFactor, quantityFactor } from './cost.ts';

/** For a request that matched no topic, the "what kind of help" answer still
 *  says where it belongs. */
export const FALLBACK_CATEGORY: Record<string, Category> = {
  'Find or buy something': 'Shopping & Sourcing',
  'Check something in person': 'Local Checks & Info',
};

// ------------------------------------------------------------------- post ----

export function sentence(s: string): string {
  const t = s.trim().replace(/\s+/g, ' ').replace(/[.!?]*$/, '.');
  return t.charAt(0).toUpperCase() + t.slice(1);
}

export function careBullets(care: Topic['care']): string[] {
  switch (care) {
    case 'child':
      return ['Share a valid ID and references before the first visit'];
    case 'elder':
      return ['Share a valid ID before the first visit'];
    case 'pet':
      return ['Be comfortable and experienced with animals'];
    case 'home':
      return ['Share a valid ID before coming home'];
    default:
      return [];
  }
}

/** Small, under an hour -> easy; Medium -> medium; Large -> hard. Anything else: null (no answer given). */
export function difficultyFromJobSize(answer: string | undefined): Brief['difficulty'] | null {
  const a = (answer ?? '').trim().toLowerCase();
  if (a.startsWith('small')) return 'easy';
  if (a.startsWith('medium')) return 'medium';
  if (a.startsWith('large')) return 'hard';
  return null;
}

export function writePost(prompt: string, answers: Answer[], style: WritingStyle, hunt: boolean): Brief {
  // The questions came from the request alone, so the post uses the same topic.
  const topic = topicFor(prompt);
  const t = normalise(prompt);
  const picked = answers.filter((a) => a.answer && !/^skip/i.test(a.answer));
  const urgent = URGENT.test(t);
  const regular =
    REGULAR.test(t) || picked.some((a) => /\b(every|daily|weekly|weekday|ongoing|twice a week|a few days a week)\b/i.test(a.answer));

  // Price: the topic's usual range, moved by the answers and the request.
  const qty = quantityFactor(t, /\b\d ?bhk\b/.test(t));
  let factor = costFactor(topic, picked) * promptFactor(topic, t) * qty.factor;
  if (urgent) factor *= 1.25;
  const min = niceRupees(topic.budget[0] * factor);
  const max = Math.max(niceRupees(topic.budget[1] * factor), min + (min < 1000 ? 100 : 500));

  let difficulty = topic.difficulty;
  if (!regular && factor >= 2.5 && difficulty === 'easy') difficulty = 'medium';
  else if (!regular && factor >= 3 && difficulty === 'medium') difficulty = 'hard';
  // The poster's own answer on job size wins over the topic's guess (board: Small showed as Medium).
  difficulty = difficultyFromJobSize(picked.find((a) => a.question === JOB_SIZE.question)?.answer) ?? difficulty;

  const facts = picked.map((a) => `${factLabel(a.question)}: ${a.answer}`);
  const context: string[] = [];
  if (urgent) context.push(hunt ? 'Needed urgently, so send your find as soon as you have it' : 'Needed urgently — please send an offer only if you can start soon');
  if (regular && !hunt) context.push('This is a regular task, not a one-off');
  const trust = careBullets(topic.care);

  let bullets: string[];
  if (hunt) {
    // A Hunt is looked for, not worked on: no offers, visits or proof of work in its text (owner, 7 Dec 2026).
    const ask = 'Send a find only if it matches what I asked for';
    bullets =
      style === 'short'
        ? [...facts, ...context, ask].slice(0, 3)
        : [...facts, ...context, ask, ...(style === 'detailed' ? ['Add a short note with anything I should know about it'] : [])];
  } else if (style === 'short') {
    bullets = [...facts, ...context].slice(0, 3);
    if (bullets.length < 3) bullets.push(...topic.bullets.slice(0, 3 - bullets.length));
  } else if (style === 'detailed') {
    bullets = [...facts, ...context, ...topic.bullets, ...trust, 'Ask in chat if anything is unclear before starting', 'Keep me updated if it takes longer than planned'].slice(0, 9);
  } else {
    bullets = [...facts, ...context, ...topic.bullets.slice(0, 3), ...trust].slice(0, 7);
  }

  const ask = sentence(prompt);
  const summary = hunt
    ? style === 'casual'
      ? `Hey! ${ask}${urgent ? ' It’s a bit urgent!' : ''}`
      : ask
    : style === 'casual'
      ? `Hey! I’m looking for ${topic.noun}. ${ask}${urgent ? ' It’s a bit urgent!' : ''}`
      : style === 'short'
        ? ask
        : style === 'detailed'
          ? `${ask} I’m looking for ${topic.noun}${regular ? ' on a regular basis' : ''}${urgent ? ', as soon as possible' : ''}. Details are below — happy to answer any questions in chat.`
          : ask;

  const category =
    topic === FALLBACK
      ? (FALLBACK_CATEGORY[picked.find((a) => a.question === FALLBACK.asks[0]!.question)?.answer ?? ''] ??
        // "Repair my watch": no topic for watches, but it is still a repair.
        (REPAIR_WORDS.test(t) ? 'Repairs & Maintenance' : 'Other'))
      : topic.category;

  return {
    title: titleFrom(prompt),
    summary,
    bullets,
    category,
    pillar: pillarFor(category),
    skills: topic.skills,
    difficulty,
    budgetMinInr: min,
    budgetMaxInr: max,
    budgetWhy: [
      `Typical for ${topic.noun}.`,
      picked.length > 0 ? 'Adjusted for your answers.' : '',
      qty.note,
      urgent ? 'Raised a little because it is urgent.' : '',
    ]
      .filter(Boolean)
      .join(' '),
  };
}

/** The description as it is stored: summary line, then the bullets. */
export function briefToDescription(b: Pick<Brief, 'summary' | 'bullets'>): string {
  const lines = [b.summary.trim(), ...b.bullets.map((x) => '• ' + x.trim())].filter(Boolean);
  return lines.join('\n');
}

// ------------------------------------------------------------- the writer ----

