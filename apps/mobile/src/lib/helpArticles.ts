import { TIMING } from '@taskdrop/rules';
// @ts-expect-error TS5097: the unit tests run this file in plain Node, which needs the .ts extension
import { DISPUTE_POLICY, DISPUTE_POLICY_TITLE, NOT_ALLOWED, NOT_ALLOWED_ACTION, SAFETY_CARD, SAFETY_CARD_TITLE } from '../legal/disputePolicy.ts';
import type { TicketCategory } from './supportTicket';

/**
 * The help centre (support top-notch, Piece A): short articles in six topics.
 * Every sentence states what the app does today. Facts come from the Support
 * page answers, legal/disputePolicy.ts, the Terms and Privacy Policy, the fees
 * page and the screens themselves. Fee percentages and day counts that an admin
 * can change are not repeated here ("How fees work" reads the live values).
 * Pure data and a small search, so it is unit tested (helpArticles.test.ts).
 */

export type HelpTopic = 'payments' | 'posting' | 'earning' | 'problems' | 'safety' | 'account';

export const HELP_TOPICS: { key: HelpTopic; label: string; category: TicketCategory }[] = [
  { key: 'payments', label: 'Payments and refunds', category: 'payment' },
  { key: 'posting', label: 'Posting a task', category: 'task' },
  { key: 'earning', label: 'Doing tasks and getting paid', category: 'payment' },
  { key: 'problems', label: 'Problems and disputes', category: 'task' },
  { key: 'safety', label: 'Safety', category: 'safety' },
  { key: 'account', label: 'Account and sign-in', category: 'account' },
];

export type HelpLink = { label: string; to: 'pricing' | 'wallet' | 'account' | 'copyright' | 'disputes' | 'terms' | 'privacy'; signedIn?: boolean };

export type HelpArticle = {
  id: string;
  topic: HelpTopic;
  title: string;
  /** Paragraphs; a paragraph may hold lines starting with "• " or "1. ". */
  body: string[];
  /** Extra words people search with that the text may not contain. */
  keywords?: string;
  link?: HelpLink;
  /** What differs for someone the server still has on the old wallet (money_flow = 'wallet'). */
  oldWallet?: { title?: string; body?: string[]; link?: HelpLink };
};

const REVIEW = TIMING.REVIEW_WINDOW_DAYS;

export const HELP_ARTICLES: HelpArticle[] = [
  // ---- Payments and refunds
  {
    id: 'money-protected',
    topic: 'payments',
    title: 'How is my money protected?',
    body: [
      'When you accept an offer, you pay the price and the service fee for that one task by UPI or card. Razorpay holds the money until you approve the work.',
      'If you do not approve or ask for changes within the review period shown on the task, the payment is released to the worker automatically.',
    ],
    keywords: 'escrow held safe razorpay release approve',
    link: { label: 'How fees work', to: 'pricing', signedIn: true },
    oldWallet: {
      body: [
        'When you accept an offer, the price and the service fee are paid to TaskDrop, which holds the money until you approve the work.',
        'If you do not approve or ask for changes within the review period shown on the task, the payment is released to the worker automatically.',
      ],
    },
  },
  {
    id: 'fees',
    topic: 'payments',
    title: 'What does TaskDrop charge?',
    body: [
      'Posting a task and making offers are free. TaskDrop is free to join.',
      'You pay a service fee added on top of the offer you accept. The worker pays a TaskDrop fee, taken from the task’s price when payment is released. There is also a fee if the customer cancels after work has started, unless the worker is late.',
      'The How fees work page always shows the current figures.',
    ],
    keywords: 'cost price fee charge percent service fee taskdrop fee commission',
    link: { label: 'How fees work', to: 'pricing', signedIn: true },
  },
  {
    id: 'how-to-pay',
    topic: 'payments',
    title: 'How do I pay for a task?',
    body: [
      'You pay when you accept an offer. Razorpay takes the payment by card, UPI or net banking on its own page. TaskDrop never sees or stores your card number.',
    ],
    keywords: 'upi card netbanking checkout accept offer',
  },
  {
    id: 'refund',
    topic: 'payments',
    title: 'When do I get a refund?',
    body: [
      '• If you cancel before work starts, it costs nothing and your money comes back.',
      '• If you cancel after the worker has started, they are paid a small cancellation fee for the time they put in and the rest is refunded.',
      '• If the agreed date has passed and the work is not sent, you can cancel and get everything back.',
      '• If a dispute is decided in your favour, you get back everything you paid for the task, including the service fee.',
      'Once the work has been handed in, open a dispute instead of cancelling.',
    ],
    keywords: 'money back cancel refunded return',
  },
  {
    id: 'payment-problem',
    topic: 'payments',
    title: 'I have a problem with a payment',
    body: [
      'Write to us from Help & support and pick the topic Payment. Choose the task if it is about one, and tell us the amount and what you saw.',
      'We reply within 24 hours, usually much sooner.',
    ],
    keywords: 'charged failed deducted wrong amount missing payment issue',
  },

  // ---- Posting a task
  {
    id: 'post-how',
    topic: 'posting',
    title: 'How do I post a task?',
    body: [
      'Tap Post a task and describe what you need in your own words. Set a price, then post. Posting is free and the task is open to everyone, local or remote.',
      'A task can carry a price from ₹20 up to ₹1,00,00,000. Only the area name shows until you pick a worker; your exact address and contact details are shared when work starts.',
    ],
    keywords: 'create new request price minimum maximum address',
  },
  {
    id: 'post-offers',
    topic: 'posting',
    title: 'How do I choose a worker?',
    body: [
      'Workers send offers on your task. Compare the offers and the workers’ profiles, and chat if you want to ask something. When you accept one, you pay for that task and the worker can start.',
    ],
    keywords: 'quotes bids accept pick hire compare',
  },
  {
    id: 'post-manage',
    topic: 'posting',
    title: 'Change, close or delete a task',
    body: [
      'Open the task from My tasks and tap Task options. There you can change the date, close the task by a date workers can see, share it, promote it, create a similar one, save it as a template, or delete it.',
    ],
    keywords: 'edit remove template duplicate promote date deadline',
  },
  {
    id: 'cancel',
    topic: 'posting',
    title: 'Can I cancel a task?',
    body: [
      'Yes. Before work starts it costs nothing and your money comes back. If the worker has already started, they are paid a small cancellation fee for the time they put in and the rest is refunded. If the worker is late, you get everything back.',
      'Once the work has been handed in, open a dispute instead.',
    ],
    keywords: 'cancellation fee stop',
    link: { label: 'How fees work', to: 'pricing', signedIn: true },
  },
  {
    id: 'not-allowed',
    topic: 'posting',
    title: 'What tasks are not allowed?',
    body: [`You cannot post, offer or ask for:\n${NOT_ALLOWED.map((x) => `• ${x.replace(/[;.]$/, '')}`).join('\n')}`, NOT_ALLOWED_ACTION],
    keywords: 'banned prohibited rules illegal weapons cash hidden removed',
  },

  // ---- Doing tasks and getting paid
  {
    id: 'make-offer',
    topic: 'earning',
    title: 'How do I make an offer?',
    body: [
      'Open a task in Find work and send your price and a short message. Making offers is always free.',
      'You can change the price, message, hours or date until the customer picks someone.',
    ],
    keywords: 'quote bid apply find work worker',
  },
  {
    id: 'hand-in-work',
    topic: 'earning',
    title: 'How do I hand in finished work?',
    body: [
      'When the task is done, send your work with a short summary and your photos or files as proof. The customer then approves it or asks for changes.',
      `If the customer does not answer within ${REVIEW} days, the payment is released to you automatically.`,
    ],
    keywords: 'proof submit deliver complete work done review approve',
  },
  {
    id: 'get-paid',
    topic: 'earning',
    title: 'When do I get paid?',
    body: [
      `When the customer approves the work, or does not answer within ${REVIEW} days, your pay is released to your bank or UPI. Each task is paid for on its own, so there is no balance to top up or withdraw.`,
      'The worker is paid the price less the TaskDrop fee.',
    ],
    keywords: 'payout withdraw money bank upi release earnings',
    link: { label: 'Open Wallet', to: 'wallet', signedIn: true },
    oldWallet: {
      title: 'How do I withdraw money?',
      body: [
        'Open your wallet and choose Withdraw. Save a UPI ID or bank account first. The first time, we also ask for your name as on your PAN card, and your PAN.',
        'There is a minimum amount and no withdrawal fee. Earnings reach the wallet after the clearing period, and a withdrawal usually arrives within one working day.',
      ],
    },
  },
  {
    id: 'setup-get-paid',
    topic: 'earning',
    title: 'Setting up Get paid',
    body: [
      'Set up Get paid once, from Wallet on the Earn side: your name as on your PAN card, your PAN, and a UPI ID or bank account.',
    ],
    keywords: 'pan bank account upi details kyc payout setup',
    link: { label: 'Open Wallet', to: 'wallet', signedIn: true },
  },
  {
    id: 'rate-worker',
    topic: 'earning',
    title: 'Ratings and reviews',
    body: ['Once a task is complete, the customer can rate the worker. Ratings and reviews show on the worker’s profile.'],
    keywords: 'stars review feedback rate',
  },

  // ---- Problems and disputes
  {
    id: 'not-what-asked',
    topic: 'problems',
    title: 'The work is not what I asked for',
    body: [
      'Ask for changes on the task first. If you and the worker cannot agree, tap Report a problem on the task.',
      'The payment stays held while the team reads the chat and the proof of work, then decides who receives the held money.',
    ],
    keywords: 'wrong bad quality unhappy changes revision',
  },
  {
    id: 'dispute',
    topic: 'problems',
    title: DISPUTE_POLICY_TITLE,
    body: DISPUTE_POLICY.map((x) => `${x.heading}. ${x.text}`),
    keywords: 'complaint report problem decision team held',
    link: { label: 'My complaints', to: 'disputes', signedIn: true },
  },
  {
    id: 'where-complaint',
    topic: 'problems',
    title: 'Where does my complaint stand?',
    body: [
      'The My complaints page lists the tasks you are part of that are with our team right now, and what each side said. You can add details for the team from there.',
    ],
    keywords: 'dispute status progress update',
    link: { label: 'My complaints', to: 'disputes', signedIn: true },
  },
  {
    id: 'contact-support',
    topic: 'problems',
    title: 'How do I contact support?',
    body: [
      'Open Help & support and choose Contact support. Pick a topic, say if it is about a task, write your message and add up to 3 photos.',
      'We reply within 24 hours, usually much sooner, and we notify you. The whole conversation stays in the app. Once a ticket is resolved you can reopen it for 14 days, and tell us how we did.',
    ],
    keywords: 'ticket message email help team reply',
  },
  {
    id: 'copyright',
    topic: 'problems',
    title: 'Someone posted my work without permission',
    body: ['Use the Copyright page. It says what a notice must contain and writes it for you.'],
    keywords: 'takedown dmca stolen copyright',
    link: { label: 'Copyright & takedowns', to: 'copyright' },
  },

  // ---- Safety
  {
    id: 'danger',
    topic: 'safety',
    title: 'In danger right now?',
    body: [
      'Call 112, the emergency number in India. Your safety comes first.',
      'When you are safe, tap Report a problem on the task (or Report on the person) so we can act.',
    ],
    keywords: 'emergency police unsafe threat harassed',
  },
  {
    id: 'safety-card',
    topic: 'safety',
    title: SAFETY_CARD_TITLE,
    body: [SAFETY_CARD.map((x, i) => `${i + 1}. ${x}`).join('\n')],
    keywords: 'meet safe tips scam code otp pin',
  },
  {
    id: 'report-block',
    topic: 'safety',
    title: 'How do I report or block someone?',
    body: [
      'Open their profile or the post and choose Report. You can block them from the same sheet. People you have blocked are listed in Account & settings, where you can unblock them. The team reviews reports.',
    ],
    keywords: 'abuse unblock spam fake',
    link: { label: 'Account & settings', to: 'account', signedIn: true },
  },

  // ---- Account and sign-in
  {
    id: 'no-code',
    topic: 'account',
    title: 'I did not get my sign-in code',
    body: [
      'Codes are sent by text and work for 10 minutes. You can ask for a new one after a minute, and after 5 wrong tries you need a new code.',
      'If texts are not reaching you, sign in another way: with Google or Apple, or with your username and password if you set one in Account & settings. Still stuck? Write to us.',
    ],
    keywords: 'otp sms login sign in verification phone text',
  },
  {
    id: 'sign-out-everywhere',
    topic: 'account',
    title: 'Sign out of all devices',
    body: ['In Account & settings, choose Sign out of all devices if you lost a phone or used a shared one. You can also link Google there as another way to sign in.'],
    keywords: 'logout lost phone security password link google',
    link: { label: 'Account & settings', to: 'account', signedIn: true },
  },
  {
    id: 'delete-account',
    topic: 'account',
    title: 'How do I delete my account?',
    body: [
      'Go to Account & settings and choose Delete account. It works once nothing is in progress, such as a task under way or in dispute. The app tells you what is in the way. If you are stuck, write to us.',
      'What we keep afterwards is in the Privacy Policy.',
    ],
    keywords: 'remove close erase data',
    link: { label: 'Account & settings', to: 'account', signedIn: true },
    oldWallet: {
      body: [
        'Go to Account & settings and choose Delete account. It works once nothing is in progress: no money in the wallet or on its way to you, and no task under way or in dispute. The app tells you what is in the way. If you are stuck, write to us.',
        'What we keep afterwards is in the Privacy Policy.',
      ],
    },
  },
  {
    id: 'age',
    topic: 'account',
    title: 'Who can use TaskDrop?',
    body: ['TaskDrop is for people 18 and over. We ask your date of birth once to confirm it. It is private and never shown on your profile.'],
    keywords: 'age minimum 18 adult date of birth',
  },
];

/** The five articles shown first on Help. */
export const POPULAR_IDS = ['money-protected', 'get-paid', 'not-what-asked', 'cancel', 'no-code'];

export const articleById = (id: string): HelpArticle | null => HELP_ARTICLES.find((a) => a.id === id) ?? null;
export const topicOf = (key: string) => HELP_TOPICS.find((t) => t.key === key) ?? null;
export const articlesInTopic = (topic: HelpTopic): HelpArticle[] => HELP_ARTICLES.filter((a) => a.topic === topic);
export const popularArticles = (): HelpArticle[] => POPULAR_IDS.map(articleById).filter((a): a is HelpArticle => a !== null);

/** The article as this person should read it: the old-wallet wording when the server has them on the old wallet. */
export function forMoneyFlow(a: HelpArticle, oldWallet: boolean): HelpArticle {
  return oldWallet && a.oldWallet ? { ...a, ...a.oldWallet } : a;
}

const STOP = new Set(['a', 'an', 'the', 'i', 'my', 'me', 'to', 'of', 'is', 'it', 'in', 'on', 'for', 'and', 'or', 'do', 'does', 'how', 'can', 'what', 'when', 'why', 'not', 'am', 'are', 'was', 'with', 'this', 'that', 'have', 'has', 'get', 'got', 'did', 'be', 'we', 'you', 'your']);

/** Lower-case words of a text, without punctuation or filler words. */
export function words(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9₹\s]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length > 1 && !STOP.has(w));
}

/** A word matches another when equal or when one starts with the other (3+ letters): "refunds" finds "refund". */
function close(a: string, b: string): boolean {
  if (a === b) return true;
  if (a.length < 3 || b.length < 3) return false;
  const [short, long] = a.length <= b.length ? [a, b] : [b, a];
  return long.startsWith(short) && long.length - short.length <= 3;
}

/**
 * How well an article answers a search: a word in the title counts 5, in the
 * extra keywords 3, in the text 1 (each query word counted once, best place).
 * 0 means no match.
 */
export function scoreArticle(a: HelpArticle, query: string): number {
  const q = words(query);
  if (!q.length) return 0;
  const title = words(a.title);
  const keys = words(a.keywords ?? '');
  const body = words(a.body.join(' '));
  let score = 0;
  for (const w of q) {
    if (title.some((x) => close(x, w))) score += 5;
    else if (keys.some((x) => close(x, w))) score += 3;
    else if (body.some((x) => close(x, w))) score += 1;
  }
  return score;
}

/** The best matching articles, best first; ties keep the order above. Empty for an empty search. */
export function searchArticles(query: string, limit = 20, pool: HelpArticle[] = HELP_ARTICLES): HelpArticle[] {
  return pool
    .map((a, i) => ({ a, i, s: scoreArticle(a, query) }))
    .filter((x) => x.s > 0)
    .sort((x, y) => y.s - x.s || x.i - y.i)
    .slice(0, limit)
    .map((x) => x.a);
}

/** "These might help" while typing a message: up to 3 articles, only when the words really match (score of 5 or more). */
export function suggestArticles(message: string, limit = 3): HelpArticle[] {
  return HELP_ARTICLES.map((a, i) => ({ a, i, s: scoreArticle(a, message) }))
    .filter((x) => x.s >= 5)
    .sort((x, y) => y.s - x.s || x.i - y.i)
    .slice(0, limit)
    .map((x) => x.a);
}
