/**
 * The website's addresses and tab titles (B171, B179, board fix "Back, refresh and links"). Pure, so it can be
 * unit tested (webAddress.test.ts); NavProvider.tsx (web) applies it through navigation/webHistory.ts.
 *
 * The main screens have readable addresses: /task/<id>, /profile/<id>, /my-tasks, /find-work, /money and the rest
 * (APP_PATHS below). Moving to a screen pushes a browser history entry, so Back and Forward walk through screens
 * in the app, a reload stays on the screen, and a task link can be shared. Only ids go in an address: never a
 * phone number, a place, a search or anything else personal. A screen with no address of its own (a form step,
 * a chat) keeps the address of the screen under it.
 */

// @ts-expect-error TS5097: the unit tests run this file in plain Node, which needs the .ts extension
import { CATEGORIES, categorySlug } from '../lib/taskBrief/categories.ts';

export const PUBLIC_PAGES = ['copyright', 'terms', 'privacy', 'support', 'refunds', 'shipping', 'contact-us'] as const;
export type PublicPage = (typeof PUBLIC_PAGES)[number];

const isPublic = (v: string): v is PublicPage => (PUBLIC_PAGES as readonly string[]).includes(v);

/** The public page an address asks for: /privacy (a trailing slash is fine) or ?page=privacy. Else null. */
export function pageFromAddress(pathname: string, search: string): PublicPage | null {
  const path = pathname.replace(/\/+$/, '').replace(/^\/+/, '').toLowerCase();
  if (isPublic(path)) return path;
  const q = new URLSearchParams(search).get('page');
  return q && isPublic(q) ? q : null;
}

/**
 * The app screens with a fixed address. Explore is /find-work in Earn mode and /explore in Hire mode; opening
 * /find-work switches to Earn. My work (the Earn orders list) is /my-work. Must match APP_ROUTES in
 * apps/mobile/scripts/web-route-pages.mjs, which serves them on Cloudflare (web-route-pages.test.mjs checks).
 */
export const APP_PATHS: readonly { path: string; screen: string; mode?: 'worker' }[] = [
  { path: '/find-work', screen: 'explore', mode: 'worker' },
  { path: '/explore', screen: 'explore' },
  { path: '/map', screen: 'nearMap' },
  { path: '/my-tasks', screen: 'myTasks' },
  { path: '/my-work', screen: 'orders' },
  { path: '/money', screen: 'money' },
  // The tab's old address: links already sent out still open it (the bar then shows /money).
  { path: '/wallet', screen: 'money' },
  { path: '/messages', screen: 'inbox' },
  { path: '/notifications', screen: 'notifications' },
  { path: '/notifications/settings', screen: 'notificationSettings' },
  { path: '/account/privacy', screen: 'privacyData' },
  { path: '/profile', screen: 'profile' },
  { path: '/account', screen: 'account' },
  { path: '/post', screen: 'aiPost' },
  { path: '/saved', screen: 'saved' },
  { path: '/help', screen: 'help' },
  { path: '/ideas', screen: 'ideas' },
  // The pages behind the profile and account menu rows, so each row is a real link (full app review D7).
  { path: '/my-regulars', screen: 'regulars' },
  { path: '/promotions', screen: 'promotions' },
  { path: '/complaints', screen: 'disputes' },
  { path: '/work-for-you', screen: 'myQuotes' },
  { path: '/streaks', screen: 'streaks' },
  { path: '/earnings', screen: 'analytics' },
  { path: '/fees', screen: 'pricing' },
];

/** Addresses that carry one id: a task (/task/<id>) and a person's public profile (/profile/<id>). */
export const ID_PATHS = { task: '/task/', profile: '/profile/' } as const;

/** App screens that are also served as a file of their own, with their own title and description (public, readable by anyone). */
export const FILE_APP_PATHS: readonly string[] = ['/ideas'];

/** Every address pattern the app answers beyond the files in KNOWN_PATHS, as Cloudflare `_redirects` sources. */
export const APP_ROUTE_PATTERNS: readonly string[] = [
  // /ideas is the one app screen that is also a public page with a file of its own (KNOWN_PATHS), so no rewrite for it.
  ...APP_PATHS.map((r) => r.path).filter((p) => !FILE_APP_PATHS.includes(p)),
  `${ID_PATHS.task}*`,
  `${ID_PATHS.profile}*`,
];

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const isId = (v: unknown): v is string => typeof v === 'string' && UUID.test(v);

/** A screen an address opens. `params` holds only ids (taskId, userId); `mode` is set for /find-work. */
export type WebRoute = { screen: string; params: Record<string, string>; mode?: 'worker' };

/** The public fees page: a signed-out visitor to /fees (the signed-in screen) is sent here. */
export const PUBLIC_FEES_PATH = '/pricing';

/**
 * The public pages the website's first screen links to, so people and search engines find them from Home. Plain files
 * (scripts/public-pages.mjs), opened with a full page load, so they work before any sign-in. The website only.
 */
export const FRONT_DOOR_LINKS: readonly (readonly [path: string, label: string])[] = [
  ['/how-it-works', 'How it works'],
  ['/earn', 'Earn'],
  ['/categories', 'Categories'],
  [PUBLIC_FEES_PATH, 'Fees'],
  ['/safety', 'Safety'],
  ['/help-centre', 'Help centre'],
  ['/guides', 'Guides'],
  ['/about', 'About'],
];

/** Whether a link that waits for sign-in should instead go to the public fees page (nobody signed in, no guest). */
export function feesGoesPublic(route: Pick<WebRoute, 'screen'> | null, signedOut: boolean): boolean {
  return signedOut && route?.screen === 'pricing';
}

const clean = (pathname: string) => `/${(pathname ?? '').replace(/^\/+/, '').replace(/\/+$/, '')}`;

/**
 * The screen an address opens, or null for one the app does not answer (Page not found). "/" is Home. Case
 * counts, as on Cloudflare. The old links still work: ?task=<id> opens the task, ?page=terms the page.
 */
export function routeFromAddress(pathname: string, search = ''): WebRoute | null {
  const path = clean(pathname);
  const q = new URLSearchParams(search);
  if (path === '/' || path === '/index.html') {
    const task = q.get('task');
    if (isId(task)) return { screen: 'taskDetail', params: { taskId: task } };
    const page = q.get('page');
    if (page && isPublic(page)) return { screen: page, params: {} };
    return { screen: 'home', params: {} };
  }
  if (isPublic(path.slice(1))) return { screen: path.slice(1), params: {} };
  const fixed = APP_PATHS.find((r) => r.path === path);
  if (fixed) return fixed.mode ? { screen: fixed.screen, params: {}, mode: fixed.mode } : { screen: fixed.screen, params: {} };
  if (path.startsWith(ID_PATHS.task)) {
    const id = path.slice(ID_PATHS.task.length);
    return isId(id) ? { screen: 'taskDetail', params: { taskId: id.toLowerCase() } } : null;
  }
  if (path.startsWith(ID_PATHS.profile)) {
    const id = path.slice(ID_PATHS.profile.length);
    return isId(id) ? { screen: 'publicProfile', params: { userId: id.toLowerCase() } } : null;
  }
  return null;
}

/**
 * The address of one screen, or null for a screen with no address of its own. A task needs its real id (a feed
 * row's id, or the taskId a link carried); a profile needs the person's id.
 */
export function pathForEntry(screen: string, params: Record<string, unknown>, mode: 'poster' | 'worker' = 'poster'): string | null {
  if (screen === 'home') return '/';
  if (isPublic(screen)) return `/${screen}`;
  if (screen === 'explore') return mode === 'worker' ? '/find-work' : '/explore';
  if (screen === 'taskDetail') {
    const rowId = (params.row as { id?: unknown } | undefined)?.id;
    const id = isId(rowId) ? rowId : isId(params.taskId) ? params.taskId : null;
    return id ? `${ID_PATHS.task}${id}` : null;
  }
  if (screen === 'publicProfile') return isId(params.userId) ? `${ID_PATHS.profile}${params.userId}` : null;
  return APP_PATHS.find((r) => r.screen === screen && !r.mode)?.path ?? null;
}

/** The address for a whole stack: the top screen's, else the nearest screen under it that has one, else "/". */
export function pathForStack(stack: readonly { screen: string; params: Record<string, unknown> }[], mode: 'poster' | 'worker' = 'poster'): string {
  for (let i = stack.length - 1; i >= 0; i -= 1) {
    const p = pathForEntry(stack[i]!.screen, stack[i]!.params, mode);
    if (p) return p;
  }
  return '/';
}

/** Screens shown before the app (sign-in, onboarding). Arriving at them never adds a Back step into the app. */
export const OUTSIDE_APP: readonly string[] = ['splash', 'intro', 'welcome', 'signup', 'setup', 'pickUsername'];

/**
 * Screens someone with no account and no guest choice may open straight from a link: the public pages, a task, a
 * person's profile and the ideas board (all public reads, supabase/functions/api/guest.ts). Any other address waits
 * until they are in (signed in or a guest), then opens.
 */
export const OPEN_TO_ALL: readonly string[] = [...PUBLIC_PAGES, 'taskDetail', 'publicProfile', 'ideas'];

const TITLES: Record<string, string> = {
  home: 'Home',
  explore: 'Explore',
  nearMap: 'Map',
  myTasks: 'My tasks',
  money: 'Money',
  spending: 'Spending insights',
  profile: 'Profile',
  account: 'Account',
  inbox: 'Messages',
  chat: 'Chat',
  notifications: 'Notifications',
  notificationSettings: 'Notification settings',
  privacyData: 'Privacy and data',
  taskDetail: 'Task',
  taskManage: 'Your task',
  aiPost: 'Post a task',
  search: 'Search',
  saved: 'Saved',
  orders: 'My Work',
  help: 'Help',
  support: 'Help and support',
  terms: 'Terms of Service',
  privacy: 'Privacy Policy',
  copyright: 'Copyright',
  refunds: 'Cancellation and Refunds',
  shipping: 'Shipping and Delivery',
  'contact-us': 'Contact Us',
  ideas: 'Ideas and feedback',
  welcome: 'Sign in',
  signup: 'Make your account',
  publicProfile: 'Profile',
};

/** A screen's plain name ("Money", "Find work" in Earn mode), or null for one with no name here. */
export function nameForScreen(screen: string, mode: 'poster' | 'worker' = 'poster'): string | null {
  return (screen === 'explore' && mode === 'worker' ? 'Find work' : screen === 'myTasks' && mode === 'worker' ? 'My work' : TITLES[screen]) ?? null;
}

/**
 * Browser-tab names for the screens that draw their own header (a TopBar, a sign-in step), so the desktop page
 * header (DesktopPage, nameForScreen) must not add a second one. Plan 3.6, T13 point 5: no tab says "TaskDrop" alone.
 */
const TAB_ONLY_TITLES: Record<string, string> = {
  intro: 'How TaskDrop works',
  setup: 'Set up your account',
  pickUsername: 'Pick a username',
  detailSheet: 'Task details',
  create: 'Post a task',
  postDetails: 'Post a task',
  compare: 'Compare offers',
  myQuotes: 'My offers',
  confirm: 'Confirm the work',
  escrow: 'Lock the price',
  invites: 'Invite workers',
  swipe: 'Start the work',
  active: 'Task in progress',
  review: 'Ratings and review',
  reviewSent: 'Thanks for the review',
  analytics: 'Analytics',
  promote: 'Promote',
  promotions: 'Promotions',
  pricing: 'How fees work',
  disputes: 'My complaints',
  profileEdit: 'Edit profile',
  workerSetup: 'Start earning',
  listing: 'Edit service',
  crew: 'Crew',
  regulars: 'My regulars',
  streaks: 'Streaks and badges',
  ideaDetail: 'Idea',
  bigDay: 'Plan a big day',
  ticket: 'Support ticket',
  contact: 'Contact support',
  helpArticle: 'Help article',
};

/** The site's own title: the splash, and any screen with no name. Same as dist/index.html (scripts/web-route-pages.mjs). */
export const SITE_TITLE = 'TaskDrop · Ask for anything. Someone gets it done for you.';

/** The browser tab's title on the "Page not found" page (components/NotFound.tsx and dist/404.html). */
export const NOT_FOUND_TITLE = 'Page not found · TaskDrop';

/** The browser tab's title for a screen: "Money · TaskDrop"; the site's own title for one with no name (never bare "TaskDrop"). */
export function titleForScreen(screen: string, mode: 'poster' | 'worker' = 'poster'): string {
  const name = nameForScreen(screen, mode) ?? TAB_ONLY_TITLES[screen] ?? null;
  return name ? `${name} · TaskDrop` : SITE_TITLE;
}

/**
 * The browser tab's title for a screen at an address. The sign-in screen is what a visitor, and Google, meets at "/",
 * so there it keeps the site's own title: search results showed Home as "Sign in · TaskDrop" (docs/SEO_PROMPT.md, F1).
 */
export function tabTitle(screen: string, mode: 'poster' | 'worker', pathname: string): string {
  return screen === 'welcome' && pathname === '/' ? SITE_TITLE : titleForScreen(screen, mode);
}

/**
 * The addresses the website serves as files of their own (plan 3.6, T13 point 8): Home, /get and the public pages.
 * Must match ROUTE_PAGES in apps/mobile/scripts/web-route-pages.mjs (web-route-pages.test.mjs checks). The app
 * screens (APP_ROUTE_PATTERNS) get index.html through a Cloudflare _redirects rule. Anything else is "Page not
 * found": the app shows NotFound, and Cloudflare sends dist/404.html with status 404.
 */
/** The static inner pages (plan 4.3, scripts/public-pages.mjs). Plain HTML files, no app screen; web-route-pages.test.mjs keeps the lists equal. */
export const STATIC_PAGE_PATHS: readonly string[] = [
  '/how-it-works',
  '/earn',
  '/categories',
  '/pricing',
  '/safety',
  '/help-centre',
  '/about',
  '/request-your-area',
  // one page per category except Other (plan SEO step 2), then the Hyderabad page: same order as PUBLIC_PAGES
  ...CATEGORIES.filter((c) => c !== 'Other').map((c) => `/categories/${categorySlug(c)}`),
  '/hyderabad',
  // the guides (plan 4.12, scripts/guide-pages.mjs)
  '/guides',
  '/guides/taskrabbit-alternative-india',
  '/guides/urban-company-alternative-hyderabad',
  '/guides/earn-money-hyderabad-without-investment',
  '/guides/online-task-scam',
  '/guides/pay-someone-to-stand-in-queue',
  '/guides/house-shifting-checklist',
];

export const KNOWN_PATHS: readonly string[] = ['/', '/get', ...FILE_APP_PATHS, ...STATIC_PAGE_PATHS, ...PUBLIC_PAGES.map((p) => `/${p}`)];

/**
 * True for an address the website answers: the files above (with or without a trailing slash, or /index.html) and
 * every app address (routeFromAddress). Case counts, as on Cloudflare (/Terms is a 404 there too).
 */
export function isKnownPath(pathname: string | null | undefined): boolean {
  const path = clean(pathname ?? '');
  return path === '/index.html' || KNOWN_PATHS.includes(path) || routeFromAddress(path) !== null;
}

/**
 * Forms that end in a result (post a request, publish a service, pay, confirm, rate, edit the profile...). When one
 * finishes, its result replaces it in history, so browser Back never lands on the emptied form (board fix, PR 606).
 */
export const FORM_SCREENS: readonly string[] = [
  'aiPost', 'create', 'postDetails', 'listing', 'workerSetup', 'confirm', 'escrow', 'invites', 'swipe', 'review',
  'promote', 'profileEdit', 'ticket', 'contact', 'bigDay',
];
/** Where a finished form sends people: a list, a tab or the task it made. */
const FORM_RESULTS: readonly string[] = ['home', 'explore', 'myTasks', 'orders', 'money', 'profile', 'taskManage', 'myQuotes', 'promotions'];
/** Pages with an offer box: sending the offer opens the offers list. */
const OFFER_PAGES: readonly string[] = ['taskDetail', 'detailSheet'];

/**
 * True when moving from `from` to `to` is a form finishing, so the move replaces the form's history entry instead
 * of adding one. A tab or menu tap is never this (the caller passes { tab: true }); opening a help page from a
 * form is not either (Back returns to the form).
 */
export function finishesForm(from: string, to: string): boolean {
  if (FORM_SCREENS.includes(from)) return FORM_RESULTS.includes(to);
  if (OFFER_PAGES.includes(from)) return to === 'orders' || to === 'myQuotes' || to === 'myTasks';
  return false;
}
