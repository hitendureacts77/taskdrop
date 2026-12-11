import type { Opt, Ask } from './topicTypes.ts';
// @ts-expect-error TS5097: the unit tests run this file in plain Node, which needs the .ts extension
import { PLACE } from './language.ts';
// @ts-expect-error TS5097: the unit tests run this file in plain Node, which needs the .ts extension
import { WHERE_HOME, GENERAL_ON_SITE, GENERAL_ONLINE } from './sharedAsks.ts';
// @ts-expect-error TS5097: the unit tests run this file in plain Node, which needs the .ts extension
import { TOPICS, FALLBACK } from './topicList.ts';
// @ts-expect-error TS5097: the unit tests run this file in plain Node, which needs the .ts extension
import { read, says } from './reading.ts';
// @ts-expect-error TS5097: the unit tests run this file in plain Node, which needs the .ts extension
import { topicFor } from './subject.ts';

export const optLabel = (o: Opt) => (typeof o === 'string' ? o : o.label);
export const optCost = (o: Opt) => (typeof o === 'string' ? 1 : (o.cost ?? 1));

/** Every question's short label, so facts read "Size: 2 BHK". */
export const LABELS = new Map<string, string>();
for (const topic of [...TOPICS, FALLBACK]) for (const a of topic.asks) LABELS.set(a.question, a.label);
for (const a of [...GENERAL_ON_SITE, ...GENERAL_ONLINE]) LABELS.set(a.question, a.label);

/** At least this many questions, so the post is framed by more than one answer
 *  (owner, 2026-10-31: "ask multiple questions"). */
export const MIN_ASKS = 3;

export function questionsFor(prompt: string): Ask[] {
  const topic = topicFor(prompt);
  const r = read(prompt);
  const asks = topic.asks.filter((a) => !a.skipIf || !says(a.skipIf, r));
  const hasWhere = asks.some((a) => a.label === 'Location' || a.label === 'Venue');
  if (topic.onSite && !hasWhere && !PLACE.test(r.t) && asks.length < 4 && !topic.asks.some((a) => a.label === 'Location')) {
    asks.push(WHERE_HOME);
  }
  // A request that already says most of it still gets a few questions: the general ones fill the gap.
  for (const general of topic.onSite ? GENERAL_ON_SITE : GENERAL_ONLINE) {
    if (asks.length >= MIN_ASKS) break;
    if ((general.skipIf && says(general.skipIf, r)) || asks.some((a) => a.label === general.label)) continue;
    asks.push(general);
  }
  return asks.slice(0, topic.maxAsks ?? 4);
}

// ------------------------------------------------------------------ title ----

