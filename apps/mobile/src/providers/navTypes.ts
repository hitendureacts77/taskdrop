/**
 * Lightweight screen navigator that mirrors the design's own tab-state model.
 * Keeps a simple stack so `back()` works. Screen names match the design.
 */
export type ScreenName =
  | 'splash'
  | 'intro'
  | 'welcome'
  | 'signup'
  | 'setup'
  // Plan 1.18: an account with no username sees only this until it picks one.
  | 'pickUsername'
  | 'home'
  | 'search'
  | 'create'
  | 'postDetails'
  | 'taskDetail'
  | 'detailSheet'
  | 'compare'
  | 'myQuotes'
  | 'confirm'
  | 'escrow'
  | 'invites'
  | 'swipe'
  | 'active'
  | 'chat'
  | 'orders'
  | 'money'
  | 'promote'
  | 'promotions'
  | 'review'
  | 'reviewSent'
  | 'profile'
  | 'analytics'
  | 'spending'
  // Second wave: AI posting, explore, my tasks and the account surfaces.
  | 'aiPost'
  | 'explore'
  | 'myTasks'
  | 'taskManage'
  | 'notifications'
  | 'notificationSettings'
  | 'privacyData'
  | 'inbox'
  | 'account'
  | 'help'
  | 'ticket'
  | 'contact'
  | 'helpArticle'
  | 'pricing'
  | 'disputes'
  | 'profileEdit'
  | 'publicProfile'
  | 'saved'
  | 'nearMap'
  | 'workerSetup'
  | 'listing'
  // Poster options (migration 134): a crew job, the people hired before, the Earn side's streaks.
  | 'crew'
  | 'regulars'
  | 'streaks'
  // The public feedback board (migration 136).
  | 'ideas'
  | 'ideaDetail'
  // D19 Together: plan a big day, and its board.
  | 'bigDay'
  // Public: reachable signed out, and by link (?page=copyright etc.).
  | 'copyright'
  | 'terms'
  | 'privacy'
  | 'support'
  | 'refunds'
  | 'shipping'
  | 'contact-us';

export type NavParams = Record<string, unknown>;

/**
 * How a move enters the website's history (web only; the phone apps ignore it). `tab`: a tab or side-menu tap,
 * always a step of its own, even from a form (a finished form's result replaces the form instead).
 */
export type NavOptions = { tab?: boolean };
