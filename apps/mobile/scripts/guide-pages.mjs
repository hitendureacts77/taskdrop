/**
 * The guides (plan task 4.12, docs/SEO_CONTEXT.md): one page per question people in India really type into Google,
 * answered in full. Data only, no HTML, like category-pages.mjs: public-pages.mjs adds these to PUBLIC_PAGES.
 *
 * Rules (docs/SEO_PROMPT.md and docs/SEO_CONTEXT.md): the answer comes first ("In short"); short sentences; facts
 * about other companies carry the date they were checked at the source and say we make TaskDrop; no rupee amounts, no
 * worker counts, no "best" claims; fees only from FEES. One question per guide: before adding one, check that no
 * guide or category page already answers it. Change `updated` only when the words really change.
 * This file must not import public-pages.mjs (that file imports this one).
 */
import { FEES, TIMING } from '../../../packages/rules/src/index.ts';

const pct = (n) => `${Math.round(n * 1000) / 10}%`;
const SERVICE = pct(FEES.POSTER_SERVICE_FEE_PCT);
const COMMISSION = pct(FEES.WORKER_COMMISSION_PCT);
const DAYS = `${TIMING.REVIEW_WINDOW_DAYS} days`;

export const GUIDES_HUB_PATH = '/guides';
const parent = { nav: 'Guides', path: GUIDES_HUB_PATH };
const HIRE = [{ label: 'Post a task', href: '/post' }];
const EARN = [{ label: 'Find tasks', href: '/find-work', earn: true }];

const short = (tone, items) => ({ kind: 'list', id: 'in-short', heading: 'In short', tone, items });
const list = (heading, items, extra = {}) => ({ kind: 'list', heading, items, ...extra });
const steps = (heading, items, extra = {}) => ({ kind: 'list', heading, items, ordered: true, ...extra });
const words = (heading, paragraphs, extra = {}) => ({ kind: 'text', heading, tone: 'hire', paragraphs, ...extra });
const faq = (items) => ({ kind: 'faq', id: 'questions', heading: 'Questions', band: true, items: items.map(([q, a]) => ({ q, a: [a] })), schema: true });
const more = (links) => ({ kind: 'links', heading: 'Read next', links: links.map(([label, text, href]) => ({ label, text, href })) });

/** `blurb` is the line on /guides. `published` and `updated` are YYYY-MM-DD, shown on the page and given to Google. */
const RAW = [
  {
    slug: 'taskrabbit-alternative-india',
    nav: 'Taskrabbit in India',
    blurb: 'Taskrabbit does not list India. What to use for each kind of task instead.',
    title: 'Is Taskrabbit available in India? What to use instead',
    description: 'Taskrabbit does not list India among its countries. Here is what people in India use instead for repairs, errands, online work and one-off tasks.',
    h1: 'Is Taskrabbit available in India?',
    lead: 'No. Its own locations page lists the United States and seven other countries, and India is not one of them. Here is what to use instead.',
    ctas: HIRE,
    sections: () => [
      short('hire', [
        'Taskrabbit lists the United States, Canada, the United Kingdom, Germany, France, Spain, Italy and Portugal. We checked on 23 December 2026.',
        'For a standard home service with a listed price, use a home services company such as Urban Company.',
        'For online work only, use a freelance site.',
        'For a one-off task that fits no menu, nearby or online, post it on TaskDrop and let people send offers.',
      ]),
      {
        kind: 'table',
        heading: 'Which one fits your task',
        band: true,
        intro: 'We make TaskDrop, so read our row with that in mind.',
        head: ['What you need', 'Where to look', 'How the price is set'],
        rows: [
          ['A regular clean, salon visit or appliance repair', 'A home services company', 'Listed by the company'],
          ['A long project, such as an app or a full website', 'A freelance site', 'By proposal, or by the hour'],
          ['A one-off task: a queue, a pickup, a wardrobe to put together, a logo', 'TaskDrop', 'You name a budget, or workers send offers'],
          ['Someone every day, such as a cook or a driver', 'A staffing agency or people you know', 'Monthly pay you agree together'],
        ],
        links: [{ label: 'See Taskrabbit’s locations page', href: 'https://www.taskrabbit.com/locations' }],
      },
      words('How TaskDrop is like Taskrabbit, and how it is not', [
        'The idea is close: you say what you need, a person nearby does it, and you pay through the app.',
        'Two things differ. On TaskDrop you describe the task in your own words, so it does not have to fit a list. And the task can be online too, like a translation or a resume review, done by someone in another city.',
        `Posting is free. When you accept an offer you pay it plus a ${SERVICE} service fee, and TaskDrop holds the money until you approve the work.`,
      ], { links: [{ label: 'See each step', href: '/how-it-works' }] }),
      list('When TaskDrop is not the right choice', [
        'You want a fixed price from a menu before you talk to anyone.',
        'You need a person every day for months.',
        'It is an emergency such as a gas leak or a fire. Call the emergency number first.',
        'You need someone in person in a place where nearby tasks have not opened yet. They start in Hyderabad.',
      ], { band: true }),
      steps('How to get a good result from any of them', [
        'Write what finished looks like, not only the problem.',
        'Add a photo. It saves three rounds of questions.',
        'Ask the person about the last similar task they did.',
        'Keep the chat and the payment inside the app, so there is a record.',
      ]),
      faq([
        ['Will Taskrabbit come to India?', 'We have not seen an announcement. Its locations page is the place to check.'],
        ['Is there an Indian version of Taskrabbit?', 'No app is an exact copy. TaskDrop is the closest in idea: ask for anything, get offers, and the money is held until you approve.'],
        ['Can I use TaskDrop outside Hyderabad?', 'Yes, for online tasks, from anywhere. Nearby tasks start in Hyderabad and open in more cities one by one.'],
      ]),
      more([
        ['Urban Company or an open task', 'When a menu works, and when it does not.', '/guides/urban-company-alternative-hyderabad'],
        ['Every category', 'What people ask for, with examples.', '/categories'],
        ['Fees', 'What TaskDrop takes, and when.', '/pricing'],
      ]),
    ],
  },
  {
    slug: 'urban-company-alternative-hyderabad',
    nav: 'Urban Company alternative',
    blurb: 'Your options in Hyderabad when the service you need is not on a menu.',
    title: 'Urban Company alternative in Hyderabad: your options',
    description: 'Looking for an Urban Company alternative in Hyderabad? Compare a set-menu service, a local shop and an open task, and see which one fits your work.',
    h1: 'Urban Company alternatives in Hyderabad',
    lead: 'It depends on why you want one. A menu suits standard services. A local shop or an open task suits everything else.',
    ctas: HIRE,
    sections: () => [
      short('hire', [
        'Stay with a set-menu company for a standard service: a deep clean, an AC service, a salon visit.',
        'Try a local shop when you need a spare part today or a repair person who knows your building.',
        'Post an open task when the work is unusual, mixed or small, or when you want to compare offers.',
      ]),
      {
        kind: 'table',
        heading: 'Three ways to get it done',
        band: true,
        intro: 'We make TaskDrop, so we have listed its weak points too. Urban Company’s Hyderabad page was checked on 23 December 2026.',
        head: ['', 'Urban Company', 'A local shop', 'TaskDrop'],
        rows: [
          ['What you can ask for', 'What is on its menu: cleaning, salon and spa, appliance repair, home repairs', 'What that shop does', 'Anything legal and safe, in your own words'],
          ['Price', 'Listed before you book', 'Agreed by phone or at the door', 'Workers send offers and you choose'],
          ['Who comes', 'A professional the company sends', 'Whoever the shop sends', 'The person you picked, by rating and finished tasks'],
          ['Payment', 'In the app', 'Cash or UPI, usually direct', 'Held by TaskDrop until you approve'],
          ['Weak point', 'Only what is on the menu', 'No record if it goes wrong', 'You wait for offers, and nearby tasks open area by area'],
        ],
        links: [{ label: 'See Urban Company’s Hyderabad page', href: 'https://www.urbancompany.com/hyderabad' }],
      },
      list('Tasks that rarely fit a menu', [
        'Put together a wardrobe and also hang two shelves in the same visit.',
        'Collect a parcel from a branch office and bring it to your gate.',
        'Visit a flat you may rent and send an honest video.',
        'Help carry things down three floors on moving day.',
        'Set up chairs and lights for a small function at home.',
      ]),
      steps('How to compare offers fairly', [
        'Give everyone the same facts: the floor, the lift, the size, the time.',
        'Ask what is included. Tools, materials and travel are the usual surprises.',
        'Read the finished tasks on their profile, not only the star rating.',
        'For electrical, gas or height work, ask about experience and training. TaskDrop does not check trade licences.',
      ], { band: true }),
      words('What happens to your money on TaskDrop', [
        `You pay when you accept an offer: the offer plus a ${SERVICE} service fee. TaskDrop holds it. When the work is done you approve it, or report a problem within ${DAYS}, and nobody is paid while the team looks.`,
      ], { links: [{ label: 'How TaskDrop keeps you safe', href: '/safety' }] }),
      faq([
        ['Is TaskDrop cheaper than Urban Company?', 'We cannot promise that. Workers set their own offers, so compare the offers you get with the listed price for the same work.'],
        ['Which is better for an AC service?', 'A set menu is easy for a standard AC service. An open task makes sense if you also want other small things done in the same visit.'],
        ['Does TaskDrop cover my part of Hyderabad?', 'Nearby tasks open area by area. Online tasks work from anywhere now. You can request your area on the website.'],
      ]),
      more([
        ['TaskDrop in Hyderabad', 'How nearby tasks work here.', '/hyderabad'],
        ['Home services', 'What to write in a cleaning or fitting post.', '/categories/home-services'],
        ['Request your area', 'Tell us where you live.', '/request-your-area'],
      ]),
    ],
  },
  {
    slug: 'earn-money-hyderabad-without-investment',
    nav: 'Earn in Hyderabad',
    blurb: 'Real ways to earn part time without paying anyone first.',
    tone: 'earn',
    title: 'How to earn money in Hyderabad without investment',
    description: 'Ways to earn part time in Hyderabad without paying anyone first: nearby tasks, tutoring, online work and events, with what each needs and what to avoid.',
    h1: 'How to earn money in Hyderabad without investment',
    lead: 'Start with something you can already do, and never pay to get work. Here are five ways that fit around college, home or a full-time role.',
    ctas: EARN,
    sections: () => [
      short('earn', [
        'Quickest to start: nearby tasks such as pickups, queues, cleaning and moving help.',
        'Steadiest: home tuition in a subject you know well.',
        'From home: typing, design, translation and small website fixes.',
        'One rule above all: anyone who asks you to pay before you earn is not offering work.',
      ]),
      {
        kind: 'table',
        heading: 'Five ways, side by side',
        band: true,
        head: ['Work', 'What you need', 'Good for'],
        rows: [
          ['Pickups, queues and errands', 'A phone and time. A two-wheeler helps', 'Free hours on weekdays'],
          ['Cleaning, moving and putting furniture together', 'Basic tools and care with other people’s things', 'Weekends'],
          ['Home or online tuition', 'A subject you can explain simply', 'Evenings, students and teachers'],
          ['Typing, translation, design or resume help', 'A laptop and samples of your work', 'Working from home'],
          ['Event setup and photography', 'Energy, or a camera you know well', 'The wedding season'],
        ],
      },
      steps('How to get your first task', [
        'Pick one thing you do well. A clear profile beats a long list.',
        'Add photos of past work, even if it was for your own family.',
        'Reply with a plan: when you can come, what you will bring, what is included.',
        'Set a fair price for the time it really takes, with travel.',
        'Finish on time and ask for a rating. The first few ratings bring the next tasks.',
      ]),
      words('How it works on TaskDrop', [
        'You see tasks near you and tasks you can do online. Send an offer with your own price. Joining and sending offers is free.',
        `The customer’s money is held before you start. After they approve the work, your share goes to your UPI or bank, usually within one working day. TaskDrop takes ${COMMISSION} from the task’s price, and only when you are paid.`,
        'You must be 18 or over. We do not promise a number of tasks or an income: it depends on your area, your skill and your ratings.',
      ], { band: true, tone: 'earn', links: [{ label: 'How earning works', href: '/earn' }] }),
      list('Walk away if someone', [
        'Asks for a joining fee, a deposit or a “training kit”.',
        'Pays you a little for liking videos, then asks you to send money to unlock more.',
        'Asks for a one-time password, your UPI PIN or remote access to your phone.',
        'Wants to use your bank account to pass money through. That can make you part of a crime.',
      ]),
      faq([
        ['Can students earn this way?', 'Yes, if you are 18 or over. Choose tasks that fit between classes, such as tuition, typing or weekend event work.'],
        ['Can I get paid daily?', 'On TaskDrop you are paid per task, not per day. Your share is sent after the customer approves each one.'],
        ['Do I need a two-wheeler?', 'No. It helps with pickups. Tuition, online work and help at home do not need one.'],
        ['Do I pay tax on this?', 'Money you earn from tasks is income. Keep a record, and ask a tax adviser if you are unsure.'],
      ]),
      more([
        ['How to spot an online task scam', 'The pattern, step by step.', '/guides/online-task-scam'],
        ['Tutoring tasks', 'What customers ask for.', '/categories/tutoring-education'],
        ['Data entry tasks', 'Typing and spreadsheets from home.', '/categories/admin-data-entry'],
      ]),
    ],
  },
  {
    slug: 'online-task-scam',
    nav: 'Online task scams',
    blurb: 'How the “like videos and earn” trick works, and what to do if you paid.',
    title: 'Online task scams: how to spot one and what to do next',
    description: 'A message offers easy money for liking videos or writing reviews, then asks you to pay. How online task scams work, the warning signs, and how to report one.',
    h1: 'Online task scams: how to spot one',
    lead: 'If you have to pay to get your earnings out, it is a scam. Stop paying, call 1930, and save every message.',
    ctas: [],
    sections: () => [
      short('hire', [
        'The offer: easy money for liking videos, rating hotels or writing reviews.',
        'The hook: a small real payment, so you trust them.',
        'The trap: “prepaid” tasks. You send money to unlock bigger earnings that never arrive.',
        'If you have paid, call 1930 now, then report it at cybercrime.gov.in.',
      ]),
      steps('How it usually goes', [
        'A stranger messages you on WhatsApp or Telegram with part-time work from home.',
        'You do two or three tiny tasks and a small amount reaches your account.',
        'You are added to a group where others show big payments. Many of them are part of the scam.',
        'You are asked to pay first for a “premium” task, with a promise of more back.',
        'A screen shows your balance growing. To take it out, you must pay a tax, a fee or one more task.',
        'It never ends until you stop paying.',
      ], { band: true }),
      list('Warning signs', [
        'They wrote to you first, and you never applied.',
        'The pay is far too high for the effort.',
        'You must pay a deposit, a fee or a tax before you get your money.',
        'The payment goes to a different person’s UPI ID each time.',
        'They hurry you: “only ten minutes left”.',
        'They use a known company’s name but write from a private number.',
      ]),
      steps('What to do if you have paid', [
        'Stop. Do not pay again to “release” your money.',
        'Call 1930, the national helpline for online money fraud. The sooner you call, the better.',
        'Report it at cybercrime.gov.in and note the number you are given.',
        'Tell your bank or UPI app and ask them to act on the payments.',
        'Save the chats, numbers, UPI IDs and payment screenshots before you block anyone.',
        'Ignore anyone who offers to recover the money for a fee. That is often the same trick again.',
      ], { band: true, links: [{ label: 'Report at cybercrime.gov.in', href: 'https://cybercrime.gov.in/' }, { label: 'Call 1930', href: 'tel:1930' }] }),
      words('How a real task is different', [
        'In a real task somebody needs something done: a parcel collected, a page translated, a shelf fixed. You can say who benefits and why they would pay.',
        'On TaskDrop a worker never pays to join, to send an offer or to receive earnings. Our fee is taken from the task’s price when you are paid. We will never ask for your UPI PIN or a one-time password in a chat.',
        'If anyone uses TaskDrop’s name to ask you for money, do not pay. Report it to us.',
      ], { links: [{ label: 'Safety on TaskDrop', href: '/safety' }] }),
      faq([
        ['Is online task work real?', 'Some is. Typing, design, translation and testing are real when a real customer pays for a result. Being paid to like videos, with a deposit first, is the scam pattern.'],
        ['They paid me the first time. Can it still be a scam?', 'Yes. The small first payment is there to win your trust.'],
        ['Can I get my money back?', 'Sometimes, if it is reported fast enough for the payment to be stopped. Nobody can promise it.'],
      ]),
      more([
        ['Earn without investment', 'Real ways to start in Hyderabad.', '/guides/earn-money-hyderabad-without-investment'],
        ['How TaskDrop works', 'Who pays, when, and what is held.', '/how-it-works'],
        ['Help centre', 'Write to the team.', '/help-centre'],
      ]),
    ],
  },
  {
    slug: 'pay-someone-to-stand-in-queue',
    nav: 'Queues and errands',
    blurb: 'What a stand-in can do, what only you can do, and how to ask.',
    title: 'Can you pay someone to stand in a queue or run an errand?',
    description: 'Yes, for many queues and errands. What someone else can do for you, what needs you in person, what to write, and how to hand over papers safely.',
    h1: 'Can you pay someone to stand in a queue for you?',
    lead: 'Yes, when the counter does not need you in person. A stand-in can hold a place, collect a token or a parcel, and call you when it is nearly your turn.',
    ctas: HIRE,
    sections: () => [
      short('hire', [
        'Fine to hand over: holding a place, collecting a token, dropping off papers, picking up a parcel or a repair.',
        'Needs you: fingerprints, photos, signatures, interviews and anything where they check your face.',
        'Unsure? Call the office or shop first and ask if someone else may come.',
      ]),
      {
        kind: 'table',
        heading: 'What someone else can do',
        band: true,
        head: ['Errand', 'Can someone else go?', 'What they may need'],
        rows: [
          ['Collect a parcel from a branch', 'Often', 'The tracking number and a note or code from you'],
          ['Hold a place at a clinic', 'Often, if you arrive for the visit', 'Your name and the time to call you'],
          ['Drop off a form', 'Often', 'The form in a sealed cover, and a receipt back'],
          ['Pick up a repaired phone or clothes', 'Usually', 'The bill or token'],
          ['Aadhaar or passport visit', 'No', 'You must go yourself'],
        ],
      },
      list('What to write in your task', [
        'The place, the counter and its opening hours.',
        'When the person should arrive, and how long the wait usually is.',
        'Exactly what to say, hand over and bring back.',
        'When to call you, for example “when five people are left”.',
        'What happens if the counter closes or the queue is longer than expected.',
      ]),
      list('Keep your papers and money safe', [
        'Give copies, not originals, when the office accepts them.',
        'Write the purpose and the date across a copy of an ID.',
        'Never share a one-time password in the chat. If a pickup needs a code, share it only when the person is at the counter.',
        'Do not hand over cash. Pay the shop or the office yourself.',
        'Ask for a photo of the receipt before they leave.',
      ], { band: true }),
      words('What it costs', [
        'There is no fixed rate. The price follows the waiting time, the distance, the hour and whether a two-wheeler is needed. Say your budget or let people nearby send offers, then choose by rating and finished tasks.',
        `You pay the offer plus a ${SERVICE} service fee when you accept, and TaskDrop holds it until you approve.`,
      ], { links: [{ label: 'Errands and delivery tasks', href: '/categories/errands-delivery' }] }),
      faq([
        ['Is it allowed?', 'Holding a place or running an errand is normal. Follow the rules of the place, and never ask anyone to pretend to be you.'],
        ['Can someone buy tickets for me to resell?', 'No. Do not post tasks that break a seller’s rules or the law.'],
        ['What if the person leaves the queue?', 'Ask for a photo when they join and when they are near the front. If the work was not done, report a problem before you approve.'],
      ]),
      more([
        ['Errands and delivery', 'More examples and how to pick an offer.', '/categories/errands-delivery'],
        ['Local checks', 'Send someone to look at a place.', '/categories/local-checks-info'],
        ['What is not allowed', 'The full list.', '/safety'],
      ]),
    ],
  },
  {
    slug: 'house-shifting-checklist',
    nav: 'House shifting checklist',
    blurb: 'A week-by-week list for moving flats in an Indian city.',
    title: 'House shifting checklist for India, week by week',
    description: 'A simple house shifting checklist for Indian cities: what to do four weeks before, the last week, moving day and after, and what to hand to someone else.',
    h1: 'House shifting checklist, week by week',
    lead: 'Start four weeks before. Settle the notice and the movers first, pack room by room, and keep one bag with you on the day.',
    ctas: HIRE,
    sections: () => [
      short('hire', [
        'Four weeks before: notice, movers, and what you will not take.',
        'Last week: papers, addresses, and the society’s moving rules at both ends.',
        'Moving day: photos, meter readings, and one bag that stays with you.',
        'After: fix, fit, and update your address.',
      ]),
      steps('Four to two weeks before', [
        'Give notice in writing and check what your agreement says about the deposit.',
        'Ask two or three movers for a written price. Ask what is covered: packing, stairs, waiting and breakage.',
        'Sort each room: take, sell, give away, throw.',
        'Measure the new doors, the lift and the big furniture.',
        'Collect cartons, tape and a marker. Write the room and a number on each box.',
      ], { band: true }),
      steps('The last week', [
        'Ask both societies about moving hours, the lift, and gate passes for the truck.',
        'Move or close your internet, gas and electricity connections.',
        'Put ID papers, rent agreements, jewellery and medicines in one bag you carry yourself.',
        'Empty and defrost the fridge a day before.',
        'Photograph valuable things and any marks they already have.',
      ]),
      steps('Moving day', [
        'Take photos of the empty flat and the meter readings.',
        'Count the boxes out and count them in again.',
        'Load the things you need first last: bedding, a kettle, chargers, soap.',
        'Check the big items before the movers leave, and write any damage on their paper.',
        'Hand over the keys and get a message that says so.',
      ], { band: true }),
      steps('The first week in the new flat', [
        'Check taps, switches, locks and geysers, and tell the owner in writing.',
        'Change the lock if the owner agrees.',
        'Update your address with your bank, your office and your ID when you are settled.',
        'Follow up on the old deposit with the photos you took.',
      ]),
      {
        kind: 'cards',
        heading: 'What you can hand to someone else',
        tone: 'hire',
        band: true,
        cards: [
          { title: 'See the flat first', text: 'Someone nearby visits before you sign and sends a video of the taps, the light and the street.', href: '/categories/local-checks-info' },
          { title: 'Clean both flats', text: 'A deep clean before you arrive, and one after you leave to protect the deposit.', href: '/categories/home-services' },
          { title: 'Put things back together', text: 'Beds, wardrobes, curtain rods and shelves fitted on the first day.', href: '/categories/home-services' },
          { title: 'Run the small errands', text: 'Collect cartons, return the old router, drop off keys.', href: '/categories/errands-delivery' },
        ],
      },
      faq([
        ['How early should I book movers?', 'Two to four weeks before is comfortable. Month ends and weekends fill first.'],
        ['Should I pay movers in full before the move?', 'Avoid it. Agree the stages in writing, and keep a part until everything has arrived and been checked.'],
        ['Can TaskDrop move my whole house?', 'For a full house with a truck, a moving company is the better choice. TaskDrop suits the parts around it: cleaning, fitting, carrying and errands.'],
      ]),
      more([
        ['Home services', 'Cleaning, fitting and setting up.', '/categories/home-services'],
        ['Repairs', 'Taps, fans and locks in the new flat.', '/categories/repairs-maintenance'],
        ['TaskDrop in Hyderabad', 'How nearby tasks work here.', '/hyderabad'],
      ]),
    ],
  },
];

const PUBLISHED = '2026-12-23';

export const GUIDE_PAGES = RAW.map(({ slug, ...g }) => ({
  tone: 'hire',
  published: PUBLISHED,
  updated: PUBLISHED,
  ...g,
  path: `/guides/${slug}`,
  file: `guides/${slug}.html`,
  parent,
  listed: false,
}));

/** /guides: every guide with its one line. In the footer, not the top menu. */
export const GUIDES_HUB = {
  path: GUIDES_HUB_PATH,
  file: 'guides.html',
  nav: 'Guides',
  footerOnly: true,
  tone: 'hire',
  title: 'TaskDrop guides: hiring, earning and staying safe in India',
  description: 'Plain guides from the TaskDrop team: getting one-off tasks done in India, earning part time without paying first, moving house, and spotting task scams.',
  h1: 'Guides',
  lead: 'Short, honest answers to things people ask before they hire someone or start earning.',
  ctas: [],
  sections: () => [
    { kind: 'cards', heading: 'Getting things done', tone: 'hire', cards: hubCards('hire') },
    { kind: 'cards', heading: 'Earning and staying safe', tone: 'earn', band: true, cards: hubCards('earn') },
  ],
};
const EARNING = ['/guides/earn-money-hyderabad-without-investment', '/guides/online-task-scam'];
const hubCards = (side) => GUIDE_PAGES.filter((g) => EARNING.includes(g.path) === (side === 'earn')).map((g) => ({ title: g.nav, text: g.blurb, href: g.path }));

/** A "Guides" block for other public pages, so Google and people reach the guides from pages that already have links. */
export const guideLinks = (heading, slugs, extra = {}) => ({
  kind: 'links',
  heading,
  links: slugs.map((s) => {
    const g = GUIDE_PAGES.find((x) => x.path === `/guides/${s}`);
    if (!g) throw new Error(`no guide "${s}"`);
    return { label: g.nav, text: g.blurb, href: g.path };
  }),
  ...extra,
});
