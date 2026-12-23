/**
 * The public inner pages (plan task 4.3): how it works, earn, categories, fees, safety, the help centre, about and the
 * area form. Plain static HTML and CSS, no app JavaScript (the form has one small file, public/area-form.js), so Google
 * and link previews read real words and the pages open fast. "/" stays the app, so no sign-in address or shared link
 * has to change; /about says in plain words what TaskDrop is.
 *
 * It extends web-route-pages.mjs (the one place that writes the website's pages): run() there calls
 * `renderPublicPage` for each entry of PUBLIC_PAGES and writes dist/<file>, lists them in sitemap.xml and the
 * Cloudflare `_headers` file. Nothing here is typed by hand that the app already says:
 *   - fees and days: FEES and TIMING from packages/rules (public-pages.test.mjs fails if page text and FEES disagree)
 *   - steps: lib/walkthrough.ts (the app's own "How TaskDrop works")
 *   - answers: lib/helpArticles.ts; safety words and the not-allowed list: legal/disputePolicy.ts
 *   - categories: lib/taskBrief/categories.ts, the list people pick from when they post
 *   - colours: theme.ts (Hire jade, Earn royal blue); the public email: web-env-guard.mjs
 * Payment words are the Terms and Help words: the customer's money is held by TaskDrop until the work is approved,
 * then TaskDrop sends the worker's share to their UPI or bank, usually within one working day. No wallet, no
 * withdrawal. System fonts only.
 *
 * The three address lists must agree: PUBLIC_PAGES here, STATIC_PAGE_PATHS in src/navigation/webAddress.ts
 * (the app treats them as known addresses) and the Cloudflare headers (scripts/lib/cloudflare-headers.mjs).
 */
import { FEES, TIMING, indianDigits } from '../../../packages/rules/src/index.ts';
import { dark, light } from '../src/theme.ts';
import { WALK_STEPS } from '../src/lib/walkthrough.ts';
import { CATEGORIES, categorySlug } from '../src/lib/taskBrief/categories.ts';
import { CATEGORY_PAGES, CITY_PAGE } from './category-pages.mjs';
import { GUIDES_HUB, GUIDE_PAGES, guideLinks } from './guide-pages.mjs';
import { HELP_ARTICLES, HELP_TOPICS } from '../src/lib/helpArticles.ts';
import { DISPUTE_ACK_HOURS, DISPUTE_DECIDE_WORKING_DAYS, NOT_ALLOWED, SAFETY_CARD, SAFETY_CARD_TITLE } from '../src/legal/disputePolicy.ts';
import { PUBLIC_EMAIL } from './web-env-guard.mjs';

export const TAGLINE = 'Ask for anything. Someone gets it done for you.';

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
/** JSON that is safe inside a <script> element. */
const scriptJson = (v) => JSON.stringify(v).replace(/</g, '\\u003c');
/** 0.1 -> "10%", 0.03 -> "3%", 0.055 -> "5.5%" (the app's own rule, PricingScreen). */
export const pct = (n) => `${Math.round(n * 1000) / 10}%`;
const days = (n) => `${n} day${n === 1 ? '' : 's'}`;

const SERVICE = pct(FEES.POSTER_SERVICE_FEE_PCT);
const COMMISSION = pct(FEES.WORKER_COMMISSION_PCT);
const FINE = pct(FEES.POST_START_CANCEL_PENALTY_PCT);
const REVIEW = days(TIMING.REVIEW_WINDOW_DAYS);

// ---------------------------------------------------------------- the words

/** The app's own sentences, looked up by id so they are never retyped. */
const article = (id) => {
  const a = HELP_ARTICLES.find((x) => x.id === id);
  if (!a) throw new Error(`help article "${id}" not found in lib/helpArticles.ts`);
  return a;
};

/** Question and answer of one help article. The answer is its paragraphs. */
const faqOf = (id) => {
  const a = article(id);
  if (a.body.some((p) => /^(•|\d+\.) /m.test(p))) throw new Error(`help article "${id}" has a list: it cannot be a FAQ answer`);
  return { q: a.title, a: a.body };
};

/** The questions on /help-centre, by topic, in the order of the app's help centre. */
const HELP_QUESTIONS = {
  payments: ['money-protected', 'how-to-pay', 'payment-problem'],
  posting: ['post-how', 'post-offers', 'cancel'],
  earning: ['make-offer', 'hand-in-work', 'get-paid', 'setup-get-paid'],
  problems: ['not-what-asked', 'contact-support'],
  safety: ['danger'],
  account: ['no-code', 'delete-account', 'age'],
};

const FINE_TEXT = 'Paid to the worker for the time they already put in; the rest of what was paid goes back to the card or UPI it came from. Cancelling before work starts, or when the worker is late, costs nothing.';

/** The fee page's cards, from FEES (PricingScreen's sentences). */
export function feeCards() {
  return [
    {
      tone: 'hire',
      figure: SERVICE,
      title: `${SERVICE} when you hire`,
      body: 'Added on top of the offer you accept, and paid together with it. Nothing is charged for posting.',
    },
    {
      tone: 'earn',
      figure: COMMISSION,
      title: `${COMMISSION} when you earn`,
      body: 'Taken from the task’s price when the customer releases payment. Making offers is always free.',
    },
    {
      tone: 'plain',
      figure: FINE,
      title: `${FINE} if you cancel after work starts`,
      body: FINE_TEXT,
    },
  ];
}

/** An offer of ₹1,000 worked through FEES. */
export function feeExample(offer = 1000) {
  return {
    offer,
    customerPays: Math.round(offer * (1 + FEES.POSTER_SERVICE_FEE_PCT)),
    workerGets: Math.round(offer * (1 - FEES.WORKER_COMMISSION_PCT)),
  };
}
const rupees = (n) => `₹${indianDigits(n)}`;

const FEE_QUESTIONS = [
  { q: 'Do I pay anything to join, post a task or make an offer?', a: ['No. TaskDrop is free to join and free to use. You only pay when money moves.'] },
  { q: 'What happens to the money while the work is done?', a: ['TaskDrop holds the customer’s money until they approve the work, then the worker’s share is released.'] },
  {
    q: 'When does the worker get paid?',
    a: [`When the customer approves the work, or does not answer within ${REVIEW}, TaskDrop sends the worker’s share to their UPI or bank. Usually within one working day after that.`],
  },
];

/** Examples for each category people can post in ("Other" is the line under the list). */
export const CATEGORY_EXAMPLES = {
  'Home Services': { where: 'Nearby', examples: 'A deep clean, a kitchen tap fitted, curtains put up' },
  'Repairs & Maintenance': { where: 'Nearby', examples: 'A scooter that will not start, a fan that wobbles, a door lock' },
  'Errands & Delivery': { where: 'Nearby', examples: 'Collect a parcel, stand in a queue, drop off documents' },
  'Shopping & Sourcing': { where: 'Nearby or online', examples: 'Find a spare part, compare prices at three shops' },
  'Local Checks & Info': { where: 'Nearby', examples: 'Visit a flat before you rent it and send photos and a video' },
  'Tech & Websites': { where: 'Online', examples: 'Fix a website problem, build a one-page portfolio' },
  'Design & Creative': { where: 'Online', examples: 'A logo, a wedding invite, a shop banner' },
  'Writing & Content': { where: 'Online', examples: 'Product descriptions, a translation from English to Hindi' },
  'Photo & Video': { where: 'Nearby or online', examples: 'Film a small event, edit footage into a 30-second reel' },
  'Tutoring & Education': { where: 'Nearby or online', examples: 'Maths help before an exam, a revision plan' },
  'Career & Resume': { where: 'Online', examples: 'A resume review, a practice interview' },
  'Business & Consulting': { where: 'Online', examples: 'Advice from someone who has already done it' },
  'Events & Planning': { where: 'Nearby', examples: 'Someone to manage vendors on your wedding day' },
  'Admin & Data Entry': { where: 'Online', examples: 'Type up a list, sort an inbox, fill a spreadsheet' },
};
/** The page's cards, in the order of the app's own list. */
export const categoryCards = () =>
  CATEGORIES.filter((c) => c !== 'Other').map((c) => {
    const e = CATEGORY_EXAMPLES[c];
    if (!e) throw new Error(`category "${c}" has no example in public-pages.mjs`);
    return { title: c, text: `${e.where}. ${e.examples}.`, href: `/categories/${categorySlug(c)}` };
  });

/**
 * Real app screens (from assets/walkthrough, names and prices are made up), as files in public/screens. Not used: the
 * screens that show how many workers or tasks are near, because those counts come from the test site,
 * and screens with the old Wallet tab.
 */
export const SCREENS = {
  post: { file: 'taskdrop-post-a-task.webp', alt: 'TaskDrop new task screen with the words "Kitchen tap is leaking, need a plumber today"', caption: 'Say what you need in your own words.' },
  offers: { file: 'taskdrop-compare-offers.webp', alt: 'TaskDrop offers screen listing workers with their price, rating and a Choose this offer button', caption: 'Compare price, rating and time.' },
  approve: { file: 'taskdrop-approve-work.webp', alt: 'TaskDrop review screen with Approve and release payment, Ask for changes and Report a problem', caption: 'Approve, ask for changes or report a problem.' },
  price: { file: 'taskdrop-send-your-price.webp', alt: 'TaskDrop offer screen where a worker accepts the posted price or sends a counteroffer', caption: 'Accept the price or send your own.' },
  earnings: { file: 'taskdrop-see-what-you-earn.webp', alt: 'TaskDrop task screen for a worker showing the offer, the fee and what the worker earns', caption: 'See what you earn after the fee.' },
  proof: { file: 'taskdrop-send-proof.webp', alt: 'TaskDrop screen where a worker writes what was done, adds photos and marks the work done', caption: 'Say what you did and add photos.' },
};
const screens = (heading, keys, extra = {}) => ({ kind: 'screens', heading, screens: keys.map((k) => SCREENS[k]), ...extra });

// ---------------------------------------------------------------- the pages

/**
 * Every page: its address, file, title (about 60 characters), description (about 150), one h1, and its tone
 * (hire = jade, earn = royal blue). `build` returns the sections; renderPublicPage turns them into HTML.
 */
export const PUBLIC_PAGES = [
  {
    path: '/how-it-works',
    file: 'how-it-works.html',
    nav: 'How it works',
    tone: 'hire',
    title: 'How TaskDrop works: post a task, compare offers, approve',
    description: 'See how TaskDrop works for customers and workers: say what you need, compare offers, pay safely, approve the work, and get it done.',
    h1: 'How TaskDrop works',
    lead: 'One account does both. Ask for anything when you need help, or switch to Earn when you want work. Tasks can be done nearby or online, from anywhere.',
    ctas: [{ label: 'Post a task', href: '/post' }, { label: 'Find tasks', href: '/find-work', earn: true }],
    sections: () => [
      { kind: 'steps', id: 'hire', heading: 'If you need something done', tone: 'hire', steps: WALK_STEPS.hire.map((s) => ({ title: s.title, text: s.body })), howTo: 'How to get a task done on TaskDrop' },
      screens('What hiring looks like in the app', ['post', 'offers', 'approve']),
      { kind: 'steps', id: 'earn', heading: 'If you want to earn', tone: 'earn', band: true, steps: WALK_STEPS.earn.map((s) => ({ title: s.title, text: s.body })) },
      screens('What earning looks like in the app', ['price', 'earnings', 'proof']),
      {
        kind: 'links',
        heading: 'More',
        links: [
          { label: 'What people ask for', text: 'See the categories.', href: '/categories' },
          { label: 'What it costs', text: 'See the fees.', href: '/pricing' },
          { label: 'Staying safe', text: 'See how money and people are protected.', href: '/safety' },
        ],
      },
    ],
  },
  {
    path: '/earn',
    file: 'earn.html',
    nav: 'Earn',
    tone: 'earn',
    title: 'Earn with TaskDrop: find tasks, set your price, get paid',
    description: 'Find tasks near you or online, send your own price, and get paid to your UPI or bank after the customer approves. Making offers is always free.',
    h1: 'Earn with TaskDrop',
    lead: 'Do the tasks you are good at, nearby or online from anywhere. The money is held before you start.',
    ctas: [{ label: 'Find tasks', href: '/find-work', earn: true }],
    sections: () => [
      {
        kind: 'cards',
        heading: 'Why people earn here',
        tone: 'earn',
        cards: [
          { title: 'You set your price', text: 'Accept the posted price or send your own. Making offers is always free.' },
          { title: WALK_STEPS.earn[2].title, text: WALK_STEPS.earn[2].body },
          { title: 'Paid to your UPI or bank', text: article('get-paid').body[0] },
        ],
      },
      { kind: 'steps', id: 'steps', heading: 'How earning works', tone: 'earn', band: true, steps: WALK_STEPS.earn.map((s) => ({ title: s.title, text: s.body })) },
      screens('What it looks like in the app', ['price', 'earnings', 'proof']),
      {
        kind: 'text',
        heading: 'What it costs',
        figure: COMMISSION,
        tone: 'earn',
        paragraphs: ['Taken from the task’s price when the customer releases payment. Joining and making offers is free.', article('setup-get-paid').body[0]],
        links: [{ label: 'See the fees', href: '/pricing' }],
      },
      guideLinks('Guides for earning', ['earn-money-hyderabad-without-investment', 'online-task-scam'], { band: true }),
    ],
  },
  {
    path: '/categories',
    file: 'categories.html',
    nav: 'Categories',
    tone: 'hire',
    title: 'TaskDrop categories: what you can ask for, nearby or online',
    description: 'Repairs, errands, design, tutoring and more: the kinds of tasks people post on TaskDrop, with examples, nearby or online from anywhere.',
    h1: 'What you can ask for',
    lead: 'Pick the closest one when you post, or just say what you need in your own words.',
    ctas: [{ label: 'Post a task', href: '/post' }, { label: 'Find tasks', href: '/find-work', earn: true }],
    sections: () => [
      { kind: 'cards', heading: 'Categories', tone: 'hire', cards: categoryCards() },
      {
        kind: 'text',
        heading: 'Something else?',
        tone: 'hire',
        band: true,
        paragraphs: ['Ask anyway. If it is legal and safe, you can post it under “Other”.'],
        links: [{ label: 'What tasks are not allowed', href: '/safety' }],
      },
      guideLinks('Guides for hiring', ['pay-someone-to-stand-in-queue', 'house-shifting-checklist', 'urban-company-alternative-hyderabad', 'taskrabbit-alternative-india']),
    ],
  },
  {
    path: '/pricing',
    file: 'pricing.html',
    nav: 'Fees',
    tone: 'hire',
    title: `TaskDrop fees: ${SERVICE} to hire, ${COMMISSION} to earn, free to post`,
    description: `What TaskDrop takes and when: a ${SERVICE} service fee when you hire, ${COMMISSION} when you earn, and a ${FINE} fine only if you cancel after work starts.`,
    h1: 'Fees, shown plainly',
    lead: 'Here is what TaskDrop takes, and when.',
    ctas: [],
    sections: () => [
      { kind: 'feeCards', heading: 'The three fees', cards: feeCards() },
      { kind: 'example', heading: 'A worked example', example: feeExample() },
      { kind: 'faq', id: 'questions', heading: 'Questions', band: true, items: FEE_QUESTIONS, schema: true },
    ],
  },
  {
    path: '/safety',
    file: 'safety.html',
    nav: 'Safety',
    tone: 'hire',
    title: 'Safety on TaskDrop: held payments, reports and support',
    description: 'How TaskDrop keeps money and people protected: payments are held until you approve, private details unlock when work starts, and you can report a problem.',
    h1: 'How TaskDrop keeps you safe',
    lead: 'Money and people are protected before work begins.',
    ctas: [],
    sections: () => [
      {
        kind: 'cards',
        heading: 'Before work starts',
        tone: 'hire',
        cards: [
          { title: 'Your money is held', text: 'TaskDrop holds the customer’s money until they approve the work, then the worker’s share is released. Nobody is paid before the work is done.' },
          { title: 'Private until work starts', text: 'Only the area name shows until you pick a worker; your exact address and contact details are shared when work starts, and the worker stops seeing the address once the task is finished and paid.' },
          { title: 'People 18 and over', text: article('age').body[0] },
        ],
      },
      { kind: 'list', heading: SAFETY_CARD_TITLE.replace(/\bjob\b/g, 'task'), ordered: true, items: SAFETY_CARD, band: true },
      {
        kind: 'text',
        heading: 'If something goes wrong',
        tone: 'hire',
        paragraphs: [
          'Tap Report a problem on the task. You can do this until the payment is released; after that the task is closed. The payment stays held while the team looks: nobody is paid and nobody is refunded until we decide.',
          `We aim to acknowledge your report within ${DISPUTE_ACK_HOURS} hours and decide within ${DISPUTE_DECIDE_WORKING_DAYS} working days.`,
          'The decision is that the worker is paid, or the customer is refunded what they paid for the task including the service fee, or the money is split between them.',
        ],
        links: [{ label: 'Help centre', href: '/help-centre' }],
      },
      { kind: 'list', heading: 'What tasks are not allowed', intro: 'You cannot post, offer or ask for:', items: NOT_ALLOWED.map((x) => x.replace(/[;.]$/, '')), band: true },
      guideLinks('Guide', ['online-task-scam']),
      { kind: 'alert', heading: 'In danger right now?', text: article('danger').body[0], link: { label: 'Call 112', href: 'tel:112' } },
    ],
  },
  {
    path: '/help-centre',
    file: 'help-centre.html',
    nav: 'Help',
    tone: 'hire',
    title: 'TaskDrop Help Centre: payments, tasks, safety, sign-in',
    description: 'Short answers on paying for a task, doing tasks and getting paid, problems, safety and your account, and how to write to the TaskDrop team.',
    h1: 'Help and contact',
    lead: 'Short answers first. If they do not help, write to us.',
    ctas: [],
    sections: () => [
      ...HELP_TOPICS.map((t, i) => ({
        kind: 'faq',
        id: t.key,
        heading: t.label,
        band: i % 2 === 1,
        items: HELP_QUESTIONS[t.key].map(faqOf),
        schema: true,
      })),
      {
        kind: 'contact',
        heading: 'Write to us',
        email: PUBLIC_EMAIL,
        text: 'Signed in? Open Help in the app to write to the team with your task attached.',
        links: [
          { label: 'Help and support', href: '/support' },
          { label: 'Contact us', href: '/contact-us' },
        ],
      },
    ],
  },
  {
    path: '/about',
    file: 'about.html',
    nav: 'About',
    footerOnly: true,
    tone: 'hire',
    title: 'About TaskDrop: ask for anything, nearby or online',
    description: 'TaskDrop is an app and website where you ask for anything in plain words, people send offers, and your money is held until you approve the work.',
    h1: 'What TaskDrop is',
    lead: 'TaskDrop is an Indian app and website for getting any task done, nearby or online. You say what you need, people send offers, and your money is held until you approve the work.',
    ctas: [{ label: 'Post a task', href: '/post' }, { label: 'Find tasks', href: '/find-work', earn: true }],
    sections: () => [
      {
        kind: 'cards',
        heading: 'In short',
        tone: 'hire',
        cards: [
          { title: 'Say what you need', text: 'Post a task in plain words. It can be nearby, like fixing a tap, or online, like designing a logo.' },
          { title: 'Pick the person', text: 'People send offers with their own price. Choose by their rating and the tasks they have finished.' },
          { title: 'Approve when it is right', text: 'TaskDrop holds your money until you approve the work, then the worker’s share is released.' },
        ],
      },
      screens('What it looks like', ['post', 'offers', 'approve']),
      {
        kind: 'text',
        heading: 'One account does both',
        tone: 'hire',
        band: true,
        paragraphs: ['Ask for help today and earn tomorrow with the same account. TaskDrop is for people aged 18 and over, and it starts in India.'],
      },
      {
        kind: 'links',
        heading: 'Read more',
        links: [
          { label: 'How it works', text: 'Each step, for customers and workers.', href: '/how-it-works' },
          { label: 'Categories', text: 'The kinds of tasks people post.', href: '/categories' },
          { label: 'Request your area', text: 'Tell us where you want TaskDrop.', href: '/request-your-area' },
          { label: 'Guides', text: 'Hiring, earning and staying safe.', href: '/guides' },
        ],
      },
      {
        kind: 'faq',
        id: 'questions',
        heading: 'Questions about TaskDrop',
        band: true,
        schema: true,
        items: [
          { q: 'Is TaskDrop a to-do list app?', a: ['No. Other products use a similar name for lists and team planning. This TaskDrop is where people in India ask for a real task to be done and pay the person who does it.'] },
          { q: 'Where does TaskDrop work?', a: ['Online tasks work from anywhere. Nearby tasks start in Hyderabad and open in more places one by one.'] },
          { q: 'What does TaskDrop cost?', a: [`Joining, posting and sending offers is free. A customer pays a ${SERVICE} service fee on top of the offer they accept, and ${COMMISSION} is taken from the worker’s price when it is paid.`] },
        ],
      },
    ],
  },
  {
    path: '/request-your-area',
    file: 'request-your-area.html',
    nav: 'Request your area',
    footerOnly: true,
    tone: 'hire',
    title: 'Request TaskDrop in your area: tell us your city',
    description: 'Want TaskDrop near you? Tell us your city or area and whether you want to hire or earn. Online tasks already work from anywhere.',
    h1: 'Request TaskDrop in your area',
    lead: 'Nearby tasks start city by city. Online tasks work from anywhere today.',
    ctas: [],
    sections: () => [{ kind: 'areaForm', heading: 'Where do you want TaskDrop?' }],
  },
  // the category pages (listed: false keeps them out of the menu and the footer) and the Hyderabad page (footer only)
  ...CATEGORY_PAGES,
  CITY_PAGE,
  // the guides (plan 4.12): the hub is in the footer, each guide is linked from the hub and from related pages
  GUIDES_HUB,
  ...GUIDE_PAGES,
];

/** Paths of the public pages, for the places that must agree on them. */
export const PUBLIC_PAGE_PATHS = PUBLIC_PAGES.map((p) => p.path);

const FOOTER_LINKS = [
  { label: 'Terms', href: '/terms' },
  { label: 'Privacy', href: '/privacy' },
  { label: 'Refunds', href: '/refunds' },
  { label: 'Contact us', href: '/contact-us' },
  { label: 'Help and support', href: '/support' },
  { label: 'Copyright', href: '/copyright' },
  { label: 'Get the Android app', href: '/get' },
];

// ---------------------------------------------------------------- the look

const vars = (p) =>
  `--bg:${p.bg};--surface:${p.surface};--surface2:${p.surface2};--line:${p.line};--ink:${p.ink};--text:${p.text};--muted:${p.muted};--signal:${p.signalDeep};--signalSoft:${p.signalSoft}`;

/** Hire = jade, Earn = royal blue (theme.ts `purple`, "the Earn blue"). White text only on deep shades, 4.5:1 or more. */
export const TONES = {
  light: {
    hire: { t: light.accentDeep, soft: light.accentSoft, border: light.accentBorder, btn: light.btn, onBtn: light.onBtn, hero1: light.heroMid, hero2: light.heroTo },
    earn: { t: light.purpleDeep, soft: light.purpleSoft, border: light.purple, btn: light.purpleFill, onBtn: '#FFFFFF', hero1: light.purple, hero2: light.purpleDeep },
  },
  dark: {
    hire: { t: dark.accentDeep, soft: dark.accentSoft, border: dark.accentBorder, btn: dark.btn, onBtn: dark.onBtn, hero1: dark.heroMid, hero2: dark.heroTo },
    earn: { t: dark.purpleDeep, soft: dark.purpleSoft, border: dark.purpleFill, btn: dark.purple, onBtn: dark.bg, hero1: light.purpleDeep, hero2: dark.purpleSoft },
  },
};
const toneVars = (t) => `--t:${t.t};--tsoft:${t.soft};--tborder:${t.border};--btn:${t.btn};--onbtn:${t.onBtn};--h1:${t.hero1};--h2:${t.hero2}`;
const toneBlock = (scheme) =>
  `.hire{${toneVars(TONES[scheme].hire)}}.earn{${toneVars(TONES[scheme].earn)}}`;

export const CSS = `:root{color-scheme:light dark;${vars(light)};--pad:16px;--font:system-ui,-apple-system,"Segoe UI",Roboto,"Helvetica Neue",Arial,sans-serif}
${toneBlock('light')}
@media (prefers-color-scheme:dark){:root{${vars(dark)}}${toneBlock('dark')}}
@media (min-width:720px){:root{--pad:32px}}
*{box-sizing:border-box}
html{-webkit-text-size-adjust:100%}
body{margin:0;background:var(--bg);color:var(--text);font:400 16px/1.6 var(--font);overflow-wrap:break-word}
h1,h2,h3{color:var(--ink);margin:0;letter-spacing:-.02em;line-height:1.2}
p{margin:0 0 12px}
a{color:var(--t)}
a:focus-visible,summary:focus-visible{outline:3px solid var(--t);outline-offset:2px}
.skip{position:absolute;left:-999px;top:8px;background:var(--surface);color:var(--ink);padding:8px 12px;border-radius:8px;z-index:5}
.skip:focus{left:8px}
.wrap{max-width:1080px;margin:0 auto;padding:0 var(--pad)}
header.top{background:var(--surface);border-bottom:1px solid var(--line)}
.bar{display:flex;flex-wrap:wrap;align-items:center;gap:8px 16px;padding:12px 0}
.logo{display:flex;align-items:center;gap:8px;font-weight:800;font-size:20px;letter-spacing:-.04em;color:var(--ink);text-decoration:none}
.logo svg{flex:none}
.logo b{font-weight:800}
.logo span{color:var(--accent,#0E8F72)}
nav.main{display:flex;flex-wrap:wrap;gap:4px 16px;margin-left:auto;font-weight:600;font-size:15px}
@media (max-width:719px){.bar .btn{margin-left:auto;padding:10px 14px}nav.main{order:1;width:100%;margin-left:0}}
nav.main a{color:var(--text);text-decoration:none;padding:6px 0}
nav.main a[aria-current="page"]{color:var(--ink);box-shadow:inset 0 -2px 0 var(--t)}
.btn{display:inline-block;border-radius:12px;padding:12px 18px;font-weight:800;font-size:15px;text-decoration:none;background:var(--btn);color:var(--onbtn);min-height:44px}
.btn.ghost{background:transparent;color:#fff;border:1.5px solid rgba(255,255,255,.7)}
.crumb{font-size:13px;color:var(--muted);padding:12px 0 0}
.crumb a{color:inherit}
.hero .crumb{color:#fff;padding:0 0 12px}
.hero{background:linear-gradient(135deg,var(--h1),var(--h2));color:#fff;padding:36px 0 40px}
.hero h1{color:#fff;font-size:clamp(28px,6vw,40px);max-width:680px}
.hero p{color:#fff;font-size:17px;max-width:600px;margin:12px 0 0}
.hero .row{display:flex;flex-wrap:wrap;gap:10px;margin-top:22px}
.hero .btn{background:#fff;color:var(--h2)}
.hero .btn.ghost{background:transparent;color:#fff}
.sec{padding:32px 0}
.band{background:var(--surface);border-top:1px solid var(--line);border-bottom:1px solid var(--line)}
.sec h2{font-size:clamp(21px,4vw,26px);margin-bottom:12px}
.sec .intro{max-width:640px}
.grid{display:grid;gap:14px;grid-template-columns:repeat(auto-fit,minmax(min(100%,250px),1fr))}
.card{background:var(--surface);border:1px solid var(--line);border-radius:16px;padding:18px;min-width:0}
.band .card{background:var(--bg)}
.card h3{font-size:17px;margin-bottom:6px}
.card p{margin:0;font-size:15px;color:var(--muted)}
.tone-card{background:var(--tsoft)!important;border-color:var(--tborder)}
.tone-card p{color:var(--text)}
.num{display:inline-flex;align-items:center;justify-content:center;width:30px;height:30px;border-radius:50%;background:var(--btn);color:var(--onbtn);font-weight:800;margin-bottom:8px}
.fig{font-size:36px;font-weight:800;color:var(--t);letter-spacing:-.04em;line-height:1.1;margin-bottom:4px}
.rows{display:grid;gap:0;margin:0;padding:0;list-style:none}
.rows li{display:flex;flex-wrap:wrap;justify-content:space-between;gap:4px 16px;padding:12px 0;border-bottom:1px solid var(--line)}
.rows li:last-child{border-bottom:0}
.rows b{color:var(--ink)}
ol.plain,ul.plain{margin:0;padding-left:22px}
ol.plain li,ul.plain li{margin-bottom:8px}
.qa h3{font-size:17px;margin:18px 0 6px}
.qa h3:first-of-type{margin-top:0}
.qa p{max-width:720px}
.scroll{overflow-x:auto;border:1px solid var(--line);border-radius:16px;background:var(--bg)}
.scroll:focus-visible{outline:3px solid var(--t);outline-offset:2px}
table{border-collapse:collapse;width:100%;min-width:560px;font-size:15px}
th,td{text-align:left;vertical-align:top;padding:12px 14px;border-bottom:1px solid var(--line)}
thead th{color:var(--ink);background:var(--surface2)}
tbody th{color:var(--ink);font-weight:700}
tbody tr:last-child>*{border-bottom:0}
.after{margin:14px 0 0}
.note{font-size:14px;color:var(--muted)}
.screens{display:grid;gap:20px 16px;grid-template-columns:repeat(auto-fill,minmax(min(46%,210px),1fr));max-width:920px}
.screens figure{margin:0;min-width:0}
.screens img{display:block;width:100%;height:auto;border:1px solid var(--line);border-radius:18px}
.screens figcaption{margin-top:8px;font-size:14px;color:var(--text)}
.hero .by{font-size:14px;margin-top:14px}
.alert{border:1px solid var(--signal);background:var(--signalSoft);border-radius:16px;padding:16px}
.alert h2{font-size:18px;margin-bottom:6px}
.alert a{color:var(--signal);font-weight:800}
footer.foot{background:var(--surface2);padding:28px 0;font-size:14px;color:var(--muted)}
.foot .cols{display:grid;gap:18px;grid-template-columns:repeat(auto-fit,minmax(min(100%,200px),1fr))}
.foot a{display:block;color:var(--text);text-decoration:none;padding:3px 0}
.foot p{margin:0 0 6px}
.form{display:grid;gap:16px;max-width:480px}
.form label{display:block;font-weight:700;color:var(--ink);margin-bottom:6px}
.form input,.form select{width:100%;min-height:48px;padding:10px 12px;font:inherit;color:var(--ink);background:var(--surface);border:1px solid var(--muted);border-radius:12px}
.form :focus-visible{outline:3px solid var(--t);outline-offset:2px}
.form button{border:0;font-family:inherit;cursor:pointer;justify-self:start}
.form button:disabled{opacity:.6;cursor:default}
.form .hp{position:absolute;left:-9999px}
.form .note{font-size:14px;color:var(--muted);margin:0}
.status{min-height:24px;margin:0;font-weight:700;color:var(--t)}
.status.bad{color:var(--signal)}
@media (prefers-reduced-motion:no-preference){a,.btn{transition:opacity .15s}a:hover{opacity:.8}}`;

// ---------------------------------------------------------------- the HTML

const LOGO = '<svg width="28" height="28" viewBox="0 0 100 100" aria-hidden="true" focusable="false"><path d="M50 5C62 22 82 40 82 62A32 32 0 0 1 18 62C18 40 38 22 50 5Z" fill="#0E8F72"/><path d="M36 63l9 9 19-21" fill="none" stroke="#fff" stroke-width="7.5" stroke-linecap="round" stroke-linejoin="round"/></svg>';

const a = (href, text, extra = '') => `<a href="${esc(href)}"${extra}>${esc(text)}</a>`;
const paras = (list) => list.map((p) => `<p>${esc(p)}</p>`).join('');

/** 2026-12-23 -> "23 December 2026". */
const longDate = (iso) => new Date(`${iso}T00:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });

/** The visible text of a Q and A answer: its paragraphs joined by a blank line. FAQ data uses exactly this. */
export const answerText = (paragraphs) => paragraphs.join('\n');

const listLinks = (s) => (s.links ?? []).map((l) => `<p class="after">${a(l.href, l.label)}</p>`).join('');

function renderSection(s, ctx) {
  const open = (extraClass = '') => `<section class="sec${s.band ? ' band' : ''}${extraClass}"${s.id ? ` id="${esc(s.id)}"` : ''}><div class="wrap">`;
  const close = '</div></section>';
  const head = s.heading ? `<h2>${esc(s.heading)}</h2>` : '';
  switch (s.kind) {
    case 'steps':
      ctx.steps = s.howTo ? { name: s.howTo, steps: s.steps } : ctx.steps;
      return `${open()}${head}<div class="grid ${s.tone}">${s.steps
        .map((st, i) => `<div class="card"><div class="num">${i + 1}</div><h3>${esc(st.title)}</h3><p>${esc(st.text)}</p></div>`)
        .join('')}</div>${close}`;
    case 'cards':
      return `${open()}${head}<div class="grid ${s.tone}">${s.cards.map((c) => `<div class="card tone-card"><h3>${c.href ? a(c.href, c.title) : esc(c.title)}</h3><p>${esc(c.text)}</p></div>`).join('')}</div>${close}`;
    case 'feeCards':
      return `${open()}${head}<div class="grid">${s.cards
        .map((c) => `<div class="card ${c.tone === 'plain' ? 'hire' : c.tone} tone-card"><div class="fig">${esc(c.figure)}</div><h3>${esc(c.title)}</h3><p>${esc(c.body)}</p></div>`)
        .join('')}</div>${close}`;
    case 'example': {
      const e = s.example;
      return `${open(' band')}${head}<p class="intro">An accepted offer of ${esc(rupees(e.offer))}:</p><ul class="rows"><li><span>The customer pays the offer plus the ${esc(SERVICE)} service fee, held until they approve</span><b>${esc(rupees(e.customerPays))}</b></li><li><span>The worker gets the offer less the ${esc(COMMISSION)} fee, sent after approval</span><b>${esc(rupees(e.workerGets))}</b></li></ul>${close}`;
    }
    case 'text':
      return `${open()}${head}${s.figure ? `<div class="fig ${s.tone}">${esc(s.figure)}</div>` : ''}<div class="intro">${paras(s.paragraphs)}${(s.links ?? []).map((l) => `<p>${a(l.href, l.label)}</p>`).join('')}</div>${close}`;
    case 'list': {
      const tag = s.ordered ? 'ol' : 'ul';
      return `${open()}${head}${s.intro ? `<p>${esc(s.intro)}</p>` : ''}<${tag} class="plain">${s.items.map((i) => `<li>${esc(i)}</li>`).join('')}</${tag}>${listLinks(s)}${close}`;
    }
    case 'screens':
      return `${open()}${head}<div class="screens">${s.screens
        .map((x) => `<figure><img src="/screens/${esc(x.file)}" alt="${esc(x.alt)}" width="488" height="830" loading="lazy" decoding="async"><figcaption>${esc(x.caption)}</figcaption></figure>`)
        .join('')}</div><p class="after note">Names and prices in these pictures are examples.</p>${close}`;
    case 'table':
      // The first column names the row; on a phone the table scrolls sideways inside its own box, never the page.
      return `${open()}${head}${s.intro ? `<p class="intro">${esc(s.intro)}</p>` : ''}<div class="scroll" role="region" aria-label="${esc(s.heading)}" tabindex="0"><table><thead><tr>${s.head
        .map((h) => (h ? `<th scope="col">${esc(h)}</th>` : '<td></td>'))
        .join('')}</tr></thead><tbody>${s.rows.map(([first, ...rest]) => `<tr><th scope="row">${esc(first)}</th>${rest.map((c) => `<td>${esc(c)}</td>`).join('')}</tr>`).join('')}</tbody></table></div>${listLinks(s)}${close}`;
    case 'faq':
      if (s.schema) ctx.faq.push(...s.items);
      return `${open()}${head}<div class="qa">${s.items.map((i) => `<h3>${esc(i.q)}</h3>${paras(i.a)}`).join('')}</div>${close}`;
    case 'alert':
      return `<section class="sec"><div class="wrap"><div class="alert" role="note"><h2>${esc(s.heading)}</h2><p>${esc(s.text)}</p><p>${a(s.link.href, s.link.label)}</p></div></div></section>`;
    case 'contact':
      return `${open(' band')}${head}<p>Email ${a(`mailto:${s.email}`, s.email)}</p><p>${esc(s.text)}</p>${s.links.map((l) => `<p>${a(l.href, l.label)}</p>`).join('')}${close}`;
    case 'areaForm': {
      const write = `Email ${a(`mailto:${PUBLIC_EMAIL}`, PUBLIC_EMAIL)} with your city or area.`;
      if (!ctx.areaEndpoint) return `${open()}${head}<p>${write}</p>${close}`;
      ctx.script = '/area-form.js';
      // Switched on by area-form.js. The "website" field is hidden from people and catches robots.
      return [
        `${open()}${head}<form id="area-form" class="form hire" method="post" data-endpoint="${esc(ctx.areaEndpoint)}">`,
        '<div><label for="area">City or area</label><input id="area" name="area" maxlength="80" required autocomplete="address-level2" placeholder="Kondapur, Hyderabad"></div>',
        '<div><label for="interest">I want to</label><select id="interest" name="interest"><option value="hire">Get things done</option><option value="earn">Earn</option><option value="both">Both</option></select></div>',
        '<div class="hp" aria-hidden="true"><label for="website">Leave this empty</label><input id="website" name="website" tabindex="-1" autocomplete="off"></div>',
        '<button class="btn" type="submit" disabled>Request my area</button>',
        '<p id="area-status" class="status" role="status"></p><p class="note">We do not ask for your name, phone or email.</p></form>',
        `<noscript><p>${write}</p></noscript>${close}`,
      ].join('');
    }
    case 'links':
      return `${open()}${head}<div class="grid">${s.links.map((l) => `<div class="card"><h3>${a(l.href, l.label)}</h3><p>${esc(l.text)}</p></div>`).join('')}</div>${close}`;
    default:
      throw new Error(`unknown section kind "${s.kind}"`);
  }
}

/** Search-engine data, written only when the production address is known: breadcrumbs, HowTo and FAQ. */
export function pageData(page, ctx, canonical) {
  const url = `${canonical}${page.path}`;
  const graph = [
    {
      '@type': 'BreadcrumbList',
      itemListElement: [
        { '@type': 'ListItem', position: 1, name: 'Home', item: `${canonical}/` },
        ...(page.parent ? [{ '@type': 'ListItem', position: 2, name: page.parent.nav, item: `${canonical}${page.parent.path}` }] : []),
        { '@type': 'ListItem', position: page.parent ? 3 : 2, name: page.nav, item: url },
      ],
    },
  ];
  if (ctx.steps) {
    graph.push({
      '@type': 'HowTo',
      name: ctx.steps.name,
      step: ctx.steps.steps.map((s, i) => ({ '@type': 'HowToStep', position: i + 1, name: s.title, text: s.text })),
    });
  }
  if (ctx.faq.length) {
    graph.push({
      '@type': 'FAQPage',
      mainEntity: ctx.faq.map((f) => ({ '@type': 'Question', name: f.q, acceptedAnswer: { '@type': 'Answer', text: answerText(f.a) } })),
    });
  }
  if (page.published) {
    graph.push({
      '@type': 'Article',
      headline: page.h1,
      description: page.description,
      image: `${canonical}/og.jpg`,
      datePublished: page.published,
      dateModified: page.updated,
      inLanguage: 'en-IN',
      mainEntityOfPage: url,
      author: { '@type': 'Organization', name: 'TaskDrop', url: `${canonical}/about` },
      publisher: { '@id': `${canonical}/#organisation` },
    });
  }
  if (page.path === '/help-centre') graph.push({ '@type': 'ContactPage', name: page.title, url });
  return { '@context': 'https://schema.org', '@graph': graph };
}

/**
 * One finished page. `head` is the share tags (headTags in web-route-pages.mjs); `noindex` is true on staging;
 * `canonical` is the production address or null (no data then, like the app's own pages); `icon` is the favicon link.
 * `areaEndpoint` is where the area form is sent (null: the page gives the email address instead).
 */
export function renderPublicPage(page, { head = '', noindex = false, canonical = null, icon = '', areaEndpoint = null } = {}) {
  const ctx = { faq: [], steps: null, areaEndpoint, script: null };
  const body = page.sections().map((s) => renderSection(s, ctx)).join('');
  const nav = PUBLIC_PAGES.filter((p) => !p.footerOnly && p.listed !== false).map((p) => a(p.path, p.nav, p.path === page.path ? ' aria-current="page"' : '')).join('');
  const ctas = (page.ctas ?? []).map((c) => `<a class="btn${c.earn && page.tone === 'hire' ? ' ghost' : ''}" href="${esc(c.href)}">${esc(c.label)}</a>`).join('');
  const data = canonical ? `<script type="application/ld+json">${scriptJson(pageData(page, ctx, canonical))}</script>` : '';
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(page.title)}</title>
<meta name="description" content="${esc(page.description)}">
${noindex ? '<meta name="robots" content="noindex, nofollow">\n' : ''}${icon}${head}
<style>${CSS}</style>
${data}${ctx.script ? `<script src="${esc(ctx.script)}" defer></script>` : ''}
</head>
<body class="${page.tone}">
<a class="skip" href="#main">Skip to the page</a>
<header class="top"><div class="wrap"><div class="bar"><a class="logo" href="/" aria-label="TaskDrop home">${LOGO}<b>taskdrop<span>.</span></b></a><nav class="main" aria-label="Main">${nav}</nav><a class="btn hire" href="/">Open the app</a></div></div></header>
<main id="main">
<div class="hero"><div class="wrap"><nav class="crumb" aria-label="Breadcrumb"><a href="/">Home</a> / ${page.parent ? `${a(page.parent.path, page.parent.nav)} / ` : ''}${esc(page.nav)}</nav><h1>${esc(page.h1)}</h1><p>${esc(page.lead)}</p>${page.updated ? `<p class="by">By the TaskDrop team · Updated <time datetime="${esc(page.updated)}">${esc(longDate(page.updated))}</time></p>` : ''}${ctas ? `<div class="row">${ctas}</div>` : ''}</div></div>
${body}
</main>
<footer class="foot"><div class="wrap"><div class="cols"><div><div class="logo" style="font-size:17px">${LOGO}<b>taskdrop<span>.</span></b></div><p>${esc(TAGLINE)}</p><p>Email ${a(`mailto:${PUBLIC_EMAIL}`, PUBLIC_EMAIL)}</p></div><div>${PUBLIC_PAGES.filter((p) => p.listed !== false).map((p) => a(p.path, p.nav === 'Fees' ? 'Fees' : p.nav === 'Help' ? 'Help centre' : p.nav)).join('')}</div><div>${FOOTER_LINKS.map((l) => a(l.href, l.label)).join('')}</div></div></div></footer>
</body>
</html>
`;
}
