import test from 'node:test';
import assert from 'node:assert/strict';
import { askBrief, askQuestions, briefToDescription, quantityFactor, titleFrom } from './taskBrief.ts';

const categoryOf = (prompt: string) => askBrief(prompt, [], 'friendly').category;
const wordsOf = (prompt: string) => JSON.stringify(askBrief(prompt, [], 'friendly')) + JSON.stringify(askQuestions(prompt));

test('a bare "phone" does not turn a post into phone repair (2026-10-28 phone run)', () => {
  for (const s of [
    'help me carry a sofa phone run',
    'Phone number list typing',
    'Answer a customer over the phone for two hours',
    'Collect my parcel from the post office, phone me when you reach',
  ]) {
    assert.notEqual(categoryOf(s), 'Repairs & Maintenance', s);
    assert.ok(!/phone or laptop repair/i.test(wordsOf(s)), s);
  }
});

test('real phone and laptop repairs are still recognised', () => {
  for (const s of [
    'my phone screen is cracked',
    'phone not charging, need repair',
    'please fix my phone',
    'iphone battery draining fast',
    'laptop is slow and hanging',
  ]) {
    assert.equal(categoryOf(s), 'Repairs & Maintenance', s);
  }
});

test('the usual price follows the quantity in the description (D6)', () => {
  assert.equal(quantityFactor('build a website').factor, 1);
  const two = quantityFactor('build a 2 pages website').factor;
  const ten = quantityFactor('build a 10 pages website').factor;
  assert.ok(two > 1 && ten > two, 'more pages cost more');
  assert.ok(ten < 10, 'but not in a straight line');
  assert.equal(quantityFactor('50000 pages').factor, 8, 'a typo cannot run away');
  assert.equal(quantityFactor('clean 3 rooms', true).factor, 1, 'BHK already counts the rooms');
  assert.match(quantityFactor('type 1500 words').note, /1500 words/);
  const small = askBrief('Build a 1 page website for my shop', [], 'friendly');
  const big = askBrief('Build a 12 pages website for my shop', [], 'friendly');
  assert.ok(big.budgetMaxInr > small.budgetMaxInr, 'the range moves with the size');
  assert.match(big.budgetWhy ?? '', /Scaled for 12 pages/);
});

test('Details always asks three or four questions, even when the request answers most of them', () => {
  for (const s of [
    'Fix the leaking kitchen tap at my home',
    'Servicing of my bike at home',
    'Deep clean my 2 BHK flat every week',
    'Type 20 pages from scanned images online',
    'Something strange and unclassifiable',
  ]) {
    const n = askQuestions(s).length;
    assert.ok(n >= 3 && n <= 4, `${s}: ${n} questions`);
  }
});

test('the general questions never repeat a question and still move the price', () => {
  const qs = askQuestions('Fix the leaking kitchen tap at my home').map((q) => q.question);
  assert.equal(new Set(qs).size, qs.length);
  const base = askBrief('Fix the leaking kitchen tap at my home', [], 'friendly');
  const big = askBrief('Fix the leaking kitchen tap at my home', [{ question: 'How big is the task?', answer: 'Large, most of a day or more' }], 'friendly');
  assert.ok(big.budgetMinInr > base.budgetMinInr, 'a bigger task costs more');
  assert.ok(big.bullets.some((b) => /^Task size: Large/.test(b)), 'the answer shows in the post');
});

// Owner video, 4 Dec 2026: "clean my vehicles" was asked "What kind of cleaning? (Deep cleaning, Only kitchen...)"
// and "How big is the place? 1 BHK...", "Vehicle cleaning" got repair facts, "Repair my door" got "Other".
// The questions must be about the thing in the request: the action AND its subject decide.
const HOUSE = /How big is the place|What kind of cleaning/;
const REPAIR = /What’s the problem|Can it be ridden or driven|What’s wrong with it|What’s the plumbing problem/;
const SUBJECTS: { say: string; category: string; asks: RegExp; never?: RegExp }[] = [
  // cleaning, of many different things
  { say: 'I want someone to clean my vehicles', category: 'Home Services', asks: /Which vehicle\?.*How many vehicles\?.*What kind of wash\?.*water and cleaning supplies/, never: new RegExp(`${HOUSE.source}|${REPAIR.source}`) },
  ...['clean my two-wheeler', 'clean my 4 wheeler', 'wash my auto rickshaw', 'wash my auto', 'clean my truck', 'wash our tempo'].map((say) => ({
    say,
    category: 'Home Services',
    asks: /What kind of wash\?/,
    never: /Which vehicle|How dirty|How big is the place/,
  })),
  { say: 'Vehicle cleaning', category: 'Home Services', asks: /What kind of wash\?/, never: new RegExp(`${HOUSE.source}|${REPAIR.source}`) },
  { say: 'car wash at home', category: 'Home Services', asks: /What kind of wash\?/, never: /Which vehicle|What’s the problem/ },
  { say: 'wash my bike every sunday', category: 'Home Services', asks: /What kind of wash\?/, never: /Which vehicle|What’s the problem/ },
  { say: 'Need someone to clean my two cars daily', category: 'Home Services', asks: /What kind of wash\?/, never: /How many vehicles|How big is the place/ },
  { say: 'water tank cleaning', category: 'Home Services', asks: /What kind of tank\?.*How big is the tank\?/, never: /plumbing problem|Who brings the parts|How big is the place/ },
  { say: 'clean the overhead tank on my roof', category: 'Home Services', asks: /How big is the tank\?/, never: HOUSE },
  { say: 'sofa cleaning', category: 'Home Services', asks: /Any stains or smell\?/, never: HOUSE },
  { say: 'shampoo my carpet and mattress', category: 'Home Services', asks: /Any stains or smell\?/, never: /What kind of help is this/ },
  { say: 'clean my shoes', category: 'Home Services', asks: /How many items\?.*Pick-up and drop\?/, never: HOUSE },
  { say: 'clean my aquarium', category: 'Home Services', asks: /How many items\?/, never: HOUSE },
  { say: 'wash my clothes', category: 'Home Services', asks: /How many clothes\?/, never: HOUSE },
  { say: 'laptop cleaning', category: 'Repairs & Maintenance', asks: /done at your place/, never: /What’s the problem|fixed/ },
  { say: 'kitchen chimney cleaning', category: 'Repairs & Maintenance', asks: /How old is it\?/, never: HOUSE },
  { say: 'bathe my dog', category: 'Home Services', asks: /Which pet\?/, never: new RegExp(`${HOUSE.source}|What does your pet need`) },
  { say: 'office cleaning', category: 'Home Services', asks: /How big is the place\?/ },
  { say: 'clean my kitchen and bathroom', category: 'Home Services', asks: /Who brings the cleaning supplies\?/ },
  { say: 'plumber to clean the blocked drain', category: 'Repairs & Maintenance', asks: /Who brings the parts\?/, never: /How many items/ },
  // tutoring and lessons
  { say: 'Math tutor for 6th kid', category: 'Tutoring & Education', asks: /Which level\?/, never: REPAIR },
  { say: 'need a tuition teacher for my daughter class 8 science', category: 'Tutoring & Education', asks: /Online or in person\?/ },
  { say: 'teach my son guitar', category: 'Tutoring & Education', asks: /What’s your level\?/ },
  // repairs: the thing picks the kind of repair
  { say: 'Repair my door', category: 'Home Services', asks: /What carpentry work is it\?/, never: /What kind of help is this/ },
  { say: 'fix my window', category: 'Home Services', asks: /What carpentry work is it\?/ },
  { say: 'fix the leaking tap in the bathroom', category: 'Repairs & Maintenance', asks: /Who brings the parts\?/ },
  { say: 'repair my fan', category: 'Repairs & Maintenance', asks: /What electrical work is needed\?/ },
  { say: 'fridge not cooling', category: 'Repairs & Maintenance', asks: /What’s wrong with it\?/, never: /AC/ },
  { say: 'laptop keyboard not working', category: 'Repairs & Maintenance', asks: /What’s the problem\?/, never: /learn|level/ },
  { say: 'my bike won’t start', category: 'Repairs & Maintenance', asks: /Can it be ridden or driven\?/ },
  { say: 'paint my car', category: 'Repairs & Maintenance', asks: /Can it be ridden or driven\?/, never: /What needs painting|Who buys the paint/ },
  { say: 'repair my watch', category: 'Repairs & Maintenance', asks: /What kind of help is this\?/ },
  // everything else
  { say: 'deliver a parcel to Koramangala', category: 'Errands & Delivery', asks: /What’s being moved\?/ },
  { say: 'pick up my bike from the service centre and drop it home', category: 'Errands & Delivery', asks: /What’s being moved\?/, never: REPAIR },
  { say: 'buy medicines from the pharmacy', category: 'Shopping & Sourcing', asks: /What should they buy\?/ },
  { say: 'Photographer for my birthday party', category: 'Photo & Video', asks: /Photos, video or both\?/ },
  { say: 'photographer to shoot my car for an online sale', category: 'Photo & Video', asks: /Photos, video or both\?/, never: REPAIR },
  { say: 'write a blog post about travel', category: 'Writing & Content', asks: /What tone\?/ },
  { say: 'translate my car documents to english', category: 'Writing & Content', asks: /From which language to which\?/, never: REPAIR },
  { say: 'write product descriptions for my car wash business', category: 'Writing & Content', asks: /What tone\?/, never: /wash\?/ },
  { say: 'need a driver to drive my car to the airport', category: 'Errands & Delivery', asks: /What kind of trip\?/, never: REPAIR },
  { say: 'move my sofa to another room', category: 'Home Services', asks: /What are you moving\?/, never: /stains/ },
  { say: 'Paint my bedroom walls and fix the cracks near the window frame', category: 'Home Services', asks: /Who buys the paint\?/, never: /carpentry/ },
  // nothing fits: neutral questions that suit any task, never about some unrelated thing
  { say: 'something random for me please', category: 'Other', asks: /What kind of help is this\?.*Where should it happen\?.*How long might it take\?/ },
];

test('the questions and the category are about what was typed (owner video, 4 Dec 2026)', () => {
  assert.ok(SUBJECTS.length >= 30);
  for (const row of SUBJECTS) {
    const asked = askQuestions(row.say).map((q) => q.question).join(' / ');
    assert.equal(categoryOf(row.say), row.category, `${row.say}: category`);
    assert.match(asked, row.asks, `${row.say}: ${asked}`);
    if (row.never) assert.doesNotMatch(asked, row.never, `${row.say}: ${asked}`);
  }
});

test('the written post follows the same subject: a vehicle wash reads as one, not as a repair', () => {
  const answers = [
    { question: 'Which vehicle?', answer: 'Car' },
    { question: 'How many vehicles?', answer: '2' },
    { question: 'What kind of wash?', answer: 'Inside and outside' },
  ];
  const b = askBrief('I want someone to clean my vehicles', answers, 'detailed');
  const all = JSON.stringify(b);
  assert.equal(b.title, 'Clean my vehicles');
  assert.match(all, /Vehicle: Car/);
  assert.match(all, /Quantity: 2/);
  assert.match(all, /Wash: Inside and outside/);
  assert.match(b.summary, /vehicle cleaning/);
  assert.ok(b.bullets.some((x) => /shampoo|microfibre/i.test(x)), 'the checklist is about washing a vehicle');
  assert.doesNotMatch(all, /repair|mechanic|parts|Problem:|BHK/i);
  // Two vehicles cost more than one.
  const one = askBrief('I want someone to clean my vehicles', [{ question: 'How many vehicles?', answer: 'Just one' }], 'friendly');
  assert.ok(b.budgetMaxInr > one.budgetMaxInr);
  // A door repair is carpentry, with carpentry lines, not "Other".
  const door = askBrief('Repair my door', [], 'friendly');
  assert.equal(door.category, 'Home Services');
  assert.match(JSON.stringify(door), /carpentry/i);
});

test('every question a topic asks is one the post can label', () => {
  for (const say of ['clean my vehicles', 'water tank cleaning', 'sofa cleaning', 'clean my shoes']) {
    for (const q of askQuestions(say)) {
      const b = askBrief(say, [{ question: q.question, answer: q.options[0]! }], 'friendly');
      assert.ok(b.bullets.some((x) => x.endsWith(`: ${q.options[0]}`) && !x.startsWith('Details:')), `${say}: ${q.question}`);
    }
  }
});

test('the written title is a whole title, not cut at "and…" (plan 1.9 bug 8)', () => {
  assert.equal(
    titleFrom('Need a deep cleaning of my 2BHK flat including kitchen and bathrooms'),
    'Deep cleaning of my 2BHK flat including kitchen and bathrooms',
  );
  const long = titleFrom(
    'Please I need someone to shift my furniture from Kondapur to Gachibowli with a small truck and two helpers on Sunday morning',
  );
  assert.ok(long.length <= 80, long);
  assert.ok(!/…$/.test(long), long);
  assert.ok(!/\s(and|with|to|on|a)$/i.test(long), long);
  assert.equal(titleFrom('Paint my bedroom walls, the colour is light blue, and also fix the cracks near the window frame please'), 'Paint my bedroom walls, the colour is light blue');
});

test('"I need my bike washed" is titled by what to do', () => {
  assert.equal(titleFrom('I need my bike washed'), 'Wash my bike');
  assert.equal(titleFrom('Please I want our water tank cleaned today'), 'Clean our water tank today');
  assert.equal(titleFrom('I need my fan fixed'), 'Fix my fan');
});

test('a Hunt post asks for finds: no offers, visits or proof of work (owner, 7 Dec 2026)', () => {
  const prompt = 'Find a blue Milton steel bottle urgently';
  for (const style of ['friendly', 'casual', 'short', 'detailed'] as const) {
    const text = briefToDescription(askBrief(prompt, [], style, true));
    assert.match(text, /send your find as soon as you have it/);
    assert.match(text, /only if it matches what I asked for/);
    assert.doesNotMatch(text, /offer|proof|before starting|do the work/i);
  }
  assert.match(briefToDescription(askBrief(prompt, [], 'friendly')), /send an offer/);
});
