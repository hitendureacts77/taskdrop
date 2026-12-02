# Flow sweep, 2 Dec 2026: account, discovery and social

Owner ask (2 Dec): "manually go through each and every flow, try every possible flow, find where the logic fails,
correct it and push." This sweep covers sign-in, onboarding, guest mode, Home, Explore, search, profiles, regulars,
notifications, chat, support, ideas, settings and account deletion. Two other sweeps cover the worker side and the
poster's money lifecycle.

**How it was tested**

- **Code read.** Four readers went through every branch, one per area: auth and onboarding; Home, Explore and search; profiles and social; notifications, chat and settings. Each finding was then checked against the code before anything was fixed.
- **Clicked on staging.** taskdrop.in (web, 1024x768 desktop layout) with fake numbers. A brand-new account (+91 98880 00293, made for this sweep) was used for sign-up, and seeded account 98880 00101 was used read-only.
- **Limits of the click-through.**
  - The browser pane was hidden for part of the run, so animated sheets (the location picker) did not open there. Those paths were checked in code only.
  - Account deletion was not clicked: see row 46.

**Result:** 47 paths, 19 bugs fixed (this PR), 3 follow-ups listed below, 2 items for other sessions. The rest are
OK, or noted as a design choice.

Legend: OK · **Fixed** (this PR) · Note (no fix: why) · Other (owned by another session)

## Sign-in and sign-out

| # | Path | Result |
|---|------|--------|
| 1 | Phone: number, then code (returning account) | OK on staging: lands back on the page the guest was on (Find work). |
| 2 | Phone: wrong code | OK on staging: the box clears and the person stays on the code step. |
| 3 | Phone: the sixth digit auto-submits, and "Verify" is tapped at the same moment | **Fixed.** The button skipped the auto-submit's guard, so the spent code was sent twice and "That code is not right" / "Request a code first" flashed over a sign-in that had worked. `verify()` now guards itself (`verifyInFlight`, `accepted`). |
| 4 | Phone: code accepted, but choosing the next page fails (network) | **Fixed.** This said "That code is not right" and left the person signed in on the sign-in page. Now it goes Home. |
| 5 | Phone: five wrong guesses, or an expired code, then "send again" | **Fixed (server, phone-auth).** Both paths deleted the `auth_codes` row, which also holds the 60-second wait and the 5-per-hour send count. Deleting it reset both, so guess, resend, guess ran until the daily cap. The code is now expired in place (`_shared/spentCode.ts`, tested) and the send limits stay. |
| 6 | Phone: resend timer, one code a minute | OK (code). Double tap on "Text me a code" during sign-up: no second request on staging. |
| 7 | Sign-up: birth date under 18 (31 Dec 2008) | OK on staging: "TaskDrop is for adults only", and no code is sent. |
| 8 | Sign-up: "Text me a code" double tap while sending | **Fixed.** `confirmBirth` had no busy check, so a second tap asked again and got the one-a-minute refusal. |
| 9 | Sign-up: adult date, code, account made | OK on staging: lands on setup with "Number verified". |
| 10 | Username + password: double Enter | **Fixed.** Two requests went out, and a wrong password counted twice toward the lockout. There is now a ref guard. |
| 11 | Username + password: wrong password, lockout, banned account, reset | OK (code: fail-closed lockout, 429 not counted, banned message). |
| 12 | Password sign-in for a deleted account | OK. Deletion bans the auth user for 100 years (migration 108). |
| 13 | WhatsApp sign-in: start, poll, cancel, late answer | OK (code: in-flight guards, cancel drops late answers). Note: the server marks the WhatsApp row used *before* making the sign-in link, so a lost response means "Start again". This is rare, and reordering is risky (single use), so it is left as-is. |
| 14 | Sign out on this device | OK on staging: the confirm sheet appears, the session is cleared, and the page returns to sign-in. |
| 15 | Sign out when a local clean-up step fails (storage full) | **Fixed.** Clearing the wizard or drafts could throw before `supabase.auth.signOut`. The app then showed the sign-in page while the session stayed. Each step is now isolated (`forgetAccountOnDevice`). |
| 16 | Sign out with a hung network | **Fixed.** The `forgetPushToken` call had no time limit and kept the button spinning. It now has 5 s. |
| 17 | Session expiry / forced sign-out | OK (code: SessionWatch resets to splash, and the person's own drafts are kept on a forced sign-out). |
| 18 | Google on web from a guest pop-up: the pending action after the redirect | Note. The page reload loses the in-memory pending action (offer, hire, chat, save); only a half-made post resumes. This is a design gap that needs the pending action stored across the redirect, so it is a follow-up. |

## First run and walkthrough

| # | Path | Result |
|---|------|--------|
| 19 | Setup: welcome, then username, intent, skills, about you | OK on staging through "About you". |
| 20 | Username: a taken name, then a free one | OK on staging: "✓ Available" for a free name. |
| 21 | Username: switching from one valid name to another | **Fixed.** The previous name's "✓ Available" or "taken" stayed for ~350 ms plus the request time, and Continue followed it. The answer now resets to unknown at once, and a failed check stays unknown. |
| 22 | Display name with emoji; bio with a phone number | OK. The emoji is accepted. The bio's contact check runs on both sides (code). |
| 23 | Location denied during setup | Note. The pin picker opens on Bengaluru (12.97, 77.59), and "Confirm" would save Bengaluru for a Hyderabad person. This is low risk because the person sees the map, but the default should be the launch city. It is listed as a follow-up. |
| 24 | Walkthrough "How TaskDrop works" (guest, Hire/Earn tabs, Back to Home) | OK on staging. |

## Guest mode

| # | Path | Result |
|---|------|--------|
| 25 | Continue as guest, then Home and the full map | OK on staging. |
| 26 | Guest types an area (Madhapur) | OK on staging: the map moves to Hyderabad with its pins. |
| 27 | Sign in from the guest side menu | OK on staging: it returns to the same page (Find work). |
| 28 | Guest after a sign-out: the My Tasks badge | **Fixed.** The tab bar and side menu kept the last account's count when `userId` went null. |

## Home, Explore, search

| # | Path | Result |
|---|------|--------|
| 29 | Explore default view, location denied, area set (guest and signed-in) | OK on staging: centred on the area at street zoom. No code path fits the camera to all pins (no `fitBounds`), and every fit is clamped to zoom 5 to 17. |
| 30 | Explore "whole world with clusters in Europe/Africa" (owner video) | Note: not reproduced on web. The likely cause is a pinch out to minimum zoom 2, which the owner chose on 9 Nov ("Out to the whole world"), combined with pins loaded for 20,000 km. A second possibility is a map whose first fit was skipped because its box measured 0 at mount, on a phone. The steps and the hypotheses are logged here; the owner's choice of minimum zoom was not changed without asking. |
| 31 | "Back to <area>" pill and the compass | OK (code: it re-fits around the place). |
| 32 | Jobs-near hero: tapping the distance | **Fixed.** A saved distance between steps (for example 12 km) jumped back to 2 km. It now goes to the next step up. |
| 33 | Home "Just posted" ticker | OK. Your own posts are excluded by the server (`openTasksQuery` uses `neq poster_id`). Note: the feed is not area-scoped while the sheet title says "Live near <area>". This is wording only, left as-is. |
| 34 | Home idea chips, templates, Emergency, Needs you now (poster and worker) | OK (code: each opens the right screen with the poster's own text or task). |
| 35 | Hire search button | **Fixed.** It counted helpers' services but said "Show 12 tasks". It now says "services" (tested). |

## Profiles and social

| # | Path | Result |
|---|------|--------|
| 36 | Own profile level (Profile edit, side-menu header) | **Fixed.** Both used the number of reviews as "jobs done", so the level disagreed with the public profile. They now read `publicProfileStats.jobsDone`. |
| 37 | Profile photo upload fails | **Fixed.** The new photo stayed on the card, unsaved, until the next visit. The old one is now put back. |
| 38 | Other people's profile: stats by role, reviews, report, block | OK (code). The server refuses reporting or blocking yourself. Note: the review list shows 10 with no "more", and "Tasks posted" counts listings too. Both are display choices, left as-is. |
| 39 | Regulars: someone you blocked, or a closed account | **Fixed (server, api `myRegulars`).** They were listed, and Notify always failed. |
| 40 | Notify a helper: who may be told | OK by design (migration 230): people hired before, or anyone with an open service listing. There is one notice per helper per task. |
| 41 | Ideas: vote double tap, comment double tap, feedback and idea double send | **Fixed.** Out-of-order answers left the heart showing the opposite of what was saved, and a double tap posted twice. Each now has a ref guard. |

## Notifications, chat, support, settings

| # | Path | Result |
|---|------|--------|
| 42 | My Tasks / My Work tab badge vs the "Needs you now" list | **Fixed (server, api `countNeedsAttention`).** On staging a worker had badge **1** while the list showed **3** (start, finish, offers). A poster's unpaid hire showed in the list but not the badge, and a worker's unpaid job showed in the badge but not the list. The count is now `api/needs.ts`, the same rules as `posterNeeds` / `workerNeeds`, with tests. |
| 43 | Alert tap: payout sent, payout failed, refund to wallet (no task) | **Fixed.** These did nothing. They now open the money page. |
| 44 | Push tap on a phone | **Fixed.** It always opened the alerts list and dropped the task. A message now opens its chat and marks that alert read; everything else still opens the list. |
| 45 | Alerts list: unread cap "9+", Mark all read (this side), each kind's target, chat unread, blocked users, contacts hidden until work starts | OK (code: the server refuses messages between blocked people, `task_contact_phone` waits for the start, and `task_private` is gated by RLS). |
| 46 | Settings: theme Dark, then reload; System | OK on staging: dark is applied and kept after reload. Note: there is no language or notification-preference control in the app yet (not built, not a bug). |
| 47 | Account deletion | **Fixed.** Deletion signed out locally but skipped the device clean-up that Sign out does: the half-made post, drafts, templates, big days and the push memo. The next person on the phone could find them. It now runs the same `forgetAccountOnDevice`. The server blockers (money held, active work) are OK in code. The flow was not clicked: the fresh account would be deleted, and that waits for the deploy of this fix, so it can be clicked after merge. |

## For other sessions

1. **fix-send-task** (`TaskDetailScreen.tsx` ~520 `sendThemATask`, `DetailSheetScreen.tsx` ~117): "Send <name> a task" from a worker's listing opens the post box with `prompt: "<listing title>: "`, so the worker's own sentence ("I will edit your reels: ") becomes the poster's task. This is the owner's "listing text prefilled" bug. Open `aiPost` with only `preferWorker` (and the category), never the listing title.
2. **main session (MoneyScreen)**: payout and refund alerts now open `wallet` (row 43). Check that page reads right under Plan B.

## Follow-ups (not fixed here)

- Google sign-in on web from a guest action: store the pending action across the redirect (row 18).
- The setup location picker should default to the launch city, not Bengaluru, when location is denied (row 23).
- Explore: if the owner's video repeats on a phone, record the zoom and whether the map was zoomed out by hand (row 30). The minimum zoom is the owner's choice.
