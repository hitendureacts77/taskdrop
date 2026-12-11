// @ts-expect-error TS5097: the unit tests run this file in plain Node, which needs the .ts extension
import { type Topic, x } from './topicTypes.ts';
// @ts-expect-error TS5097: the unit tests run this file in plain Node, which needs the .ts extension
import { NAMED_VEHICLE } from './language.ts';
// @ts-expect-error TS5097: the unit tests run this file in plain Node, which needs the .ts extension
import { TOPICS, FALLBACK } from './topicList.ts';
// @ts-expect-error TS5097: the unit tests run this file in plain Node, which needs the .ts extension
import { countMatches, type Reading, read, says } from './reading.ts';

export const CLEAN_ACT = /\b(clean|cleans|cleaned|cleaning|cleaner|wash|washed|washing|wipe|wiping|polish|polishing|detailing|shampoo|shampooing|scrub|scrubbing|sanitise|sanitize|sanitising|sanitizing|disinfect|bathe|bathing)\b/;
/** Things whose names only look like an action: "wash basin", "washing machine", "service centre". */
export const NOT_AN_ACTION = /\b(wash ?basins?|washing machines?|wash ?rooms?|dish ?washers?|service (centre|center|station)|repair (shop|centre|center)|customer service)\b/g;
export const REPAIR_ACT = /\b(repair|repairing|fix|fixing|mend|mending|broken|not working|stopped working|damaged|jammed|loose|replace|replacing|servicing|service|not (cooling|heating|starting|switching on|turning on|spinning|draining)|won't start|leaking|making noise)\b/;
/** A trip or a hand-over: the vehicle or device in it is carried, not repaired. */
export const TRIP_ACT = /\b(deliver|delivery|pick ?up|drop (it|off|back|me|at|to)|courier|collect|bring|driver|drive|taxi|cab|airport)\b/;
export const CARRY_ACT = /\b(move|moving|shift|shifting|carry|carrying|relocate)\b/;
export const TEACH_ACT = /\b(teach|teacher|tutor|lessons?|class|classes|learn|learning|coach|coaching|trainer|instructor|training)\b/;
export const PAINT_ACT = /\b(paint|painting|repaint|dent|dents|scratch|scratches)\b/;
/** Words that still say "repair" when no topic fits ("fix" or "broken" alone do not: "fix a meeting",
 *  "report the broken streetlight"). */
export const REPAIR_WORDS = /\b(repair|repairing|mend|mending)\b/;
export const TRANSLATE_ACT = /\b(translate|translation|translator)\b/;

export const SUBJECT = {
  vehicle: new RegExp(`\\b(vehicle|${NAMED_VEHICLE})\\b`),
  tank: /\b(water tank|overhead tank|sump|syntex|(roof|terrace|plastic|concrete|underground|loft|water) tank)\b/,
  pet: /\b(dog|cat|pet)\b/,
  clothes: /\b(clothes|laundry|uniform|saree|sari|shirt|bedsheet|blanket|towel)\b/,
  upholstery: /\b(sofa|couch|carpet|rug|mattress|curtain|chair|recliner|upholstery)\b/,
  drain: /\b(drain|pipe|sewer|sewage|gutter|blocked|clog|clogged|manhole|chamber)\b/,
  device: /\b(laptop|phone|computer|keyboard|tablet|ipad|printer|monitor)\b/,
  ac: /\b(ac|air ?conditioner)\b/,
  appliance: /\b(fridge|washing machine|microwave|oven|geyser|water heater|water purifier|ro|chimney|mixer|grinder|stove|tv|television|dishwasher|cooler)\b/,
  /** Places, and the parts of a home cleaned with it. */
  place: /\b(\d ?bhk|\d ?rk|home|house|flat|apartment|room|bedroom|kitchen|bathroom|toilet|washroom|office|shop|store|floor|tile|balcony|terrace|hall|villa|pg|hostel|window|fan|godown|warehouse|building|stair|staircase|premise|clinic|restaurant|cafe|school|society|garage|cobweb|dish|utensil|vessel|bartan)\b/,
  plumbing: /\b(tap|pipe|toilet|flush|sink|basin|drain|shower|commode|water tank|motor pump|water pump)\b/,
  electrical: /\b(fan|light|bulb|tube ?light|switch|switchboard|socket|plug|wiring|wire|mcb|fuse|inverter|ups|doorbell|door bell)\b/,
  woodwork: /\b(door|window|lock|latch|hinge|handle|cupboard|wardrobe|almirah|drawer|bed|cot|table|chair|sofa|furniture|shelf|cabinet)\b/,
  heavy: /\b(sofa|bed|fridge|furniture|almirah|cupboard|wardrobe|table|box|washing machine|tv|cot|mattress|heavy)\b/,
};

/** The thing named right after a cleaning word: "clean my old shoes" -> "shoe". */
export const CLEAN_OBJECT = /\b(?:clean|wash|polish|shampoo|scrub|sanitise|sanitize|disinfect)(?: up)?((?: (?:my|the|our|a|an|all|some|these|those|this|that|his|her|their|\d+|one|two|three|four|five|old|new|dirty|whole|entire|full|small|big|large|few|white|black|leather))*) ([a-z]+)/;
export const CLEANING_OF = /\b(?:cleaning|washing|polishing) of((?: (?:my|the|our|a|an|all|some|these|those|this|that|\d+|old|new|dirty|whole|entire))*) ([a-z]+)/;
export const THING_CLEANING = /\b([a-z]+) (?:cleaning|wash|washing|polishing)\b/;
/** Words in those spots that are not a thing: "clean it", "deep cleaning", "diwali cleaning". */
export const NOT_A_THING = new Set([
  'it', 'them', 'this', 'that', 'everything', 'all', 'up', 'out', 'and', 'or', 'for', 'once', 'properly', 'thoroughly',
  'regularly', 'daily', 'weekly', 'monthly', 'today', 'tomorrow', 'tonight', 'now', 'asap', 'urgently', 'urgent', 'please',
  'well', 'fully', 'also', 'too', 'with', 'in', 'at', 'on', 'before', 'after', 'by', 'every', 'someone', 'somebody', 'help',
  'service', 'person', 'lady', 'man', 'maid', 'deep', 'regular', 'proper', 'general', 'basic', 'quick', 'thorough',
  'complete', 'professional', 'need', 'want', 'do', 'get', 'i', 'we', 'to', 'of', 'the', 'my', 'our', 'a', 'an', 'some',
  'place', 'area', 'space', 'diwali', 'festival', 'festive', 'pre', 'post', 'party', 'move', 'spring', 'weekend',
  'required', 'wanted', 'construction', 'renovation', 'tenancy', 'shifting', 'event', 'function', 'wedding', 'full',
  'cleaning', 'washing', 'is', 'are', 'be', 'can', 'will', 'should', 'must', 'just', 'only', 'very', 'really',
]);

export function cleanedThing(r: Reading): string | null {
  const m = CLEAN_OBJECT.exec(r.s) ?? CLEANING_OF.exec(r.s);
  const word = m ? m[2]! : (THING_CLEANING.exec(r.s)?.[1] ?? null);
  return word && !NOT_A_THING.has(word) && !SUBJECT.place.test(` ${word} `) ? word : null;
}

export const topicByKey = (key: string) => TOPICS.find((x) => x.key === key)!;

/** The topic the action and its subject pick together, or null to let the words be counted. */
export function subjectTopic(r0: Reading): Ruled | null {
  const r: Reading = { t: r0.t.replace(NOT_AN_ACTION, ' '), s: r0.s.replace(NOT_AN_ACTION, ' ') };
  const has = (re: RegExp) => says(re, r0);
  const pick = (key: string, family: readonly string[]): Ruled => ({ topic: topicByKey(key), family });
  if (says(CLEAN_ACT, r)) {
    if (has(SUBJECT.tank) && !has(/\b(fish tank|aquarium)\b/)) return pick('tankclean', CLEAN_FAMILY);
    if (has(SUBJECT.drain)) return pick('plumbing', CLEAN_FAMILY);
    if (has(SUBJECT.vehicle)) return pick('vehiclewash', CLEAN_FAMILY);
    if (has(SUBJECT.pet)) return pick('pet', CLEAN_FAMILY);
    if (has(SUBJECT.ac)) return pick('ac', CLEAN_FAMILY);
    if (has(SUBJECT.appliance)) return pick('appliance', CLEAN_FAMILY);
    if (has(SUBJECT.device)) return pick('device', CLEAN_FAMILY);
    if (has(SUBJECT.clothes)) return pick('laundry', CLEAN_FAMILY);
    if (has(SUBJECT.upholstery)) return pick('upholstery', CLEAN_FAMILY);
    if (has(SUBJECT.place)) return pick('cleaning', CLEAN_FAMILY);
    // Some other thing ("clean my shoes", "aquarium cleaning"): questions about a thing, never about a house.
    // Only over house cleaning or nothing: "plumber to clean the blocked drain" stays plumbing.
    if (cleanedThing(r)) return pick('itemclean', ['cleaning']);
    return null;
  }
  // Translating is the work whatever the text is about ("translate my product descriptions", "my car papers").
  if (says(TRANSLATE_ACT, r)) return pick('translate', ['writing', 'translate', 'vehicle', 'govtform', 'dataentry', 'resume']);
  if (says(PAINT_ACT, r) && has(SUBJECT.vehicle)) return pick('vehicle', ['vehicle', 'painting']);
  if (says(CARRY_ACT, r) && has(SUBJECT.heavy)) return pick('moving', ['moving', 'appliance', 'carpentry', 'ac']);
  if (says(TEACH_ACT, r) && says(topicByKey('coach').strong, r)) return pick('coach', ['tutor', 'coach']);
  if (says(REPAIR_ACT, r) && !says(TRIP_ACT, r)) {
    if (has(SUBJECT.vehicle)) return pick('vehicle', REPAIR_FAMILY);
    if (has(SUBJECT.ac)) return pick('ac', REPAIR_FAMILY);
    if (has(SUBJECT.appliance)) return pick('appliance', REPAIR_FAMILY);
    if (has(SUBJECT.device)) return pick('device', REPAIR_FAMILY);
    if (has(SUBJECT.plumbing)) return pick('plumbing', REPAIR_FAMILY);
    if (has(SUBJECT.electrical)) return pick('electrical', REPAIR_FAMILY);
    if (has(SUBJECT.woodwork)) return pick('carpentry', REPAIR_FAMILY);
  }
  return null;
}

/**
 * The topics a pair may choose between. The pair settles which of these look-alikes it is ("vehicle" vs
 * "cleaning" for "vehicle cleaning"), but never overrides a different kind of task the words clearly name:
 * "paint my bedroom walls and fix the cracks near the window" stays painting, not a window repair.
 */
export type Ruled = { topic: Topic; family: readonly string[] };
export const CLEAN_FAMILY = ['cleaning', 'vehicle', 'vehiclewash', 'tankclean', 'upholstery', 'itemclean', 'plumbing', 'pet', 'ac', 'appliance', 'device', 'laundry', 'carpentry'];
export const REPAIR_FAMILY = ['vehicle', 'ac', 'appliance', 'device', 'plumbing', 'electrical', 'carpentry', 'techhelp'];

/** The best topic for the request: strong words count 3 and supporting words 1, in whichever reading (as
 *  typed, or singular) scores more; then the action and its subject settle look-alikes. */
export function topicFor(text: string): Topic {
  const r = read(text);
  const counted = topicByCount(r);
  const ruled = subjectTopic(r);
  return ruled && (counted === FALLBACK || ruled.family.includes(counted.key)) ? ruled.topic : counted;
}

export function topicByCount(r: Reading): Topic {
  let best: Topic = FALLBACK;
  let bestScore = 0;
  for (const topic of TOPICS) {
    const score = Math.max(
      countMatches(topic.strong, r.t) * 3 + countMatches(topic.subject, r.t) * 2 + countMatches(topic.weak, r.t),
      countMatches(topic.strong, r.s) * 3 + countMatches(topic.subject, r.s) * 2 + countMatches(topic.weak, r.s),
    );
    if (score > bestScore) {
      best = topic;
      bestScore = score;
    }
  }
  // A lone supporting word ("fix", "check") is too weak to commit to a topic.
  return bestScore >= 2 ? best : FALLBACK;
}

