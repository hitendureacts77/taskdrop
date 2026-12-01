import type { IconName } from '../components/Icon';

/**
 * A helper's service as a poster scans the Hire map (owner, 1 Dec 2026): what it is, in a few words, before
 * any price. "I will tutor maths and science for class 10" reads "Maths tutor"; "I will make social media posts
 * for your brand" reads "Social media posts". A service's price is optional: 0 means "no price, ask me".
 */

/** "I will", "I can", "We offer" ...: how a listing title often starts, and says nothing about the service. */
const LEAD = /^(?:i\s*(?:will|'ll|can|do|offer|provide)|we\s*(?:will|can|do|offer|provide)|will|can)(?:\s+|$)/i;

/** Where the service's name ends and the details begin ("... for your brand", "... in Madhapur", "... and science"). */
const TAIL = /\s*(?:\s(?:for|in|at|with|under|from|on|to|within|near|by|and|or|of\s+your|starting|only|per)\s|[,;:|·(\[–—]|\s-\s|!|\.\s).*$/i;

/** The articles and "your" a short name does without. */
const ARTICLE = /^(?:a|an|the|your|my|any|all|any\s+kind\s+of|all\s+kinds\s+of)\s+/i;

/** A doing word at the front, and how the short name says it: "tutor maths" -> "Maths tutor". */
const VERBS: { re: RegExp; after?: string; before?: string }[] = [
  { re: /^(?:tutor|teach)\s+/i, after: 'tutor' },
  { re: /^coach\s+/i, after: 'coaching' },
  { re: /^(?:fix|repair|service)\s+/i, after: 'repair' },
  { re: /^(?:clean|wash)\s+/i, after: 'cleaning' },
  { re: /^design\s+/i, after: 'design' },
  { re: /^edit\s+/i, after: 'editing' },
  { re: /^(?:write|draft)\s+/i, after: 'writing' },
  { re: /^translate\s+/i, after: 'translation' },
  { re: /^paint\s+/i, after: 'painting' },
  { re: /^(?:photograph|shoot)\s+/i, after: 'photos' },
  { re: /^install\s+/i, after: 'install' },
  { re: /^deliver\s+/i, after: 'delivery' },
  { re: /^(?:cook|bake)\s+/i, before: '' },
  { re: /^(?:make|create|build|develop|do|provide|offer|set\s+up|manage|run|plan|organi[sz]e|handle|help\s+with|help\s+you\s+with)\s+/i, before: '' },
];

const MAX_WORDS = 3;
const MAX_CHARS = 22;

function capFirst(s: string): string {
  return s.charAt(0).toUpperCase() + s.slice(1);
}

/** The first few words of the service, cut before its details. */
function core(s: string): string {
  // "split or window AC": the thing both words describe comes last, so keep it ("split AC").
  let out = s.trim();
  while (ARTICLE.test(out)) out = out.replace(ARTICLE, '');
  const either = /^(\S+)\s+or\s+\S+\s+(\S+)/i.exec(out);
  if (either) out = `${either[1]} ${either[2]}`;
  out = out.replace(TAIL, '').trim();
  while (ARTICLE.test(out)) out = out.replace(ARTICLE, '');
  const words = out.split(/\s+/).filter(Boolean).slice(0, MAX_WORDS);
  // Keep to a pin's width: drop words from the front, never cut one in half. The last word names the thing
  // ("Weekend event photography" -> "Event photography").
  while (words.length > 1 && words.join(' ').length > MAX_CHARS) words.shift();
  return words.join(' ');
}

/**
 * Services people name by the work, not by what it is done to (coordinator review of #712): "I will shoot
 * events and portraits" is "Event photography", not "Events"; "I will edit reels with captions" is "Reels
 * editing". Checked on the whole title before the doing-word rules; `kind` adds one word in front when the
 * title says which kind ("Event photography", "Balcony gardening").
 */
const SERVICE_NAMES: { re: RegExp; name: string; kind?: [RegExp, string][] }[] = [
  {
    re: /\b(?:photograph\w*|photo\s*shoots?|shoot)\b/i,
    name: 'photography',
    kind: [[/\bwedding/i, 'Wedding'], [/\bevents?\b/i, 'Event'], [/\bportraits?\b/i, 'Portrait'], [/\bproducts?\b/i, 'Product'], [/\bbirthday/i, 'Birthday'], [/\bfood\b/i, 'Food']],
  },
  { re: /\bedit\w*\b.*\breels?\b|\breels?\s+edit/i, name: 'Reels editing' },
  { re: /\bedit\w*\b.*\bvideos?\b|\bvideo\s+edit/i, name: 'Video editing' },
  { re: /\bdata\s*entry\b/i, name: 'Data entry' },
  { re: /\b(?:bookkeep\w*|tally|accounting)\b/i, name: 'Bookkeeping' },
  { re: /\b(?:resume|cv)\b/i, name: 'Resume writing' },
  { re: /\berrands?\b/i, name: 'Errands' },
  { re: /\bdriv(?:e|er|ing)\b|\bchauffeur\b/i, name: 'driver', kind: [[/\bcar\b/i, 'Car'], [/\bbike\b/i, 'Bike']] },
  { re: /\bgarden\w*/i, name: 'gardening', kind: [[/\bbalcony\b/i, 'Balcony'], [/\bterrace\b/i, 'Terrace'], [/\bkitchen\b/i, 'Kitchen']] },
  { re: /\bdecorat\w*/i, name: 'decoration', kind: [[/\bbirthday/i, 'Birthday'], [/\bwedding/i, 'Wedding'], [/\bparty|parties\b/i, 'Party'], [/\bevents?\b/i, 'Event']] },
  { re: /\b(?:cook\w*|chef|meals?|tiffin)\b/i, name: 'cooking', kind: [[/\bhome[-\s]?(?:style|made|cooked)?\b/i, 'Home']] },
  { re: /\b(?:bake|baking|cakes?)\b/i, name: 'Baking' },
  { re: /\bdeep[-\s]clean\w*/i, name: 'Deep cleaning' },
  { re: /\bpaint\w*\b/i, name: 'Painting', kind: [[/\bwalls?|house|home|room\b/i, 'House']] },
  { re: /\bplumb\w*/i, name: 'Plumber' },
  { re: /\belectric\w*/i, name: 'Electrician' },
  { re: /\b(?:packers|movers|house\s+shift\w*|shifting|moving)\b/i, name: 'Moving' },
  { re: /\bdeliver\w*/i, name: 'Delivery' },
  { re: /\blogos?\b/i, name: 'Logo design' },
  { re: /\bblogs?\b/i, name: 'blog writing', kind: [[/\bseo\b/i, 'SEO']] },
];

/** A known service's name, from anywhere in the title, or null. Tutoring is left to the doing-word rules ("Maths tutor"). */
function knownService(text: string): string | null {
  for (const s of SERVICE_NAMES) {
    if (!s.re.test(text)) continue;
    const kind = s.kind?.find(([re]) => re.test(text))?.[1];
    return kind ? `${kind} ${s.name.toLowerCase()}` : capFirst(s.name);
  }
  return null;
}

/**
 * A service's name in a few words, for the map and its lists. `fallback` (the helper's main skill, or the
 * category) is used when the title gives nothing usable.
 */
export function shortService(title: string | null | undefined, fallback: string): string {
  const raw = (title ?? '').replace(/\s+/g, ' ').trim();
  if (!raw) return fallback;
  const plain = raw.replace(LEAD, '');
  const known = knownService(plain);
  if (known) return known;
  for (const v of VERBS) {
    if (!v.re.test(plain)) continue;
    const what = core(plain.replace(v.re, ''));
    if (what.length < 2) break;
    const name = v.after ? `${what} ${v.after}` : what;
    // "Maths tutor"; a long thing + "repair" keeps its thing and drops a word rather than the doing word.
    const words = name.split(' ');
    while (words.length > 2 && words.join(' ').length > MAX_CHARS + 4) words.splice(words.length - 2, 1);
    return capFirst(words.join(' '));
  }
  const name = core(plain);
  return name.length >= 2 ? capFirst(name) : fallback;
}

/** A service's price when the helper set one, else null: "Ask for a price" in the words around it. */
export function servicePriceMinor(minor: number | null | undefined): number | null {
  return typeof minor === 'number' && Number.isFinite(minor) && minor > 0 ? minor : null;
}

/** What a price line says for a service without one. */
export const ASK_FOR_PRICE = 'Ask for a price';

/**
 * A clearer icon for what a service or task is (owner, 1 Dec 2026): the words in its title first ("tutor",
 * "plumber", "logo"), then its category, so two maths tutors show a cap and a logo designer a palette rather
 * than the same pencil. Null when nothing matches, so the caller keeps its own default.
 */
const KEYWORD_ICON: [RegExp, IconName][] = [
  [/\b(?:tutor\w*|teach\w*|tuition|maths?|science|physics|chemistry|homework|exam|class\s*\d+|neet|jee|upsc|lessons?|language|english|hindi|spoken)\b/i, 'school'],
  [/\b(?:social\s*media|instagram|marketing|promot\w*|ads?|seo|brand(?:ing)?|reels?|influencer|campaign)\b/i, 'megaphone'],
  [/\b(?:logo|design\w*|graphic|poster|illustrat\w*|canva|figma|paint(?:ing)?\s+(?:art|portrait)|art(?:work)?|sketch|mehendi|mehndi)\b/i, 'palette'],
  [/\b(?:web\s*site|website|web|app|code|coding|develop\w*|software|wordpress|shopify|programm\w*|python|excel|computer|laptop|it\s+support)\b/i, 'code'],
  [/\b(?:photo\w*|video\w*|shoot|camera|editing|edit\s+videos?|reel\s*edit\w*|drone)\b/i, 'camera'],
  [/\b(?:clean\w*|maid|sweep\w*|mop\w*|wash\w*|laundry|dust\w*|pest)\b/i, 'broom'],
  [/\b(?:mov\w*|shift\w*|pack\w*|truck|tempo|transport|courier|deliver\w*|pick\s*up|drop\s*off)\b/i, 'truck'],
  [/\b(?:electric\w*|wiring|switch\w*|fan|inverter|ac\b|a\.c\.|air\s*con\w*|fridge|appliance)\b/i, 'plug'],
  [/\b(?:plumb\w*|repair\w*|fix\w*|carpent\w*|mechanic|install\w*|fitting|leak\w*|tap)\b/i, 'wrench'],
  [/\b(?:paint\w*|whitewash|wall\s*putty|polish\w*)\b/i, 'roller'],
  [/\b(?:driv\w*|car\b|cab|ride|chauffeur|bike)\b/i, 'car'],
  [/\b(?:cook\w*|chef|food|meal|tiffin|bak\w*|cake|catering)\b/i, 'utensils'],
  [/\b(?:hair\w*|salon|beauty|makeup|make-up|groom\w*|tailor\w*|stitch\w*|barber|nail)\b/i, 'scissors'],
  [/\b(?:garden\w*|plant\w*|lawn|landscap\w*)\b/i, 'leaf'],
  [/\b(?:fitness|gym|yoga|trainer|workout|zumba|dance)\b/i, 'dumbbell'],
  [/\b(?:writ\w*|content|blog|article|copy\w*|translat\w*|resume|cv|typing|data\s*entry)\b/i, 'edit'],
];

/** The icon the words of a title point to, or null (the caller then uses the category's icon). */
export function keywordIcon(title: string | null | undefined): IconName | null {
  const text = (title ?? '').toLowerCase();
  if (text) for (const [re, icon] of KEYWORD_ICON) if (re.test(text)) return icon;
  return null;
}
