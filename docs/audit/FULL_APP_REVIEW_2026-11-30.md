# Full app review, 30 November 2026

Made by running `docs/FULL_APP_REVIEW_PROMPT.md`. Nothing was changed anywhere: this is a list of what to improve, with proof for each line.

**What was looked at:** the user app (Android + website, 60+ screens), the admin app, the server code, the live staging database, the live site at taskdrop.in at desktop and phone width, the build and test pipeline, costs, and how the app attracts and keeps people. Eight reviewers read the code in parallel; the database and the live site were checked directly. 179 findings in total. The strongest claims were re-checked by hand before they went into the top 10.

IDs: the letter is the area (A first run and Hire path, B Earn path and shared screens, C app speed, D desktop web and public pages, E admin, F server code, G database, H tools and delivery, I attraction and growth, J live look). Full detail for every ID is in the area sections further down.

## 1. The short answer

- **The app is rich and mostly sound.** No console errors on the live site, the dark theme passes contrast, desktop layouts are real two-pane layouts, money has good database tests, dangerous admin buttons have typed confirms, and the database is small and healthy.
- **Its weakest point is the first minute.** The whole app arrives as one 5 MB script, every one of the 60+ screens is loaded before the first one shows, and nothing is drawn until five font files arrive. On a cheap phone on mobile data this is the moment people leave.
- **The money story is told two ways.** Plan B (pay per task, no wallet) is live, but several screens, the fee page, the help text and the Play listing still promise a wallet and a withdraw. One old posting form even shows made-up numbers.
- **Failures are dressed as "nothing here".** When a list fails to load, several screens say "No offers yet" or "Nothing here yet", which is the wrong message at the worst time.
- **The safety nets are down.** The browser tests have been red for 9 days and the two-person test for its last 10 runs, and nothing stops a release to production while they are red.

### The 10 changes that matter most

| # | Change | Why | Findings | Effort |
|---|---|---|---|---|
| 1 | **Make the first open fast**: load screens only when opened, show text before the fonts arrive, cut the unused font files, paint a first frame at once | One 5 MB script (1.3 MB over the network), 0 lazy screens, blank until 5 fonts load, phone speed score 35 | J1, C1, C2, C3, C4, D5 | S for the setting and fonts, M for the screen split |
| 2 | **Remove every wallet-era word and screen under Plan B**, and fix the two different "held safely" amounts on Wallet | People doubt an app whose money words disagree | B1, I10, I4, A1, J5 | S |
| 3 | **Shorten hire-and-pay**: one confirm instead of three, no "is hired" message before the payment succeeds, and a clear message when the payment screen has waited 2 minutes | This is the step where money changes hands | A6, A7, A10 | S to M |
| 4 | **Show a real error with a Retry button** when a list fails, instead of "No offers yet" or "Nothing here yet" | A poster who has offers is told there are none | A8, A9, I14 | S |
| 5 | **Show helpers their take-home pay everywhere** ("You get ₹X"), ask for payout details at the moment of the first offer, and confirm before a one-tap offer is sent | The helper cannot see what they earn until deep in the detail page | B10, I9, B2, B3 | S |
| 6 | **Make chat feel instant**: show the message the moment Send is tapped, with a retry mark if it fails | Each send waits on four server steps before anything shows | B4, C7, F6 | M |
| 7 | **Cut Home to one or two server calls** and stop the refetch storm on every notification | Home makes 10 calls; poster Home loads in four steps one after another | J2, C8, C6, G3, G4 | M |
| 8 | **Put the safety nets back**: fix the one broken line in the browser test sign-in, make the two-person test install its packages, block a production release while either is red, and tag Sentry errors with the update id | 327 browser tests have not run since 21 Nov | H1, H2, H3, H7 | S |
| 9 | **Stop notifications from hitting the free limit**: each push costs 4 Inngest runs, so about 40 to 70 active people a day use the whole month's allowance; and send the owner an alert that does not need an open admin tab | Push is the main reason people come back | F1, F2, E3 | M |
| 10 | **Make shared links and the front door sell the app**: a preview title and picture for every task and profile link, a landing headline that says local and remote, and a real Play title and short description | A shared link on WhatsApp shows nothing today | D1, D2, I6, I1, I3 | S to M |

## 2. Quick wins (small effort, real gain; could all be built this week)

**Money words and trust**
- B1: Active job, Support and Account still say "on the way to your wallet" and "withdraw" (`ActiveScreen.tsx:384, 603, 709`).
- I10, I4: the "How fees work" page and the Play text still describe a wallet.
- A1: Wallet and Promotions open the old posting form with made-up "412 open · avg ₹1,450" stats; point both at the Home posting flow.
- J5: Wallet shows "₹257.50 held safely" and "Held safely ₹45.48" on the same screen.
- I8: the Verified badge shows only on your own profile.
- I9, B10: add "You get ₹X after the 10% fee" to the offer sheet and the Earn cards.

**Wrong or missing messages**
- A8, A9: failed lists that say "No offers yet" and "Nothing here yet".
- A7: the payment screen goes quiet after two minutes and Pay stays tappable.
- A10: the approve screen can release money while the amount shows "—".
- B11: "Mark work done" is disabled with no stated reason.
- I14: an empty Find work feed says "No tasks match these filters" with no next step.
- F4: a failed SMS still locks the person out for 60 seconds and uses one of five tries.

**Speed**
- C1: turn on inline requires for Android (one setting; screens then load when opened).
- C3: 15 font files ship, 5 are used (0.85 MB wasted); do not block the app on fonts.
- C4: start-up shows two blank dark screens; hold the splash until the first screen is ready.
- C5: warm the App Check token at launch so the first server call does not wait up to 3 s.
- C10, C13: card memo defeated by inline functions on Home; two screens redraw fully every second.
- G4: cache `app-config` for 60 s and call it once per start, not twice.
- G2: the admin money check re-reads the ledger about 190 times per call.
- F3, F6: the pay path reads the admin switches twice; chat send waits on three checks before the insert.

**Website and access**
- D2, D3: add share-preview tags, icons, theme colour, a sitemap and a production robots file.
- D6, D8: Escape closes no sheet (0 key handlers in the app), and focus rings are switched off in 11 places.
- D9: light-mode jade text on white is 4.05:1 and white on coral 3.15:1; the safe tokens already exist.
- D12: private screens should carry a noindex tag in production.
- I1: the desktop landing says "people nearby" only (`DesktopAuthFrame.tsx:20, 46`), which breaks the local-and-remote rule.
- I3: the Play title is only "taskdrop".
- J3, J4: floating buttons cover content on phones; five strips sit above the post box.

**Admin**
- E5: add "send and resolve" and "next request" so support is not one page per row.
- E7: saved replies for support.
- E14: sticky table headers and CSV export for payouts, refunds, ledger and audit log.
- E4: the dashboard shows the same four counts twice.

**Delivery**
- H1: `e2e/auth.setup.ts:232` fails because "Close" now matches two buttons.
- H3: `two-person.yml` never installs packages.
- H7: Sentry release is only the app version (`monitoring.ts:73`), so a bad update cannot be told from the build.
- G10: ten timed-job runs failed this week in clusters; find the one stall behind them.

## 3. Bigger bets (worth doing, half a day to several days each)

| Change | Findings | Why it is worth it |
|---|---|---|
| Split the app into screens loaded on demand (website and Android) | J1, C1, C2, D5 | The largest single speed gain |
| One batch call for Home, and no refetch of hidden tabs on a ping | J2, C8, C6 | Home fills in at once |
| Chat rewrite: instant send, retry, a proper list | B4, C7, C9 | Chat is where the deal is made |
| Hire-and-pay as one confirm | A6 | Fewer taps at the money step |
| Guest wall earlier and lighter; setup cut from 6 screens | A2, A3, A5 | 22 taps and 7 typed fields for a guest today |
| Earn Home "your jobs and next step" strip | B9 | Hire has one, Earn does not |
| One filter set for search too | B8 | Search ignores the shared filters |
| Rewrite the three `tasks` read rules as one set-based rule | G1 | Keeps reads fast when a city fills up |
| Move chat and notifications to Broadcast | G7 | The scalable kind of realtime |
| Batch pushes so one notification costs one run | F1, F2 | Stays inside the free limit far longer |
| Cache place search and smart-search results | F9, F10 | Up to 18 s worst case today |
| Admin: find a person by phone or email | E1 | The first thing support needs |
| Admin: dashboard totals worked out in the database | E2, E10 | Today every wallet and ledger row is added up in JavaScript on each load |
| Admin: alerts by email or push, not only in an open tab | E3 | Nothing reaches the owner at 11 pm |
| Admin: remove the old dashboard once v2 is released | E13 | 7,492 old lines kept beside 10,053 new ones |
| A preview card for every shared task and profile link | D1, I6 | WhatsApp is the main sharing channel |
| New-job alerts for helpers before launch, not after | I13 | The main cure for an empty city |
| Surface Regulars, Saved and Streaks; "Book again?" | I12 | Built but buried in Profile |
| Run the Edge Function tests in CI; one load test | H11, H19 | Money code is only type-checked today |
| Finish the hosting move and delete the Vercel leftovers | H4 | Staging has two homes |
| Tidy the workspace: about 100 orphan worktree folders, 195 remote branches, 501 MB of APKs | H12 | Slow disk, slow searches |

## 4. Later list (new feature ideas, parked until after the freeze)

- L5: WhatsApp messages as a fallback when push is off.
- L3: fixed-price starter packs for the most repeated jobs.
- L6: a cancellation policy page with a worked example.
- L4: price-guide pages per kind of task (also good for search engines).
- L2: a referral reward paid only after a completed task.
- E6: bulk actions in the admin.
- D15: installable web app with offline start.
- The rest are in the "later" lists inside areas A, B and I.

## 5. What was not checked, and why

- **The real Android phone.** It was not attached during this run, so start-up time, frame rate, memory, keyboard behaviour and the map on the phone are untested. All Android speed claims come from the code and the built bundle (7.19 MB of app code, 54 MB APK).
- **First-paint time on the website.** The test tab was in the background, so its readings were thrown away. The bundle sizes are measured; the time is not.
- **The Explore map at phone width** drew black in the test browser while the same map drew correctly on desktop. Probably the test browser; check on the phone.
- **Guest view and a full post-to-paid run** were read in code, not clicked through live.
- **Dashboards without a tool here**: Sentry error rates, Inngest and EAS usage pages, Play Console.
- **Security** was left out on purpose: it has its own plan in Step 2. The database security advisor numbers are listed in area G for reference only.
- **Production.** Staging only, by rule.

## 6. Suggested order of work

Approve line by line; each line is one small PR unless marked.

1. Safety nets first (H1, H3, H2, H7), so every later change is tested. About half a day.
2. Money words and Wallet numbers (B1, I10, I4, A1, J5, I8). About half a day.
3. Wrong-message fixes (A8, A9, A7, A10, B11, I14, F4). About one day.
4. Cheap speed wins (C1, C3, C4, C5, C10, C13, G4, G2). About one day, then measure on the phone.
5. Helper pay clarity (I9, B10, B2, B3). About one day.
6. Website front door (D2, D3, D6, D8, D9, D12, I1, I3, J3, J4). About one day.
7. Admin quick wins (E5, E7, E14, E4). About one day.
8. Then the bigger bets, in this order: screen split (J1), Home in one call (J2), chat (B4), hire-and-pay (A6), push batching (F1), `tasks` rule rewrite (G1), admin phone search (E1), share previews (D1).

Lines 1 to 7 are polish and fixes to what exists, so they fit inside the feature freeze.

---

## 7. Findings by area

### Area A: first run and the Hire (poster) path

Reviewed read-only on branch `redesigned-2.0`, code under `Taskdrop user/apps/mobile/src`. Paths below are relative to that folder. Nothing was run on a device; this is a code read.

Note: `screens/AiPostScreen.tsx` changed length during the review (2190 to 2300 lines), so another session is probably editing it. Line numbers for that file are from the last read; re-check them before building.

#### 1. Step count, install to a posted and paid task

Hire-only phone user. "Tap" means a button press. "Field" means something the person must type or pick.

#### Path 1: signed-in, brand new phone account (no guest step)

1. Splash (auto-leaves after 2.6 s, tap skips). 0 taps. `SplashScreen.tsx:93`
2. Sign-in, "Mobile number". Field: 10 digits. Tap "Text me a code". `AccessScreen.tsx:591`
3. Date of birth (new numbers only). Fields: day, month, year. Tap Continue. `AccessScreen.tsx:211-235`
4. Six-digit code. Field: 6 digits (auto-verifies on the sixth). Optional tap "Verify and continue". `AccessScreen.tsx:862`
5. Setup 1 "Welcome to TaskDrop!" Optional referral code. Tap "Let's go". `OnboardingScreen.tsx:266-290`
6. Setup 2 "Pick a username". Field: username. Tap Continue.
7. Setup 3 "What brings you here?" Field: one of 3 cards. Tap Continue.
8. (Skills step is skipped for a post-only person; an earner or "Both" gets an extra screen here.)
9. Setup 4 "About you". Field: display name (required). Optional photo, area, bio, languages. Tap Continue. `OnboardingScreen.tsx:404`
10. Setup 5 "You're all set". Tap "Go to TaskDrop".
11. Home opens, and after it the "How TaskDrop works" walkthrough opens by itself (5 cards, 5 s each, then Skip). `components/WalkthroughHost.tsx:50-67`, `lib/walkthrough.ts:86`
12. Home: tap the composer card.
13. Post step 1 "What": type at least 5 characters. Tap Continue.
14. Post step 2 "A few details" (only when the app has questions). Tap "Write my post".
15. Post step 3 "Your post": title and description are pre-written. Tap Continue.
16. Post step 4 "Close this task by": default "No fixed date". Tap Continue.
17. Post step 5 "What will you pay?": Field: price. Tap "Continue with Rs X".
18. Post step 6 "Where, and how to hire": place is pre-filled. Tap Continue.
19. Post step 7 "Options": tap "Skip this step".
20. Post step 8 "Ready to post?": tap "Post my request".
21. Task page ("Your task is posted"). The task is posted but not paid.
22. Wait for offers. Open the task, tap "Choose this offer".
23. Confirm sheet "Hire and pay Rs X by UPI or card": tap.
24. "Pay for this task" screen: tap "Pay Rs X".
25. Razorpay sheet (UPI app or card, outside the app), then back. The app polls for 2 minutes.

Count to a posted task: 13 screens (9 for a returning user), about 17 taps, 5 required typed fields (phone, DOB, code, username, display name) plus 2 more for the post (task words, price). To a paid task: 3 more taps and the Razorpay sheet, and that happens only after offers arrive.

#### Path 2: returning signed-in user

Open app, Home (no splash, no setup). Composer tap, then steps 13 to 20 above: **9 screens, 9 taps, 2 typed fields** (task words, price). Pay: 3 taps + Razorpay.

#### Path 3: guest

1. Splash. 2. Sign-in: tap "Continue as guest" (it is the 4th and quietest door). 3. Home, then the walkthrough auto-opens: tap Skip (or sit through 25 s). 4. Composer tap, post steps 1 to 8 (9 taps, 2 fields). 5. "Post my request" sends the guest to the sign-in page: phone (10 digits), birth date (3 fields), code (6 digits), username, then "About you" display name. Then the post resumes and posts by itself. `AiPostScreen.tsx:808-818`, `lib/guest.ts:168`, `OnboardingScreen.tsx:60`. 6. Same pay steps as above.

Count: guest to a posted task is about 10 screens before the post, then 5 account screens, about 22 taps and 7 typed fields. The account wall comes after all eight post steps (design D15, on purpose). The cost is that the person must find the energy for five more screens at the moment they are most committed.

---

#### 2. Findings (ranked within the area, best first)

[A1] Money screen "+ Post a task" opens an old second posting path with made-up numbers
What the user feels: from the Wallet tab (and from Promotions) a poster taps "+ Post a task" and gets a different, older form that behaves unlike the Home post, and a category picker that claims "412 open · avg Rs 1,450".
Evidence: `screens/MoneyScreen.tsx:198` and `screens/PromotionsScreen.tsx:87` call `go('create')`. `screens/CreateScreen.tsx:46-62` hard-codes the stats "412 open · avg ₹1,450", "86 open · avg ₹5,200", "54 open · avg ₹600" and prints them at lines 102 and 168. `screens/PostDetailsScreen.tsx:190-217` posts with `createTask` and checks only title, price and date through toasts. Unlike `AiPostScreen`, it has no phone/contact-text check (`findContactIssue` is not used in the file), no safety card (`needsSafetyCard`) and no place check.
Change: point both buttons at `aiPost` (as Home does). Keep Create and PostDetails only for the worker "publish a service" path, and delete the fake stat line.
Gain: High      Effort: S
Plan: NEW

[A2] Guest account wall comes after eight post steps and asks five more screens
What the user feels: "I typed everything and now it wants my birthday, a code, a username and my name before it will post."
Evidence: `screens/AiPostScreen.tsx:808-818` (a guest at "Post my request" is sent to sign-in), `screens/AccessScreen.tsx:211-235` (birth date stage), `screens/OnboardingScreen.tsx:404` (display name required even in the quick finish: `disabled={!name.trim()}` and `onPress ... quick ? finishQuick`), `screens/OnboardingScreen.tsx:91-93` (a phone account's name starts blank).
Change: in the quick finish, make the display name optional (use "Neighbour" plus the first part of the username) and move area/photo to later; fold the birth date into the number screen as a single field. The post then lands one or two screens sooner.
Gain: High      Effort: S to M
Plan: IN PLAN BUT WEAKER (1.13 C3 "Setup in 2 steps" is written but not built; it does not cover the guest quick finish or the birth-date screen)

[A3] The 6-screen setup is still there for a brand-new account
What the user feels: after the phone code, five or six more "welcome" pages before anything useful, and then a walkthrough on top.
Evidence: `screens/OnboardingScreen.tsx:33` (`STEPS = Welcome, Username, Your intent, Skills, About you, Done`). Step 0 (lines 266-290) carries only an optional referral code and the tagline. Step "Done" (lines ~420-436) is a celebration with one button.
Change: drop the Welcome and Done screens as separate pages (move the optional referral code into About you, or behind a "Have a code?" link on the sign-in screen, and end on Home with the existing celebration toast). That is two screens fewer without removing any field.
Gain: High      Effort: S
Plan: IN PLAN BUT WEAKER (1.13 U6 / C3 describe "name and area, then Home"; the code still has all 6 steps)

[A4] Two "welcome" stories back to back for a new signed-in user
What the user feels: after setup they land on Home and a full-screen "How TaskDrop works" starts immediately (5 cards at 5 s each).
Evidence: `components/WalkthroughHost.tsx:50-67` opens `intro` as soon as the person reaches Home and has not seen it; `lib/walkthrough.ts:86` (`WALK_AUTOPLAY_MS = 5000`); `screens/IntroScreen.tsx:51-59` (Skip for a first-run guest also continues as guest).
Change: after an account setup, mark the walkthrough as seen (they just chose their intent and read the same tagline), and leave it to the "?" button. Keep it for guests who skipped sign-in only.
Gain: Medium      Effort: S
Plan: IN PLAN BUT WEAKER (1.19 row N chose "once after sign-in"; the wait for new accounts that already finished setup is not discussed)

[A5] Sign-in page shows four doors, and "Continue as guest" is the last and quietest
What the user feels: phone box, "Text me a code", then "or use" Google and Username, then a fourth outlined button for guest. A visitor who only wants to look around has to scroll past three ways to commit.
Evidence: `screens/AccessScreen.tsx:591-600` (primary), `:616-655` (Google, Username), `:679-700` ("Continue as guest", 14 px outlined, below).
Change: give "Look around first" the same weight as "Text me a code" on a phone, and drop the "Username" door from the first screen (move it to a small "Sign in with a password" link, since only existing people use it).
Gain: Medium      Effort: S
Plan: IN PLAN BUT WEAKER (1.13 C1 "Look around becomes as big as Create my account" was written for the old story page, not for this sign-in page)

[A6] Hiring takes three confirmations in a row and the words change each time
What the user feels: "Choose this offer", then a sheet "Hire and pay Rs X by UPI or card", then a screen titled "Pay for this task" with a button "Pay Rs X", then the Razorpay sheet. Also a toast "Maya is hired" appears before the money is paid.
Evidence: `screens/TaskManageScreen.tsx:708` ("Choose this offer"), `:905` (confirm label "Hire and pay ... by UPI or card"), `:293` (`celebrate("... is hired")` before the payment), `screens/EscrowScreen.tsx:361-380` ("Pay Rs X"), `screens/CompareScreen.tsx:185` (same toast). The task is already LOCKED server-side after `lockBid` and before payment.
Change: after the confirm sheet, go straight to the Razorpay sheet (open it from the same tap), so the middle "Pay for this task" screen shows only if the first try is dismissed. Change the toast to "Offer chosen. Pay to start the work." until money is held.
Gain: High      Effort: M
Plan: NEW for the extra screen and the toast; IN PLAN (B21, "a locked task that is never paid stays locked", Waiting for your fix) for the unpaid lock

[A7] Payment screen goes quiet after two minutes of waiting
What the user feels: they pay, return, and the button says "Waiting for your payment…". After two minutes it silently turns back to "Pay Rs X", with no message, so they may pay again or give up.
Evidence: `screens/EscrowScreen.tsx:213-228` (polling stops at 120 s, `setWaiting(false)`, no flash and no text), `:378-383` (button label returns to "Pay"). While `waiting`, the button is still tappable and calls `payPlanB` again (`:360-366`).
Change: when the timer ends, show "Still checking your payment. If money left your account it will show on the task page. Open My tasks." with a button; disable Pay while waiting and offer "Open payment again" as a small link.
Gain: High      Effort: S
Plan: NEW

[A8] Failed offer list reads as "No offers yet"
What the user feels: after a network blip on the compare screen they are told nobody has made an offer, so they may cancel a good task.
Evidence: `screens/CompareScreen.tsx:141` (`.catch(() => setRows([]))`) then `:390` ("No offers yet ... nothing is charged until you choose one"). The task page (`screens/TaskManageScreen.tsx:186-195`) and My Tasks (`screens/MyTasksScreen.tsx:466-468`) do show `LoadFailed` with Retry.
Change: keep `rows` as `null` plus a `failed` flag and show the existing `LoadFailed` card.
Gain: Medium      Effort: S
Plan: NEW

[A9] "Orders" screen shows an empty page and "Browse jobs" when loading fails, and offers a worker button to a poster
What the user feels: a poster whose request list failed to load reads "Nothing here yet", sees "Requests you post show up here", and a "Browse jobs" button that goes to Home.
Evidence: `screens/OrdersScreen.tsx:187-190` (`catch { setRows([]) }`), `:322-335` (empty state with `go('home')` "Browse jobs" for both modes). `screens/MyTasksScreen.tsx` has a real error card, a poster-specific empty state and a search-miss state.
Change: add `LoadFailed` here, and for a poster make the button "Post a task" (opens `aiPost`). Better, send the repeated entry points (ConfirmScreen and others call `go('orders')`) to My Tasks.
Gain: Medium      Effort: S
Plan: NEW

[A10] Approve screen can release money without showing the amount, and has a second, differently-worded twin
What the user feels: if the task fails to load, "Held safely" shows a dash and the "Confirm and release payment" button is still live. Elsewhere the same step is called "Approve and release payment".
Evidence: `screens/ConfirmScreen.tsx:63-71` (failure shows only a toast), `:88` (`'—'`), `:193` (button "Confirm and release payment"); `screens/ActiveScreen.tsx:502` ("Approve and release payment"); `lib/walkthrough.ts:41` says "tap Approve".
Change: disable the button and show `LoadFailed` until the amount is known; pick one word ("Approve") everywhere. Longer term, merge the two approve screens.
Gain: Medium      Effort: S
Plan: NEW

[A11] Review screen cannot be skipped
What the user feels: right after releasing money they are pushed into a star-rating page with no "Later" button.
Evidence: `screens/ConfirmScreen.tsx:129` and `screens/ActiveScreen.tsx:316` both `go('review', ...)`; `screens/ReviewScreen.tsx` has no skip control (no match for skip/later) and ends with `go('myTasks')` (`:121`) which pushes a screen instead of replacing the review.
Change: add a "Not now" link beside Submit that goes to My Tasks, and use `reset` so Back does not return to the review.
Gain: Medium      Effort: S
Plan: NEW

[A12] Greyed Continue buttons give no reason
What the user feels: on the first post step and the "Your post" step the Continue button is grey and does nothing; nothing says "write at least 5 characters" or "title needs 4 letters".
Evidence: `screens/AiPostScreen.tsx:1797` (`disabled: prompt.trim().length < 5 ...`), so the toast at `:633` ("Tell us a bit more...") can never fire; `:1801` and `:703-704` (`canLeaveBrief`: title 4+, description 10+) with no inline text except for contact-info errors; `screens/OnboardingScreen.tsx:404` (name) and `:308` (username) behave the same way.
Change: keep the button looking active, and on tap focus the missing field with a short inline line (the same pattern the sign-in screen uses on desktop, `AccessScreen.tsx:591-600`).
Gain: Medium      Effort: S
Plan: NEW

[A13] Post "When" step has a three-sentence explanation
What the user feels: a wall of small print on a step whose answer is usually the default.
Evidence: `screens/AiPostScreen.tsx:1437` ("Workers see this date. If it passes with nobody picked, the task stays open and we remind you to pick a new one. No fixed date keeps it open until you pick someone."). The same step also shows "From what you wrote" and a timeline of rows.
Change: one line ("Workers see this date. No fixed date keeps it open until you pick someone.") and move the "if it passes" rule into a small "More" link.
Gain: Low      Effort: S
Plan: NEW

[A14] "Nothing is paid now" is said four times before the post button
What the user feels: the same reassurance on the price step, in the money box, and in the green promises, so the real promises (privacy) blur.
Evidence: `screens/AiPostScreen.tsx:1503` ("You pay only when you pick an offer"), `:1758` ("Nothing is charged now."), `:1772` ("Nothing is paid now. When you pick someone ... ") plus the box row "Held safely when you accept an offer".
Change: keep the pledge at line 1772 and the money box; shorten line 1503 to "Your price. TaskDrop holds it until you approve."
Gain: Low      Effort: S
Plan: IN PLAN BUT WEAKER (1.9 item 3 asks for the two promises; it does not ask for them to be repeated)

[A15] Eight steps stay, but a person cannot jump to the end
What the user feels: after setting the price an everyday task still needs three more Continue taps (Where, Options "Skip this step", then Review) to reach Post.
Evidence: `screens/AiPostScreen.tsx:107` (`ORDER`), `:1797-1821` (the primary button per step), no "Post now" anywhere in `src` (search for "Post now" finds nothing). Place is pre-filled (`:523-550` default place logic).
Change: keep all eight steps (owner rule 28 Nov), but from the Price step onward add a secondary "Review and post" link that jumps to step 8. That is exactly plan A6 "Post now".
Gain: High      Effort: S
Plan: IN PLAN (task 1.13, item A6 "Post now"; not built)

[A16] Home composer is a pretend text box
What the user feels: they tap what looks like a text field and a new full screen opens, then the keyboard slides up.
Evidence: `components/HomeSections.tsx:294-310` (a `Pressable` that calls `go('aiPost')`, placeholder "Tap to type it your way: clean my kitchen"), `screens/AiPostScreen.tsx` text field with `autoFocus` at the "what" step.
Change: leave the design, but start the screen transition and the keyboard together (`autoFocus` is already set) and carry the typed example if the person tapped one of the day chips. Low urgency; measure on the phone before touching.
Gain: Low      Effort: S
Plan: NEW

[A17] Phone Home (Hire) stacks about nine blocks and the "Just posted" ticker sits above the composer
What the user feels: the first thing under the area bar is other people's tasks, not the one action.
Evidence: `components/HomeSections.tsx:456-480` (order: area bar, Just posted, hero composer, Needs now, helpers map + shortcuts, Only on TaskDrop, Ideas, then footer rail "Workers offering services near you", then Help improve). The order is the owner's (live app order), so only the ticker position is questioned.
Change: put the composer first and the ticker right under it. Do not touch the other order.
Gain: Low      Effort: S
Plan: IN PLAN BUT WEAKER (1.19 H "Simpler Home" and decision on Home order; ticker position is not mentioned)

[A18] Username page is written twice, in two places, with jargon
What the user feels: "you can sign in with it once you set a password" means nothing to a first-time user.
Evidence: `screens/PickUsernameScreen.tsx:89-91` and `screens/OnboardingScreen.tsx:329` carry the same sentence ("... you can sign in with it once you set a password"). The compulsory-username page cannot be left (`PickUsernameScreen.tsx:35` blocks Android Back) and the only exit is "Sign out" (`:72`).
Change: "This is how people find you on TaskDrop." only, and put the password hint in Profile settings. Also add a short inline "Taken, try another" with two suggestions from the check.
Gain: Low      Effort: S
Plan: NEW

[A19] Walkthrough text names a button the app does not have
What the user feels: the story says "Tap Choose this offer"; later the confirm sheet says "Hire and pay" and the next screen "Pay".
Evidence: `lib/walkthrough.ts:39` ("Tap Choose this offer"), `screens/TaskManageScreen.tsx:905` ("Hire and pay"), `screens/EscrowScreen.tsx:378`. Also "Approve" (`walkthrough.ts:41`) vs "Confirm and release payment" (`ConfirmScreen.tsx:193`). The words for the same action also differ in toasts: "is hired", "Paid and held", "Payment released".
Change: one verb list for the money steps (Choose offer / Pay / Approve) used on buttons, toasts and the walkthrough.
Gain: Low      Effort: S
Plan: NEW

[A20] Razorpay is named inside the payment screens, and a test banner shows to everyone on staging
What the user feels: "Held by Razorpay until you approve" is a vendor name rather than a promise from TaskDrop.
Evidence: `screens/EscrowScreen.tsx:297` ("Held by Razorpay until you approve"), `:329-331`, and `screens/TaskManageScreen.tsx:902`. The safe-payment sheet elsewhere says "TaskDrop holds".
Change: say "Held safely until you approve" on screen, and keep Razorpay only in the small print and the legal page. Owner choice, since the vendor name may be a trust signal.
Gain: Low      Effort: S
Plan: NEW

[A21] Splash holds a fresh install for 2.6 seconds before sign-in
What the user feels: a branded animation, then sign-in. Skippable by tap, but the only label is "Continue" and nothing says to tap.
Evidence: `screens/SplashScreen.tsx:93` (`setTimeout(leave, 2600)`), `:106` (full-screen Pressable, `accessibilityLabel="Continue"`). Returning users skip it (`navigation/NativeRoot.tsx:60`), so it costs only a new install.
Change: keep as is, or cut to about 1.6 s. Low value, listed so it is not mistaken for a problem.
Gain: Low      Effort: S
Plan: NEW

---

#### 3. "Later" list (new feature ideas, parked until after the freeze)

- Remember the last price per category and offer it as the first suggestion at the price step.
- "Same as last time" button at the top of the composer for repeat posters (one tap re-posts the last task with new date).
- Offer Google sign-in or Apple "hide my email" earlier for people who give up at the phone code (SMS delay).
- Progress strip for the guest "post then account" path ("Almost posted: 2 steps left").
- UPI intent deep link straight to the user's UPI app from the confirm sheet.

#### 4. What I could not check

- No screen was run: no phone, no browser, no timings. The tap counts are from reading the code paths, so a flag-off feature (for example Google or Apple sign-in) can change them.
- Server answers (how fast the 6-digit code arrives, whether `lockBid` is safe to repeat after the Pay screen's second try, whether the unpaid-lock watchdog from B21 is built) were not read.
- The AI post screen keyboard and scroll behaviour on a real Android phone: `KeyboardSafe` is used (`AiPostScreen.tsx:2034`), but real-device behaviour was not tested.
- `AiPostScreen.tsx` was changing while I read it (line numbers drifted by about 110). Findings A12, A13, A14, A15 cite the last read.
- Admin and server code were out of scope for area A.

---

### Area B: Earn (helper) path and shared screens (read-only review, 30 Nov 2026)

All paths below are under `Taskdrop user/apps/mobile/src/screens` unless stated. Plan searches were done with Grep on `docs/ULTIMATE_PLAN.md`.

#### Step counts

**Path 1: first open in Earn mode to a sent offer** (Splash, Intro, sign-in, username and onboarding belong to area A and were not re-walked; counts for them are approximate)
1. Splash (automatic) -> Intro/Welcome (1 tap) -> sign-in (phone number, then code; on staging the code is auto-filled; 1 required field + 2 taps) -> pick username (1 field + 1 tap) -> onboarding -> Home. About 6 screens, about 6-7 taps, 2 required fields.
2. Switch to Earn: 1 tap on the mode switch. First time only, `WorkerSetupScreen` opens (`lib/useSwitchMode.ts:22`). It has 0 required fields; one tap on "Start earning" (WorkerSetupScreen.tsx:137). Then Home in Earn mode.
3. Fastest offer: the Home job card button sends an offer at the posted price in 1 tap (HomeScreen.tsx:657-678), with no confirmation. Normal route: card (1 tap) -> `TaskDetailScreen` -> "Send offer - Rs X" (1 tap; price pre-filled, proposal and finish-time optional) (TaskDetailScreen.tsx:427-455).
4. Total from install: about 8 screens and about 10-11 taps to a sent offer, 2 required fields (phone, username). After the one-time setup, a repeat helper needs 2-3 taps (Home -> card -> Send offer).

**Path 2: offer accepted to money received**
1. Push or Notifications row (1 tap) -> app runs 3 calls (`getTask`, `listMyAssignments`, `attachPosters`) -> `SwipeScreen` (NotificationsScreen.tsx:134-170).
2. Swipe to start, or the "Start the task" button (SwipeScreen.tsx:231, 293) (1 gesture) -> `ActiveScreen`.
3. Do the work. Chat is optional.
4. Fill what "Mark work done" needs: a summary of at least 10 characters (required field), plus before/after photos or a live photo if the poster asked (ActiveScreen.tsx:287-296, 593). About 4-6 taps.
5. Wait for the customer to approve (up to `TIMING.REVIEW_WINDOW_DAYS` = 3 days) or auto-release.
6. Money: under Plan B it goes to the saved bank or UPI. Before that, once, "Get paid" needs 3 fields (name on PAN, PAN, UPI or bank) (`components/GetPaidSheet.tsx:18`). That sheet is only reachable from the Wallet tab (MoneyScreen.tsx:143-150, 203) and Profile.
7. Total: 4-5 screens, about 8 taps, 1 required field every job, 3 required fields once.

---

#### Findings (ranked roughly by value)

[B1] Active job and Help text still promise a wallet and a withdraw under Plan B
What the user feels: A helper finishes a job, is told "your earnings are on the way to your wallet ... then withdraw", opens Wallet and finds there is no balance and no withdraw.
Evidence: ActiveScreen.tsx:384 and :603 ("Your earnings are on the way to your wallet."), :709 ("Earnings clear after {fees.clearingDays} days, then withdraw to UPI or bank."). `ActiveScreen.tsx` has no `useMoneyMode`/`planB` check at all (grep: 0 hits), unlike CompareScreen, EscrowScreen, MyTasksScreen, OrdersScreen, TaskManageScreen. SupportScreen.tsx:70 FAQ "How do I withdraw money?" (open your wallet and choose Withdraw, PAN, clearing period) with link at :71; SupportScreen.tsx:81 and AccountScreen.tsx:623 ("Your tasks and wallet stay safe", "no money in the wallet"). `WithdrawScreen` is still registered (navigation/registry.tsx:85) and has no Plan B guard (grep planB in WithdrawScreen.tsx: 0).
Change: Gate these strings on `planB` ("Your payment goes straight to your bank or UPI after the customer approves"). Drop the clearing-days sentence under Plan B. Reword the FAQ and the delete-account text. Make `withdraw` redirect to Wallet under Plan B.
Gain: High      Effort: S
Plan: NEW (plan has Plan B screens such as the Wallet redo at line 7129, but nothing about ActiveScreen, Support or Account copy)

[B2] The helper is never asked for "Get paid" details until after they are hired
What the user feels: A helper sends offers, wins one, and only then learns they must add PAN and bank or UPI; the poster may be blocked or the helper delayed.
Evidence: The only place to set up payout is the Wallet tab and Profile (MoneyScreen.tsx:143-150 "Add your bank or UPI to be hired", :201-203; ProfileScreen.tsx:658). Nothing in TaskDetailScreen.tsx, HomeScreen.tsx, SwipeScreen.tsx, ActiveScreen.tsx or WorkerSetupScreen.tsx mentions payee/get paid (grep: 0 hits). Both offer paths just call `placeBid` (TaskDetailScreen.tsx:441, HomeScreen.tsx:671).
Change: After "Start earning", or on the first offer sent, show one soft card/sheet "Add where to send your money (1 minute)" using the existing `GetPaidSheet`, and a one-line reminder on the "offer accepted" notification. Keep it skippable if the server allows offers without it.
Gain: High      Effort: S-M
Plan: NEW (grep "get paid|payout setup|add your bank" finds only old wallet-era lines)

[B3] One tap on a Home job card sends an offer instantly, then throws the helper off the feed
What the user feels: A mis-tap commits an offer at the poster's price with no check, and the screen jumps to Orders so browsing stops.
Evidence: HomeScreen.tsx:657-678 `onAccept` -> `placeBid` at `row.amountMinor`, `timeLimitMinutes: 240` hard-coded, then `go('orders')` (:677). TaskDetailScreen.tsx:453 does the same `go('orders')`. The detail page adds an optional finish-time picker (migration 216) and proposal, which the card path skips, so the poster gets no date for no-date tasks.
Change: Keep the one-tap speed but show a 3-second "Offer sent at Rs X - Undo / Add details" toast and stay on the feed; no `go('orders')` unless the helper taps "See my offers".
Gain: High      Effort: S
Plan: NEW

[B4] Chat message appears only after the server answers; the list scrolls to the bottom on every change
What the user feels: On a slow mobile connection the sent text vanishes from the box and does not show in the thread for seconds. Reading older messages gets yanked down when anything changes.
Evidence: ChatScreen.tsx:293-320 `send`: `setDraft('')` then `await post(text)`; the bubble is added only after `sendMessage` returns (:268-274). No pending bubble and no retry button; failure puts the text back in the box and flashes a toast (:314-316). :497 `onContentSizeChange -> scrollToEnd({animated:true})` fires on every size change, including an image finishing loading. The thread is a plain `ScrollView` (:492), not a list, so a long chat renders all rows. No typing or read indicator (grep "typing|seen|readAt": nothing).
Change: Add the bubble at once as "sending" (grey tick), switch to "failed - tap to retry" on error. Scroll to the end only when the user is already near the bottom. Use an inverted list for long chats.
Gain: High      Effort: M
Plan: NEW (grep optimistic/typing/retry-send: no hits)

[B5] Opening a notification costs 2-3 calls in a row before anything shows
What the user feels: Tap an alert, the row shows a spinner for a moment, then the screen switches mode and opens, which is slow on mobile data.
Evidence: NotificationsScreen.tsx:134-170 `open`: `getTask` -> (promotion alerts: another `getTask`) -> `listMyAssignments(userId)` (the whole list) -> `attachPosters` -> `go`. It also silently calls `setMode` (:158, :164). Message alerts skip this (:143), which is the good pattern.
Change: Add `task_id` + `role` + target screen to the notification row on the server (or one `resolveNotification` call), so the tap goes straight to Swipe/Active/Chat/TaskDetail with one request. Show the target's skeleton at once.
Gain: Medium      Effort: M
Plan: IN PLAN BUT WEAKER (plan line 1538 section rewrote notification words, not tap speed)

[B6] Two ways to send a detailed offer, landing on different screens
What the user feels: After a detailed offer they land on a Hire screen; after a quick one they land on Orders.
Evidence: Inline "with proposal" form in TaskDetailScreen.tsx:917-950 and a separate `BidSheet` (openBid :407-412). The inline path ends `go('orders')` (:453); the sheet's `onPlaced` ends `go('myTasks')` (:985), which is the poster's list. The comment at :395-399 says one `placeBid` underneath, so the two UIs only duplicate each other.
Change: Use one form. If the sheet stays for editing, send both to `orders` (Earn mode).
Gain: Medium      Effort: S
Plan: NEW

[B7] "Work for you" duplicates Find work and has no real empty or error state
What the user feels: A Profile menu item shows a thin list, a different ranking from Find work, and nothing helpful if it fails.
Evidence: ProfileScreen.tsx:46 label "Work for you" -> `myQuotes`. MyQuotesScreen.tsx:33-48 loads 40 open tasks, no location or filter, matches skills by substring; docstring (:14-15) says "quotes posters have sent on the worker's own service listing", which is not what it does. Errors only `flash` (:55); empty text exists but no retry. Zero accessibility labels (grep: 0).
Change: Fold it into Find work (a "For my skills" chip) and drop the Profile row, or at least add near-me filtering, an error card with Try again, and fix the name.
Gain: Medium      Effort: S-M
Plan: NEW

[B8] Three search surfaces with two different filter systems
What the user feels: The filters set on Find work/map do not apply to Search and vice versa; the same words give different results.
Evidence: HomeScreen.tsx:705 and HomeSections.tsx:268 send an empty search to `go('search')`. SearchScreen.tsx has its own radius/budget/pillar state (:40-41, `searchTasks` at :199) and does not import `jobFiltersStore` (imports :1-26). ExploreScreen uses `jobFiltersStore` (ExploreScreen.tsx:47), which plan D27 (line 2202) says is the single filter set for map and list.
Change: Make Search a thin entry (recent searches, suggestions) that opens Find work with the query and the shared filters, then remove the duplicate sliders.
Gain: Medium      Effort: M
Plan: IN PLAN BUT WEAKER (D27 task 1.17 unified map and list, left SearchScreen out)

[B9] Helper Home shows no "your jobs / next step" strip
What the user feels: A helper with a job to start or a payment waiting must switch to the My Work tab to find it; Home is only a job list.
Evidence: HomeScreen.tsx worker branch (:700-1054) draws header, chips, "Work near you" and urgent rows; grep for next step / active job / waiting returns nothing for the worker. The Hire side has "Your published tasks" with one next step per card (plan line 1836).
Change: Add one compact row at the top of Earn Home: "Start: <job>" / "Waiting for approval: Rs X" / "Offer accepted", from data already loaded for Orders. Hide when empty.
Gain: High      Effort: M
Plan: NEW (Hire side only is in plan)

[B10] Money at a glance: Earn Home cards do not show what the helper takes home
What the user feels: The card shows "Their offer Rs X" and the helper must open the task to see the amount minus 10%.
Evidence: HomeScreen.tsx:262 `priceLabel = 'THEIR OFFER'`; the "You earn after the 10% fee" box exists only on the detail page (TaskDetailScreen.tsx:~893-898, inside `split && worker`). Offer cards on Orders were not checked.
Change: Put "you earn Rs Y" as a small second line on Earn cards and in the offer-sent toast, using `workerEarnsMinor`.
Gain: Medium      Effort: S
Plan: NEW

[B11] "Mark work done" is disabled with no stated reason for photos
What the user feels: A grey button, and no sentence saying "add the before and after photos".
Evidence: ActiveScreen.tsx:593 `disabled={... || !photosReady}`. The helpful flash messages at :294-295 can never run, because a disabled button cannot be pressed. Only the summary has a live hint (:545).
Change: Keep the button enabled and show the flash, or print the missing item under the button ("Still needed: after photo").
Gain: Medium      Effort: S
Plan: NEW

[B12] Alerts cannot be tuned and have no grouping
What the user feels: Every message, offer, status change and promotion lands in one list; there is no way to mute a category, so helpers on busy tasks get noise.
Evidence: NotificationsScreen.tsx:28-47 lists a dozen kinds in one flat feed, two tabs (Unread/All). AccountScreen.tsx has no push or alert setting (grep push/alerts: nothing). Deep links themselves are good (ticket, promote, chat, task).
Change: Polish only: group "message" alerts per task (one row, "3 new"). A "Quiet hours" or "Messages only" switch goes in the "later" list because it is a feature.
Gain: Medium      Effort: M
Plan: NEW

[B13] Inbox never updates by itself
What the user feels: A new message appears in Notifications and in the chat but the Inbox list stays old until the screen is reopened.
Evidence: InboxScreen.tsx:38-58 loads once per `focusTick`/`retry`; no subscription (Chat uses `subscribeToMessages`, ChatScreen.tsx:236; Notifications uses `subscribeToNotifications`, :103). `CrewScreen.tsx:48` polls on a timer, which is a third chat style.
Change: Subscribe the Inbox to the same message stream (or refetch on a new-message event); move the crew chat onto the shared chat code.
Gain: Medium      Effort: M
Plan: NEW

[B14] Plan B wallet hero uses raw white hex; tab still called "Wallet"
What the user feels: Mostly invisible; the title "Wallet" suggests a balance.
Evidence: MoneyScreen.tsx:189, :192, :252 use `'#FFFFFF'` (repo rule says theme tokens only). MoneyScreen.tsx:36 `WALLET_LINE` explains it. WalletScreen.tsx:1089-1098 shows `MoneyScreen` for Plan B and the old body otherwise, so both worlds live in one 1,104-line file.
Change: Use a theme token for white text. Consider "Earnings" as the helper tab name under Plan B (copy only).
Gain: Low      Effort: S
Plan: NEW

[B15] Wallet page keeps a "Withdrawals" block for a flow with no withdrawals
What the user feels: A "Withdrawals" section and "old TaskDrop wallet" wording on a screen that says there is no balance.
Evidence: MoneyScreen.tsx:446-449 ("Money you asked to take out of your old TaskDrop wallet..."), rendered at :641 and :694.
Change: Make sure it shows only when old rows exist (already conditional at :444, re-check on staging) and rename it "Old wallet withdrawals".
Gain: Low      Effort: S
Plan: IN PLAN BUT WEAKER (kept on purpose per code comment B9)

[B16] Profile menu rows share icons and repeat
What the user feels: "Ideas & feedback" and "Promotions" use the same trending icon; "Saved tasks" and "Promotions" appear in more than one list.
Evidence: ProfileScreen.tsx:40 and :48/:56 (`trending`), :49 and :55 ("Saved tasks" twice in the two arrays), :48/:56 ("Promotions" twice).
Change: Give each row its own icon and confirm only one list shows per mode.
Gain: Low      Effort: S
Plan: NEW

[B17] Accessibility names are thin on list screens
What the user feels: With a screen reader, cards on Inbox, Saved, Disputes, Crew, MyQuotes and Ideas read as unnamed buttons.
Evidence: grep -c accessibilityLabel: Inbox 0, MyQuotes 0, Saved 0, Crew 0, Disputes 0, Ideas 0, Home 1 (in a 1,058-line screen), Search 1, WorkerSetup 1. `Pressy` gives role="button" by default (components/primitives.tsx:52), so only the names are missing.
Change: Add one label per row ("<title>, Rs <price>, <distance>") on the shared row components (RowCard, job card) so every screen gets it.
Gain: Medium      Effort: S-M
Plan: IN PLAN BUT WEAKER (plan B7 covers slide-to-start only; no list-wide pass)

[B18] Failed loads only flash a toast on several screens
What the user feels: A toast disappears and the screen stays blank or stale with no way to retry.
Evidence: MyQuotesScreen.tsx:55; Saved, Disputes, Regulars, PublicProfile and Search have retry count 0 in grep. Inbox (InboxScreen.tsx:30-32 retry card) and Notifications are the good model.
Change: Reuse the Inbox "could not load / Try again" card on these screens.
Gain: Medium      Effort: S
Plan: NEW

[B19] Search has no loading or empty state of its own
What the user feels: Typing in Search shows nothing while the wait and the request run.
Evidence: SearchScreen.tsx:194-205 (debounced `setTimeout`, then `searchTasks`) with no loading or empty component (grep EmptyState/skeleton/Loading: 0).
Change: Show "Searching..." then "0 tasks, try a bigger area" using the Home pattern (HomeScreen.tsx:889-908).
Gain: Low      Effort: S
Plan: NEW

[B20] Offer price below the minimum shows no message under the box
What the user feels: Typing Rs 10 turns the small line red but the reason only shows as a toast, if at all.
Evidence: TaskDetailScreen.tsx:348 `underMin`, :352 colours the delta, :428-433 `flash(quoteNote)`; the button is disabled (:964), so that flash is unreachable.
Change: Show `quoteNote` as a line under the amount.
Gain: Low      Effort: S
Plan: NEW

[B21] Help and Support are two screens that overlap
What the user feels: Two places for "contact us"; Help has tickets, Support has FAQ and a button back to Help.
Evidence: HelpScreen.tsx:122 links to Support; SupportScreen.tsx:128 links back "Open Help & support"; Support has 9 FAQ answers that repeat Help content and carry the stale wallet copy (B1).
Change: Keep Support as the public page only; inside the app, use one shared FAQ list so Plan B edits happen once.
Gain: Low      Effort: S
Plan: NEW

[B22] "Sample card" messages can reach testers
What the user feels: Odd alerts "This is a sample card, open a real task".
Evidence: HomeScreen.tsx:662-664 and TaskDetailScreen.tsx:408, :428-429 ("This is a sample task").
Change: Remove the sample-id branches if no sample rows ship any more, or hide sample rows outside dev.
Gain: Low      Effort: S
Plan: NEW

---

#### Checked and fine (no finding)
- Start of a job now has a button plus the slide (SwipeScreen.tsx:231, 293), so old plan item B7 (slide-only) is fixed in code.
- WalletScreen switches to the Plan B ledger (WalletScreen.tsx:1089-1098); MoneyScreen copy is Plan B correct ("Paid per task, held by Razorpay").
- Chat keeps the draft on failure (ChatScreen.tsx:314), blocks double send, filters contacts before the work starts, and uses `KeyboardSafe`.
- WorkerSetup has no required fields; only a contact-in-bio block.
- Explore uses the shared filter store, a filter sheet, removable chips, a "Sorted by" line and a count line (ExploreScreen.tsx:1034, 1160-1177).

#### Later list (new feature ideas, parked until after the freeze)
1. Per-category notification settings and quiet hours (B12).
2. Typing and read receipts in chat.
3. A "next payout" estimate on the Earn Home.
4. Saved search alerts for helpers ("tell me when a job like this is posted").
5. Offer templates (one-tap reusable proposal text).

#### Not checked
- Splash, Intro, sign-in, username and onboarding (area A), so first-run counts are approximate.
- Live behaviour, load times and network call counts on staging or the phone (code-only pass).
- Offers list on `OrdersScreen`, and `ConfirmScreen`/`EscrowScreen` beyond a Plan B grep.
- ProfileEdit, PublicProfile, Regulars, Streaks, Ideas and Disputes were checked only for states and labels, not line by line.
- Whether the server blocks hiring a helper with no payee (decides how serious B2 is).

---

### Area C: speed and smoothness of the user app (read-only review, 30 Nov 2026)

Code: `Taskdrop user/apps/mobile`. Nothing was run on a phone (no profiler). All numbers below are from files on disk or from reading code.

#### Measured numbers

| What | Number | Source |
|---|---|---|
| Android JS bundle (Hermes bytecode) | 7,189,288 B = 7.19 MB; 3.11 MB gzipped | `dist/_expo/static/js/android/index-294d06ff....hbc` (export dated 29 Nov 12:05, about 1 day old) |
| Same bundle, modules | 2,452 modules, 12.7 MB raw source before minify | `.hbc.map` sourcesContent, summed by package |
| Biggest parts of that raw source | react-native 2.2 MB, expo-router 1.34 MB, app code 3.29 MB (components 1.23, screens 1.03, src-other 1.02), Sentry family about 2.2 MB (17%), Supabase packages about 1.64 MB, react-native-svg 0.27 MB, maplibre RN 0.13 MB | same |
| Web export | none on disk (`dist` is Android only). Last known: ONE 1.3 MB script, Lighthouse 35 (phone) / 62 (laptop), page waits about 7 s after the script arrives | `docs/QUALITY_ROUND3.md` lines 15-20 (2 Nov) |
| Fonts in the export | 15 TTF files, 2.31 MB total; 14 look like Plus Jakarta Sans weights/italics (about 95 KB each), only 5 weights are used | `dist/assets`, `src/AppProviders.tsx:69` |
| Other assets | 54 files, 3.0 MB in `dist/assets`; `apps/mobile/assets` 712 KB (walkthrough JPGs 11 files, biggest 70 KB) | du |
| APK, production r29 | 53.95 MB (arm64-v8a only). Inside: native libs 37.9 MB uncompressed (libmaplibre 10.8, libreactnative 7.0, libappmodules 2.8), classes.dex 9.7 MB, JS bundle 7.18 MB, resources.arsc 1.5 MB | `C:\complete taskdrop\apk\taskdrop-production-r29.apk`, unzip -l |
| AAB | 37.2 MB (`taskdrop-production-r29-vc6.aab`). Dev/beta APKs r28c to r29-banner: 53.9 to 54.0 MB each | apk folder |
| Android build flags | Hermes on, new architecture on, R8 minify on, `shrinkResources` not set (off), `reactNativeArchitectures` lists 4 ABIs in gradle.properties (production APK is arm64 only), PNG crunch on | `android/gradle.properties`, `android/app/build.gradle:69,125-129` |
| Lists | FlatList used in ONE place (`components/ui.tsx:143`, `ScreenList`, used by Home and Explore). 196 `.map(` in screens. `React.memo` used 6 times in the whole app | grep |
| Animations | `useNativeDriver: false` 14 places, `true` 44 places | grep |
| Timers | 13 `setInterval` sites (see C13) | grep |
| Server list caps | `MY_LIST_MAX = 500` (my tasks, bids, assignments, chat messages), notifications 50 | `supabase/functions/api/reads.ts:4,351-372,1251,1267` |
| Network calls per screen | already counted in `docs/API_CALLS.md` (56 requests / 171 ops across both walks, Home cold start 7 requests); not repeated | docs |

#### Findings

[C1] Every screen and library is loaded before the first screen (no inline requires, no lazy screens)
What the user feels: on a cheap Android phone the app sits on the dark start screen longer than it needs to, because the phone reads and runs code for 60 screens it may never open.
Evidence: `node_modules/@expo/metro-config/build/ExpoMetroConfig.js:462` sets `inlineRequires: false` and `apps/mobile/metro.config.js` does not turn it on. `src/navigation/registry.tsx:1-60` imports all 60+ screens statically; the native route `src/app/screen/[name].tsx` and the web `ScreenHost` both pull in that one registry. Bundle is 7.19 MB bytecode, 2,452 modules, 3.29 MB raw app code. The only `import()` calls are App Check, Apple sign-in, maplibre-gl on web (`GlMap.web.tsx:43`) and image tools.
Change: turn on `inlineRequires: true` in `metro.config.js` (one setting; check with the existing tests and one phone run), and on web load rarely used screens (Wallet, Withdraw, AiPost, Help, Legal, Disputes, Crew, BigDay, Ideas) with `React.lazy`. Measure cold start before and after on the phone (adb `am start -W`).
Gain: High      Effort: S (inline requires) to M (web lazy screens)
Plan: IN PLAN BUT WEAKER (task 3.6 / F1 covers only the website's first load, "Not started yet" since 11 Nov, and says the Android app is not affected; Android start-up has never been measured)

[C2] The website is still one 1.3 MB script that blocks the first screen
What the user feels: a link from a friend opens a blank dark page for several seconds on a mid-range phone.
Evidence: `docs/QUALITY_ROUND3.md:20` (index script 1.3 MB, about 7 s before first draw, Lighthouse 35). `App.tsx:1-20` imports every shell part statically; `app.json` web `output: "single"`. No web export on disk now, so the current size is not re-measured.
Change: do F1 as planned (late-load the map, composer and charts; split screens as in C1) and re-measure with `npm run web:export` plus Lighthouse. Add a script-size line to CI so it cannot grow back silently.
Gain: High      Effort: M
Plan: IN PLAN (task 3.6, F1, open; gate 4 target Lighthouse 70)

[C3] Unused font weights are shipped, and the whole app waits for five fonts before drawing anything
What the user feels: on the website nothing appears until five font files have downloaded; on every platform the update download is bigger than needed.
Evidence: `src/AppProviders.tsx:69-82` (`useFonts` for 5 weights, then returns a blank dark View until done). The import is the package barrel (`from '@expo-google-fonts/plus-jakarta-sans'`), and `dist/assets` holds 15 TTFs, 2.31 MB, while only 5 weights (about 0.48 MB) are used, so about 0.85 MB is dead weight in every OTA update. One further TTF of 970,844 B (`dist/assets/8b042be1...`) could not be named here; find where it comes from.
Change: import each font file by path (`@expo-google-fonts/plus-jakarta-sans/400Regular/PlusJakartaSans_400Regular.ttf` style) or list the 5 in the `expo-font` plugin config; on web draw with the system font straight away (swap) instead of a blank view; identify the 970 KB font.
Gain: Medium      Effort: S
Plan: NEW

[C4] Start-up shows two blank dark screens and the splash is not held on purpose
What the user feels: a short empty dark flash after the splash, twice (fonts, then sign-in check).
Evidence: `src/AppProviders.tsx:79-81` and `src/app/_layout.tsx:21` both return an empty `#0F1012` View; no `preventAutoHide` / `hideAsync` anywhere in `src` or `app.config.js` (grep), so the system splash hides at first render, before fonts and the session are ready. Session restore (`providers/AuthProvider.tsx:360-381`) awaits `Linking.getInitialURL`, `getSession`, `loadGuestChoice` one after another.
Change: hold the splash with `SplashScreen.preventAutoHideAsync()` and hide it when fonts and `ready` are both true; run `getInitialURL`, `getSession` and `loadGuestChoice` together with `Promise.all`.
Gain: Medium      Effort: S
Plan: NEW

[C5] The first server call of every app start waits for the App Check token (up to 3 seconds)
What the user feels: Home shows spinners longer on a cold start, only on Android builds.
Evidence: `lib/gateway.ts:89` awaits `appCheckHeaders()` before every call; `lib/appCheck.ts:21-60` starts Firebase and Play Integrity only when the first call asks, then waits for the token with a 3 s cap (`Promise.race`). `docs/API_CALLS.md` already moved app-config to the script load, but not App Check.
Change: call `appCheckHeaders()` once (fire and forget) from `AppProviders.tsx` at script load, next to `refreshAppConfig()`, so the token is ready by the time the first read goes out.
Gain: Medium      Effort: S
Plan: NEW

[C6] Every server ping triggers an extra round trip, then refreshes every open tab
What the user feels: after a notification or chat message arrives, the whole app does a burst of re-reading, and the screen shows the change a beat late.
Evidence: `data/extras.ts:120-129` (a ping makes the app call `getNotification` first), `providers/SyncProvider.tsx:36-47` (only after that does it wait 400 ms, then `setVersion`). `useFocusTick()` (`providers/NavProvider.tsx:281`, `NavProvider.native.tsx:76`) adds that version and is read by Home, Explore, My Tasks, Wallet, Profile, Chat, Inbox, MoneyScreen and more (18 files). Every mounted tab re-asks together, including tabs out of view (web keeps 5 tabs mounted with `display:none`, `navigation/ScreenHost.tsx:105-113`; native keeps built tabs alive, `navigation/TabRoute.tsx`). `SyncProvider` ignores the notification it fetched.
Change: let `SyncProvider` bump straight from the ping (no `getNotification`); and let only the tab in front refetch at once, marking the others stale to refetch when they come back (the native `ScreenScope` already has this pattern).
Gain: High      Effort: S for the first part, M for the second
Plan: NEW (API_CALLS.md section 3 added the 30 s reuse rule but not this)

[C7] A new chat message needs a ping plus a second request before it is drawn
What the user feels: chat is a little slower than WhatsApp: the message is on the server a moment before it shows up.
Evidence: `data/api.ts:386-404`: the live ping carries only the task id; the app then calls `listMessages` with `after`, one at a time (`busy` queue), through the batcher (10 ms window, `lib/batcher.ts:80`) and the Edge Function (cold start possible). `screens/ChatScreen.tsx:236-254` then also calls `markChatRead` and a second `markChatRead` after 1.5 s.
Change: include the message row (id, sender, body, created_at) in the broadcast payload (the channel is private to the person) and draw it at once; keep the fetch only as a catch-up when there is a gap. Do the read mark once.
Gain: Medium      Effort: M (server broadcast change + app)
Plan: NEW

[C8] Poster Home loads in four steps one after another
What the user feels: Home cards appear late and their photos last, most on mobile data.
Evidence: `screens/HomeScreen.tsx:440` `getProfile` first; then two `searchTasks` together (20 near + 60 wide rows, `:446`); then `attachPosters` (`:449`); then `signedMediaUrls` for every row's picture (`:624-638`). Four round trips in a row. `getProfile` is asked a second time at `:557` for the map position.
Change: reuse the profile already held (one shared read), ask the server for posters and signed picture links inside the search reply (the plan already did this for `searchTasksWithPosters`), and trim the wide read from 60 rows to what is shown.
Gain: High      Effort: M
Plan: IN PLAN BUT WEAKER (API_CALLS.md section 7 fixed Find work's two-step wait and Earn Home; poster Home's chain is not listed)

[C9] Long lists are not virtualised except Home and Explore
What the user feels: My Tasks, Messages, Notifications get slower to open and scroll the more history a person has.
Evidence: `ScreenList` (`components/ui.tsx:143`) is the only FlatList. My Tasks (`screens/MyTasksScreen.tsx:608`), Inbox (`InboxScreen.tsx:116,130`), Notifications (`NotificationsScreen.tsx:255`), Saved (`SavedScreen.tsx:112`), Ideas (`IdeasScreen.tsx:144`) and Chat (`ChatScreen.tsx:492,535`) are `ScrollView` plus `.map`. The server hands back up to 500 tasks, bids or assignments (`reads.ts:4`). Chats are deleted after 2 days so chat is bounded; My Tasks is not.
Change: move My Tasks and Inbox to the same FlatList-based list, show the newest 30 first and fetch more on scroll (the server already orders newest first). Leave Chat as is.
Gain: Medium      Effort: M
Plan: NEW

[C10] Home cards re-render all together because the memo is defeated
What the user feels: tapping a chip or pulling to refresh makes the feed stutter on a slow phone.
Evidence: `HomeScreen.tsx:239` `FeedCard = memo(...)` but `renderItem` (`:837-848`) passes fresh arrow functions (`onOpen`, `onCounter`, `onAccept`) every render, so memo never skips. `ScreenList` also wraps `renderItem` in a new function per render (`ui.tsx:152-157`). Only 6 `React.memo` in the app.
Change: pass `row` plus stable handlers (one `useCallback` taking the row id) or give `FeedCard` a custom compare on `row`, `quoted`, `mediaUrl`, `worker`. Same for Explore's `card()`.
Gain: Medium      Effort: S
Plan: NEW

[C11] The map sheet and a few other animations run on the JS thread every frame
What the user feels: pulling the map's bottom bar up stutters when the phone is busy loading pins.
Evidence: `components/MapSheet.tsx:43-44` animates `height` with `useNativeDriver: false` (a layout animation on JS). Also `kit.tsx:200-201` (tab indicator left/width), `Walkthrough.tsx:105`, `SwipeScreen.tsx:82`, `HomeSections.tsx:1235` and 9 more (14 total vs 44 native). Reduced motion is respected widely (`lib/motion.ts`, 20+ files), which is good.
Change: for MapSheet use a native-driven `translateY` (sheet at fixed height, moved by transform) instead of animating height; leave the short progress bars.
Gain: Medium      Effort: M
Plan: NEW

[C12] Sentry session replay and profiling are set up for every Android session
What the user feels: a bit more battery and jank on low-end phones, for data the team rarely needs.
Evidence: `lib/monitoring.ts:65-94`: `replaysSessionSampleRate` 5% but `replaysOnErrorSampleRate: 1.0`, which on native means the recorder is buffering in every session so an error can pull the last minute; plus `tracesSampleRate 0.1`, `profilesSampleRate 0.5`, `enableLogs`, `enableMetrics`. Sentry packages are about 2.2 MB of the 12.7 MB raw bundle (17%). Cost on a real phone not measured.
Change: measure cold start and a scroll test with replay off on a cheap phone; if it costs anything, keep replay for beta builds only or set the on-error rate low. Drop `@sentry/feedback` if the bug-report sheet does not use it.
Gain: Medium (unmeasured)      Effort: S
Plan: NEW

[C13] Whole-screen timers redraw large screens every second
What the user feels: the Active job screen is heavier than it looks.
Evidence: `screens/ActiveScreen.tsx:157` `setNow` every 1000 ms at screen level (811-line component, redraws everything under it each second while work runs); `screens/AccessScreen.tsx:123` same every second (953 lines, sign-in). `components/myTasks/WorkerCard.tsx:70` has one timer per running card (small, fine). Other intervals are fine (presence 60 s, app-config 5 min, `WalkthroughHost.tsx:53` 1.5 s only while waiting).
Change: move the clock into a small `<Countdown/>` child that owns its own `now`, so only the text redraws.
Gain: Medium      Effort: S
Plan: NEW

[C14] A money animation updates the whole app state 24 times in half a second
What the user feels: after paying or withdrawing, the app stutters for a moment.
Evidence: `providers/AppStateProvider.tsx:112-126` `roll()` runs `setS` every 22 ms for 24 steps; `state` (line 156) is a new object each tick, so the 16 `useApp()` consumers re-render each tick. The interval is also created inside the `setS` updater (line 117), which React may call twice in development.
Change: keep the rolling number in local state of the one screen that shows it (ConfirmScreen, WithdrawScreen call it) or use an Animated value.
Gain: Low      Effort: S
Plan: NEW

[C15] "My" lists are uncapped by the app, and with C6 one ping reloads all of them
What the user feels: accounts with lots of history get slower tabs.
Evidence: server `MY_LIST_MAX = 500` (`reads.ts:4`) used by `listMyTasks`, `listMyBids`, `listMyAssignments`; My Work asks for them as a ten-read batch (`API_CALLS.md` table: Ravi My Work 11 ops). With C6 each ping repeats that batch.
Change: page these reads (30 at a time, newest first) and keep counts in a small separate read.
Gain: Medium      Effort: M
Plan: NEW

[C16] Android release build leaves resource shrinking off
What the user feels: a slightly bigger download than needed.
Evidence: `android/gradle.properties` has no `android.enableShrinkResourcesInReleaseBuilds`, so `android/app/build.gradle:125` gets `false`; `resources.arsc` 1.5 MB and `classes.dex` 9.7 MB in the r29 APK. Note: `build.gradle` release still uses the debug signing config (EAS signs store builds; a local `assembleRelease` would not be store-ready).
Change: set `android.enableShrinkResourcesInReleaseBuilds=true` and compare APK size and a smoke run (R8 is already on).
Gain: Low      Effort: S
Plan: NEW

[C17] Map avatars use the plain React Native Image and re-download when the signed link changes
What the user feels: face pins on the map can flash or reload after about 50 minutes or when links re-sign.
Evidence: `components/MapMarkers.tsx:2,259` uses `Image` from `react-native` with `source={{ uri: photoUri }}`; every other picture uses expo-image with `imageSource()` (stable cache key without the signature, `lib/media.ts:421`). Same plain Image in `JobsMap.tiles.tsx:321` and `MapPicker.tiles.tsx:235`.
Change: use expo-image with `imageSource(photoUri)` in the native markers, keep the fade.
Gain: Low      Effort: S
Plan: NEW

[C18] Realtime channel has no status handling or retry of its own
What the user feels: after a tunnel or lift, chat and alerts can stay silent until the app is reopened.
Evidence: `lib/live.ts:34-48` calls `.subscribe()` with no status callback and no re-join on `CHANNEL_ERROR` / `TIMED_OUT`; the only catch-up is `SyncProvider`'s bump when the app returns to the foreground (`SyncProvider.tsx:49-51`). supabase-js rejoins on its own for most drops, so this is a risk, not a proven bug. Not tested on a phone.
Change: pass a status callback: on error or timeout, reopen the channel after a short delay and bump the sync counter so screens re-read.
Gain: Medium      Effort: S
Plan: NEW

[C19] Home cards fade in with a staggered delay, possibly on every reload
What the user feels: the feed may repeat its fade-in each time Home re-reads, delaying content by up to 560 ms.
Evidence: `HomeScreen.tsx:267` `FadeIn delay={Math.min(index, 8) * 70}` runs on mount (`components/primitives.tsx:78-103`); the load effect sets `setLoading(true)` on every refetch (`HomeScreen.tsx:~478-485`), and the list data is `loading ? [] : feed` (`:836`), which would remount the cards. To confirm on a phone.
Change: show the fade only on the first load of the tab; on later refetches keep the old rows on screen and replace them silently.
Gain: Low to Medium      Effort: S
Plan: NEW

#### Checked and fine (so nobody re-checks it)

- Providers: Theme, Auth, Nav, Mode contexts are all `useMemo`-ed (`ThemeProvider.tsx:90-93`, `AuthProvider.tsx:631`, `NavProvider.tsx:221`); AppState is split in three contexts. No app-wide per-second state.
- Native tabs build only when first shown (`navigation/TabRoute.tsx`), not five feeds at start.
- Presence: one timer per minute, stops in the background (`PresenceBeat.tsx`, `lib/inFront.ts`). app-config: fetched at script load, 5 min poll, with cleanup.
- Reads retry (twice, with delay) and have a timeout; writes carry an idempotency key (`lib/gateway.ts:68-130`). No offline queue, which is acceptable for a marketplace.
- Images: expo-image with a cache key without the signature, ImageKit size tiers thumb/card/full, signing batched per page (`lib/media.ts:365-415`, `HomeScreen.tsx:624-638`); per-marker signing batches into one request (`signMedia` is in `BATCHABLE_OPS`).
- Map: native maplibre is `require`d lazily and only by `.native` map files; web maplibre-gl is `import()`ed (`GlMap.web.tsx:43`); the map clock stops after the intro (`useMapClock` with `ripples=false`); pins are memoised (`MapMarkers.tsx:590-593`).
- Listeners: `AppState`, `BackHandler`, keyboard and document listeners I read all return their remove function; no leak found.
- Hermes and new architecture are on; production APK is arm64 only (37.9 MB native libs), so an ABI split already exists for the APK.
- Bundle: no lottie, no Reanimated, no moment/date-fns, no zod in the app bundle, no icon font package.

#### Not measured

- Cold start time, time to first useful screen, frame rate, memory, battery: no phone profile (phone lock not taken, no profiler run). All start-up claims are from code reading.
- Web bundle size today: no web export on disk; building one was out of scope.
- Real cost of Sentry replay/profiling on a cheap phone (C12).
- Which package the 970 KB TTF in `dist/assets` comes from (C3).
- Per-package compressed size (the numbers above are raw source, not minified size).

---

### Area D: desktop web, public pages and reach (code review only, no browser)

Numbers: contrast ratios computed from `src/theme.ts` (WCAG formula). Label coverage counted by script on 10 screens + SideNav/DesktopFindWork/HomeDesktop.

[D1] Shared task and profile links all show the same generic preview
What the user feels: A helper sends a task link on WhatsApp; the friend sees the generic "TaskDrop · Ask for anything" card, not the task, so nobody taps.
Evidence: `apps/mobile/scripts/web-route-pages.mjs:25-60,64-80` (only 6 fixed pages get their own title/description; `/task/*` and `/profile/*` are `APP_ROUTES` rewritten to the one `index.html`). `src/lib/links.ts:9,65` builds the share text with the link. No `og:` or `twitter:` tag anywhere in `apps/mobile/src`, `scripts` or `app.config.js` (grep found none). WhatsApp does not run JS, so it can only read the static head.
Change: Add a small Cloudflare Worker (or Pages Function) in front of `/task/:id` and `/profile/:id` that returns the head with title, area and price from a public view, plus `og:image`. Until then, at least ship a static 1200x630 `og:image` and title/description for all pages.
Gain: High      Effort: M
Plan: IN PLAN BUT WEAKER (4.3 lists share tags for the public pages only; per-task and per-profile previews are not mentioned)

[D2] No Open Graph / Twitter tags, canonical, apple-touch-icon or web manifest at all
What the user feels: A link pasted into WhatsApp, LinkedIn or iMessage shows a bare URL; adding to home screen gives a blank icon.
Evidence: Expo's generated `index.html` is only modified for title, description and robots (`web-route-pages.mjs:77-90`, `web-env-guard.mjs:111`). `app.json:61-74` has a `web` block (themeColor `#0E8F72`, `display: standalone`), but `output: "single"` with Metro emits no manifest.json, no `theme-color` meta and no `apple-touch-icon` link. No `<link rel="canonical">` (grep none). The favicon is one `assets/favicon.png`.
Change: Extend `pageHtml()` in `web-route-pages.mjs` to inject og:title/description/image/url, twitter:card, canonical (from `originOf()`, production only), `theme-color`, apple-touch-icon and a `manifest.webmanifest` copied to dist. One script, tests already exist.
Gain: High      Effort: S
Plan: IN PLAN (task 4.3 checklist, ULTIMATE_PLAN.md:4468-4478), not built. Should be pulled forward: it is S effort.

[D3] No sitemap.xml; production robots.txt is absent, so unknown paths return the app page
What the user feels: Google lists only the home page; a search for "taskdrop terms" may show nothing.
Evidence: `web-env-guard.mjs:27-28` writes `robots.txt` only for staging; production writes nothing and "takes noindex out". ULTIMATE_PLAN.md:4296 itself says "No sitemap yet". `ROUTE_PAGES` (`web-route-pages.mjs:25-60`) already lists the 6 indexable addresses, so the sitemap is one loop away.
Change: Generate `sitemap.xml` from `ROUTE_PAGES` in production builds only and write a production `robots.txt` with `Sitemap:` and `Disallow` for `/task/`, `/profile/`, `/wallet`, etc. (private screens are rewritten to the app page and would be crawled as soft duplicates).
Gain: Medium      Effort: S
Plan: IN PLAN (task 4.3)

[D4] Landing page is JS-only: crawlers and WhatsApp see an empty div
What the user feels: Search results for the site show no real text beyond the description tag.
Evidence: `output: "single"` (`app.json:73`) = client-rendered SPA; landing is React components `src/components/landing/LandingArt.tsx`, `LandingRealApp.tsx`, `LandingRippleMap.tsx` (468 lines, no static HTML). Plan text (4.3) says the plain public pages are to be "plain and fast instead of app screens" but only the `<title>` and description differ in `dist/*.html`.
Change: Pre-render the landing text (one `<h1>`, three sentences, links to /terms /privacy /support) into `index.html` inside `<noscript>` or a hidden-until-hydrated static block in `pageHtml()`. No framework change needed.
Gain: Medium      Effort: S-M
Plan: IN PLAN BUT WEAKER (4.3 says build plain pages; not started; no cheaper "static block" route mentioned)

[D5] First load is one big script and the whole app waits for 5 font files
What the user feels: On a slow phone or desktop on mobile data the screen stays blank (dark box) for seconds, then everything pops in.
Evidence: `src/AppProviders.tsx:69-82`: `useFonts` for 5 Plus Jakarta weights and `if (!fontsLoaded && !fontError) return <View ...>` renders nothing until all five are in; no `font-display: swap`, no `<link rel="preload">` for fonts (grep none). `src/navigation/registry.tsx` imports ~60 screens statically (top 30 lines all static imports) and there is no `React.lazy`/`import()` in `navigation/` or `App`. ULTIMATE_PLAN.md:4316 records Lighthouse performance 35 (phone) / 62 (laptop), one 1.3 MB script. `dist/_expo` JS is not present locally, so size not re-measured.
Change: (a) Render the app with the system font immediately and swap when fonts arrive (load 400/700 first, others later). (b) Lazy-load rarely used screens (Analytics, BigDay, Promote, Crew, Streaks, legal, Help) with `React.lazy` on web only via a `registry.web.tsx`. (c) Preload the two critical font files from `pageHtml()`.
Gain: High      Effort: M
Plan: IN PLAN BUT WEAKER (3.6 F1 asks to split the 1.3 MB script, left "fix or accept"; the font gate is not mentioned)

[D6] Escape does not close sheets, dialogs or pickers on desktop
What the user feels: On a laptop, pressing Esc on an open sheet or modal does nothing; keyboard users must Tab to the X.
Evidence: grep of `src` for `keydown|onKeyDown|'Escape'` finds only `BirthDateField(.web).tsx`, `ClockFace.tsx:135` and `kit.tsx:208` (tab arrows). `BottomSheet`/modal in `src/components/kit.tsx:97-137` has Close buttons with labels but no key handler or focus trap; `AppSheet.web.tsx` uses `BottomSheet`.
Change: Add one `useEffect` keydown listener (web) inside `BottomSheet`/modal in `kit.tsx` for Escape, and move focus to the first control on open and back on close. One shared fix covers every sheet.
Gain: High      Effort: S
Plan: NEW

[D7] Navigation items are not real links: no open-in-new-tab, no middle click, no right-click copy address
What the user feels: A desktop user right-clicks "Wallet" or a task card to open in a new tab; the browser offers nothing. Sharing a link from the sidebar is impossible.
Evidence: `components/SideNav.tsx:64,127,174` are `Pressable onPress` with `go()/reset()`; no `href` prop anywhere in `src` (the only `href=` is an expo-router `Redirect` in `app/(tabs)/_layout.tsx:23`). 31 uses of `accessibilityRole="link"` give a screen reader the word "link" but no `<a>`. Deep links and refresh DO work (`webAddress.ts` APP_ROUTES, `webHistory.ts` pushState/popstate), which makes the missing anchors more noticeable.
Change: On web only, pass `href` + `hrefAttrs` to Pressable (react-native-web renders `<a>`) in SideNav, task cards in the feed, the logo and the footer links, keeping `onPress` with `preventDefault` for normal clicks. Use the existing `pathFor(screen)` helper from `webAddress.ts`.
Gain: Medium      Effort: M
Plan: NEW

[D8] No visible keyboard focus ring; 11 places explicitly remove it
What the user feels: Tabbing around the desktop site, you cannot see where you are.
Evidence: `outlineStyle: 'none'` in 11 places (`HomeDesktop.tsx:224`, `DesktopFindWork.tsx:73,225`, `Hunt.tsx:688`, `CategoryPicker.tsx:127`, ...); no `:focus-visible` style anywhere (no CSS file, grep none); only 3 `focusable/tabIndex` uses in `src`. Search boxes with the outline removed show no focus state at all unless the parent border changes. Hover support exists in 14 files only.
Change: Inject one global `<style>` on web: `*:focus-visible{outline:2px solid <accent>;outline-offset:2px}` and `[role=button],a{cursor:pointer}`; restore a border-colour change on the 4 search inputs. Check that Pressables render as `tabindex=0` (RNW does for `onPress`).
Gain: Medium      Effort: S
Plan: NEW (ULTIMATE_PLAN.md line 6811 lists "keyboard" under test T10 but there is no build task)

[D9] Light-mode jade text and white-on-coral fall below 4.5:1
What the user feels: Small jade labels and coral badges on white are hard to read in sunlight or for low-vision users.
Evidence: Computed from `src/theme.ts`: light `accent #0E8F72` on bg `#F3F4F1` = 3.66:1, on white = 4.05:1 (fails 4.5 for small text); white on `signal #E0724A` = 3.15:1; coral text on white 3.15:1; gold `#E0A85A` on white 2.12:1. The theme already supplies safe tokens (`accentDeep` 5.46:1, `signalFill`, `goldInk`) and says "never for text", so the issue is any screen using `t.colors.accent`, `signal` or `gold` as TEXT colour. Everything else passes: ink 16.7, text 8.9, muted 5.48/5.18, white on btn 6.13, purple on white 5.52, online 4.99. Dark: ink 17.1, text 11.9, muted 7.2/6.1, accent 8.2, purple 5.7, signal 5.6, onBtn 8.1.
Change: Grep `color: t.colors.(accent|signal|gold)` in `src` and replace small-text uses with `accentDeep` / `goldInk` / a coral-ink token; add a unit test that checks the token pairs so it cannot regress. (Lighthouse a11y scored 100 on 2 Nov, but that tool checks only rendered pairs on 2 pages.)
Gain: Medium      Effort: S
Plan: IN PLAN BUT WEAKER (AGENTS.md rule "4.5:1 for white text" exists; no check on accent-as-text)

[D10] Many tappable rows have no spoken name or role
What the user feels: With TalkBack/VoiceOver or keyboard Enter, a card or icon row is read as "button" with no meaning, or skipped.
Evidence: Direct `Pressable/TouchableOpacity` tags in 10 top screens + SideNav/DesktopFindWork/HomeDesktop: 72, of which only 7 lack both label and role (good). But total `onPress=` in the 10 screens = 89 vs 32 `accessibilityLabel`. Zero labels in `CreateScreen` (3 onPress), `InboxScreen` (1), 1 in `HomeScreen` (10 onPress), 1 in `NotificationsScreen` (5), 3 in `WalletScreen` (12) and `ExploreScreen` (12). Most gaps are custom row/card components passed `onPress`. Only 39 heading roles across ~60 screens; `<h1>` per page not guaranteed.
Change: Make the shared card/row/icon-button components in `kit.tsx`/`primitives.tsx` require `accessibilityLabel` (TypeScript required prop) for icon-only variants and default role `button`; give each screen a `accessibilityRole="header"` title.
Gain: Medium      Effort: M
Plan: IN PLAN BUT WEAKER (line 6811 T10, and 4.3 "one heading per page"; no label audit)

[D11] No Escape/Tab management for the desktop page: no skip link, no focus move on screen change
What the user feels: After clicking a sidebar item with the keyboard, focus stays on the sidebar; a screen reader is not told the page changed.
Evidence: `navigation/ScreenHost.tsx:94` sets `document.title` on each screen change but nothing moves focus or announces the change; no skip-to-content link; the SideNav stays first in Tab order for every screen.
Change: After a screen change on web, focus the page `<h1>`/main container (tabIndex -1) and add an invisible "Skip to main content" link as the first focusable element.
Gain: Low-Medium      Effort: S
Plan: NEW

[D12] Production crawl exposure: private screens answer 200 with the app page
What the user feels: Nothing directly; search results may show login-gated pages as thin duplicates under the same title.
Evidence: `web-route-pages.mjs:64-81` APP_ROUTES (`/wallet`, `/messages`, `/account`, `/task/*`, `/profile/*`) are rewritten to `index.html` (home title). Production build removes noindex (`web-env-guard.mjs:6-9`) so these get indexed as the home title. Only the 404 page gets `noindex`.
Change: In the Cloudflare `_headers` for production add `X-Robots-Tag: noindex` for those app-route patterns (keep `/task/*` indexable only if D1 is built), plus matching `Disallow` lines in production robots.txt.
Gain: Medium      Effort: S
Plan: NEW

[D13] Desktop layout is solid; two leftovers: wasted space at 1920 and feed column
What the user feels: On a 27-inch monitor the feed is a centred column with large empty sides.
Evidence: `navigation/ScreenHost.tsx:134-160` + `lib/layout.ts:106-120` hold the column to `contentWidth(cls)` (feed 1,120-1,360, `ScreenHost.tsx:134` setup 720+24+320). ULTIMATE_PLAN.md:1698 (L4) records ~270px empty each side at 1920 and says it grows from 1,600. Multi-column exists (twoPane in TaskDetail, Profile, Active, Explore; DeskTable; HomeDesktop).
Change: Use the empty width for a third column on Home/Explore at 1,600+ (saved searches or "near you" rail) instead of growing the feed. Low priority until after the feature freeze (features frozen).
Gain: Low      Effort: M
Plan: IN PLAN (L4, task 1.10/1.14)

[D14] Page titles per screen are done; titles for task/profile pages carry no name
What the user feels: Browser tabs and history for ten open task pages all read "Task details · TaskDrop"; bookmarks are indistinguishable.
Evidence: `navigation/webAddress.ts:201-208 titleForScreen` and `TAB_ONLY_TITLES` (detailSheet: 'Task details', publicProfile: 'Profile'); `ScreenHost.tsx:94` sets it from the screen name only. The title never includes the task title or person's name.
Change: After the task or profile loads, set `document.title = "<Task title> · TaskDrop"` (title only, no personal data beyond what the public page already shows). Required first step for D1.
Gain: Low      Effort: S
Plan: NEW

[D15] No service worker, no installable app, no offline page
What the user feels: A returning web user always re-downloads the whole app; "Install" never appears in Chrome; offline shows the browser's dinosaur.
Evidence: no `serviceWorker` reference in `apps/mobile` source/scripts (grep none); no manifest (see D2). Static assets are cached well: `vercel.json` and `scripts/lib/cloudflare-headers.mjs:17,110-116` give hashed `/_expo/static/*` and `/assets/*.hash.*` `immutable 1 year` and HTML `no-cache`. So repeat loads are okay with the HTTP cache; only install and offline are missing.
Change: Add manifest (D2) so Chrome offers Install. A service worker is optional; skip it unless offline use is wanted (risk of stale app after release).
Gain: Low      Effort: S (manifest) / M (worker)
Plan: NEW

[D16] Cache and delivery set-up: good, with two gaps
What the user feels: Mostly nothing; a repeat visit is fast, a new release is picked up.
Evidence: Good: immutable hashed files, `no-cache` HTML, HSTS, CSP, X-Frame-Options (`vercel.json:8-18`), staging noindex via `X-Robots-Tag` per host (`vercel.json:26-48`) and robots + meta (`web-env-guard.mjs`), production Cloudflare avoids it (`cloudflare-headers.mjs`, `headersFor` production has no X-Robots-Tag), map worker shipped from `public/map`. Gaps: (a) no `Cache-Control` rule for `/map/*` worker and fonts under unhashed names (could not verify hashed names without a build); (b) no `Link: rel=preload` or `103 Early Hints` for the main JS bundle.
Change: Add an immutable/`max-age=86400` rule for `/map/*` if file names are versioned; add Early Hints via `_headers` `Link:` for the bundle and the 2 critical fonts.
Gain: Low-Medium      Effort: S
Plan: NEW

[D17] Reduced motion and font scaling
What the user feels: People who turn off animations still see page-enter fades; people who raise browser text size get fixed-pixel layouts.
Evidence: Reduced motion is handled in 32 files (`useReducedMotion`, e.g. `landing/LandingRealApp.tsx`), but `ScreenHost.tsx:114` `FadeIn duration={320} translateY={14}` wraps every non-tab screen (confirm it respects the hook). Font sizes come from `tx('700', 13, ...)` in numbers; `allowFontScaling` / `maxFontSizeMultiplier` appear 0 times in `src`, so Android relies on default scaling and web ignores browser text-size (RN-web uses px).
Change: Check `FadeIn` obeys reduced motion (one line); on web set `html{font-size:100%}` is not enough because sizes are px, so accept for web and cap `maxFontSizeMultiplier` (1.3) on dense rows on Android to stop clipping at largest system font.
Gain: Low-Medium      Effort: S
Plan: IN PLAN BUT WEAKER (rule "Motion should respect reduced-motion" in AGENTS.md; "bigger text" in line 518 check list)

[D18] Small windows, tablets and landscape: handled by width class, one gap
What the user feels: A resized window or a rotated tablet does not lose the half-written task; good.
Evidence: `ScreenHost.tsx:~170-195` phone/tablet share one tree (explicit comment, task 1.14), tablet rail from 600 px (`lib/widthClass.ts:4`), content held to 720 (`TABLET_CONTENT`). `app.json:70` `orientation: any`. Gap: the tablet rail is only on web and `!web && width>=600` for native (`widthClass.ts:17`); landscape phones (about 800x360) pick the tablet rail, leaving about 300 px of height for content with the rail taking 80 px width.
Change: Use height too: if `height < 480` keep the phone layout (bottom bar) or hide the rail labels. Add one test at 800x360 in the e2e sizes (plan line 385 lists 320-1920 but no short heights).
Gain: Low      Effort: S
Plan: IN PLAN BUT WEAKER (1.14 six widths; no landscape-phone height check)

[D19] 404 page and unknown paths: good; one detail
What the user feels: A mistyped address shows a friendly "Page not found" with a 404 status, not a blank app.
Evidence: `wrangler.*.jsonc` `not_found_handling: "404-page"`, `web-route-pages.mjs:NOT_FOUND_PAGE`, `components/NotFound.tsx:24`. On Vercel (staging) `vercel.json:3-5` rewrites everything to `/index.html` with status 200, so the soft-404 only exists on Cloudflare. Fine because staging is noindex; just do not forget when Vercel is retired (ULTIMATE_PLAN.md:767 says Vercel is "being retired").
Change: None needed; record that production must stay on Cloudflare (or add a Vercel rewrite for the 404).
Gain: Low      Effort: S
Plan: IN PLAN (task 3.6 / 5.12)

[D20] Structured data and heading on public pages missing
What the user feels: Google shows a plain link with no logo or company name.
Evidence: no `application/ld+json` anywhere in scripts or src; heading roles 39 in `src` (all screens), the public legal pages are app screens (`LegalScreens.tsx`) so one `<h1>` per page cannot be verified from code.
Change: Inject `Organization` + `WebSite` JSON-LD in `pageHtml()` for `/` only (production origin), after D2.
Gain: Low      Effort: S
Plan: IN PLAN (4.3 checklist item "schema.org Organization and WebSite")

---
Not checked (no browser by instruction): real hover/focus rendering, Tab order in practice, bundle size after export (dist/_expo/static/js not on disk), real WhatsApp unfurl, actual `<title>` after screen changes, live request count. Contrast of every individual screen pair (only token pairs computed). Tap-target sizes under 44px were not counted in code (needs per-component measurement; `hitSlop` exists on at least the header logo `AppHeader.tsx:68`).

---

### Area E: Admin app (read-only review, 30 Nov 2026)

Paths below are relative to `C:\complete taskdrop\Taskdrop administrator` (admin) unless marked.
Plan check: ULTIMATE_PLAN.md grepped for admin, v2, needs you, bulk, phone search, push/11 pm, sticky, shortcuts, aggregate. The only admin design task found is the v2 shell/Inbox plan (line ~2385, 2415). Nothing in the plan covers the items marked NEW.

#### Daily jobs in clicks (from code, not a live run)

| Job | Path | Clicks |
|---|---|---|
| Find a person by name | press `/`, type 2+ letters (200 ms debounce), Enter or click result | 1 key + typing + 1 |
| Find a person by phone or email | not possible in search or in /users (see E1) | cannot |
| Settle a dispute | Needs you or Disputes "Decide" > task page > Decide button > type word > confirm | 4 + typing |
| Send a refund | Refunds "Send refund" > type amount > confirm | 2 + typing |
| Release a payout | payout row > detail page > pay button > type amount > confirm | 3-4 + typing |
| Answer a support message | Needs you "Reply" > type > Send; then a separate Resolve | 2-3 + typing |
| Act on an alert | Alerts > the link on the row > act on that page; mark read is separate | 2 + the action |
| Hide content | task page > Hide > reason > confirm | 2-3 |
| Change a setting | Settings > Switches > toggle > confirm | about 4 (not live-checked) |

---

[E1] Search cannot find a person by phone number or email
What the user feels: A customer rings or writes in with only a number; staff cannot look them up from the box built for it and fall back to scrolling /users newest-first.
Evidence: `src/lib/v2/search-data.ts:45-46` people search is only `display_name.ilike` / `username.ilike` / `id.eq`. `src/lib/data/users.ts:~190` (`build()`), the /users search box, has the same two columns. `src/lib/data/search.ts` `searchPlan` has no phone or email branch. Contacts exist and are masked for roles in `src/lib/contact-mask.ts`, so a lookup must respect the mask.
Change: Add a server-side exact-match path: a string of 10+ digits or containing "@" is matched against the phone/email (service-side, one indexed lookup) and returns the person; log it through the existing contact-audit. Masked roles can find the person but still see masked values.
Gain: High      Effort: M
Plan: NEW

[E2] The dashboard adds up every wallet, every paid payout and every held job in JavaScript on each load
What the user feels: The first page staff open gets slower as users grow; at 10,000 users it reads 10+ pages of 1,000 wallets before showing "needs you".
Evidence: `src/lib/data/money.ts:~80-103` `getMoneyHeld` loops `wallets` 1,000 at a time and sums in JS; `src/lib/data/payouts.ts:50-66` `getPayoutTotals` reads every `paid` payout ever to count "today" and "total"; `money.ts:34-47` `getEscrowJobs` reads all open assignments with a join; `src/lib/data/totals.ts:80-92` `getEarnedSince` reads the whole ledger range row by row. All run in `src/app/(dashboard)/page.tsx:35-46` (10 reads in one `Promise.all`, but each is a serial page loop). The money page and payouts page repeat them (`payouts/page.tsx:50-57`).
Change: Replace each loop with one SQL aggregate (a `security definer` RPC or view returning sums and counts), keep the lists capped. The numbers stay identical; the page does 1 round trip per card.
Gain: High      Effort: M
Plan: NEW

[E3] At 11 pm nothing reaches the owner unless an admin tab is open
What the user feels: A withdrawal, dispute or failed payout waits until someone opens the browser next morning.
Evidence: `src/components/AlertsToggle.tsx:1-30` and `src/components/LiveProvider.tsx:251-256` alerts are a chime plus `new Notification(...)` fired from the open page only (`document.hidden`); `public/` holds only `fonts`, so there is no service worker or web push. Alerts rows exist (`src/lib/alerts.ts`) but nothing sends them out of the page.
Change: Send the "late" Needs-you kinds (dispute, withdrawal past its promise, failed payout) as an email or WhatsApp/phone push to the owner from the background job that already writes `admin_alerts` (Inngest), once per item, with a link to the item. Quiet hours option.
Gain: High      Effort: M
Plan: NEW (plan 4.5 "smart alerts" is after launch and is about app users)

[E4] Dashboard shows the same four counts twice and puts money before the long tail
What the user feels: The top of the page says "Needs you", then the card beside it repeats the same four numbers as "Things to do", so the first screen holds little new.
Evidence: `src/components/v2/dashboard/V2Dashboard.tsx:~64-69` `todo` list (withdrawals, disputes, refunds, help) and `V2Dashboard.tsx:~108-129` card; `V2NeedsList.tsx:116-140` already lists the top 6 ranked by promise time with SLA and a late pill. Both read the same sources.
Change: Drop "Things to do" and use the space for the "late" count as a big red number at the very top, plus a one-line "Nothing late. Next promise due in 3 h." when clear.
Gain: Medium      Effort: S
Plan: IN PLAN BUT WEAKER (the v2 Inbox in line ~2385 covers the idea, not the repetition)

[E5] Needs-you rows only link away; every item costs a page load, and there is no "next one" after acting
What the user feels: Clearing 20 help requests means open, type, send, resolve, go back, open the next one, twenty times.
Evidence: `src/components/v2/dashboard/V2NeedsList.tsx:88` the row button is a `Link` to `n.href`. `src/components/v2/safety/ReplyBoxV2.tsx:40-50` Send reply and resolve are separate (`resolveTicket` is another action, `support/[id]/page.tsx:20`); no "send and resolve" or "send and open next".
Change: Add "Send and resolve" and "Next waiting request" after the reply, and on the ticket page a keyboard shortcut (Ctrl+Enter sends). Same "Next" link after a dispute or refund decision.
Gain: High      Effort: S
Plan: NEW

[E6] No bulk actions anywhere
What the user feels: Five withdrawals of the same kind, ten reports to dismiss, 40 alerts: each handled one at a time.
Evidence: grep for checkbox/select-all across `src/components` finds none in lists; queue tables are `DataTable` with link rows only (`src/components/v2/ui.tsx:~305-345`); payouts open one detail page each (`src/components/views/PayoutsView.tsx:155,175`). Alerts only offer "Mark all as read" for the whole team (`AlertsV2.tsx:52-60`).
Change: Start with the three safe ones: multi-select on Reports queue (dismiss), Alerts (mark read), Help requests (assign/resolve). Keep money one-at-a-time on purpose; add a "pay next" shortcut instead.
Gain: Medium      Effort: M
Plan: NEW (word "bulk" in the plan is only about SMS abuse)

[E7] Support has no saved replies
What the user feels: The same "we have refunded you, it takes 5-7 days" text typed again and again.
Evidence: `src/components/v2/safety/ReplyBoxV2.tsx:20-50` is a bare textarea; grep for canned/template in admin finds nothing relevant.
Change: A short list of saved replies (title + text, editable in Settings) inserted by a dropdown above the box. Do not auto-send.
Gain: Medium      Effort: S
Plan: NEW

[E8] Payout is 3-4 clicks per person through a detail page, and the queue has no "pay next"
What the user feels: Releasing money to several workers means row, page, button, type amount, confirm, back, repeat.
Evidence: `src/components/views/PayoutsView.tsx:155,175` rows link to `/payouts/${id}`; the confirm lives on the detail page via `MoneyConfirm` (tier 3, type the amount, `src/components/v2/Confirm.tsx:70-130`).
Change: Put the same type-the-amount confirm on the queue row (still tier 3), and after a pay, go straight to the next oldest waiting payout.
Gain: Medium      Effort: M
Plan: NEW

[E9] Lists with no sort control, fixed newest-first, and money history capped at 1,000 rows
What the user feels: Cannot sort people by wallet, last seen or joined; payout history silently stops at 1,000.
Evidence: `src/lib/data/users.ts:195-200` always `stableOrder(..., 'created_at')`, only the "money" filter sorts by balance; `src/app/(dashboard)/payouts/page.tsx:39` `getSettledPayouts(..., 1000)` then `Pager` is done in memory (`PayoutsView.tsx:430`); alerts cap at 100 with no next page (`src/lib/alerts.ts:22,63`); disputes, support and copyright cap at 200/300 (`data/disputes.ts:68`, `data/support.ts:18`, `lib/copyright.ts:65`).
Change: Add `?sort=` to People and Tasks (3-4 columns, indexed ones only); move payout history paging to `range()`; show "Showing 200 of N" with a next page on the capped queues.
Gain: Medium      Effort: M
Plan: NEW

[E10] The money filter on People reads every wallet, then every profile, then pages in memory
What the user feels: The "money in wallet" view gets slower with every user.
Evidence: `src/lib/data/users.ts:~118-150` loops all wallets with money (`range(at, at+999)`), then `chunk(...)` profile reads with `mapLimit(..., 6)`, then `.slice(from, from+pageSize)`.
Change: One SQL view or RPC that joins wallets to profiles with `order by balance desc limit/offset`, plus the count.
Gain: Medium      Effort: S
Plan: NEW

[E11] Search uses leading-wildcard `ilike` on names, titles and subjects
What the user feels: Type-ahead stays quick on 120 fake people and may crawl on real volume.
Evidence: `src/lib/v2/search-data.ts:45,66,92` `display_name.ilike.%term%`, `title.ilike.%term%`, `subject.ilike.%term%`; same in `src/lib/data/tasks.ts:99` and `users.ts` build(). Each keystroke pause fires 4 queries (people, jobs, payouts, tickets) and two more for payouts (`:78-84`), rate-limited server side (`api/search/route.ts`). Not checked: whether `pg_trgm` indexes exist (live DB was out of scope).
Change: Confirm trigram indexes on `profiles.display_name`, `username`, `tasks.title`, `support_tickets.subject`; if missing, add them (area G can verify). Keep the 200 ms debounce.
Gain: Medium      Effort: S
Plan: NEW

[E12] 142 KB of CSS and 11 v2 files load on every page, for both designs
What the user feels: A slightly slower first paint on a phone-sized admin, mostly paid by the owner on mobile data.
Evidence: `src/app/layout.tsx:8-22` imports `globals.css` (63 KB) and `v2.css` (33 KB) plus 11 `wp*.css` files (about 46 KB); `wc -c` total 142,530 bytes. The comment at `layout.tsx:9` says v2 rules do nothing while the gate is off, but they ship anyway. Sections like settings (wp8a/wp8b) and CRM (wp6) load on the dashboard.
Change: Import each `wpN` stylesheet from the route group that uses it (or concatenate and minify once); drop `globals.css` page rules that only the old design uses once E13 is done.
Gain: Low      Effort: M
Plan: NEW

[E13] Two full dashboards live in one code base: 7,492 lines of old views next to 10,053 of v2
What the user feels: Nothing directly; every fix gets made twice, and the staging-only gate means production still shows the old design.
Evidence: `src/components/views/*.tsx` (29 files, 7,492 lines) vs `src/components/v2/**` (10,053 lines); 47 files call `getV2()` and branch (e.g. `src/app/(dashboard)/support/[id]/page.tsx:18-19`, `payouts/page.tsx:52,73-74`). `src/lib/v2-gate-server.ts:14` returns false unless `NEXT_PUBLIC_ADMIN_V2 === 'on'` at build time. The old `globals.css` is 63 KB. Plan says admin v2 is staging-only until "release admin to production".
Change: After the owner's go, flip v2 on in production, then delete `views/`, the old `Sidebar`/`ConfirmAction` and the gate in one cleanup PR. Until then add a note in the plan so nobody edits the old half.
Gain: Medium      Effort: L
Plan: IN PLAN BUT WEAKER (release to production waits on the owner; no cleanup task found)

[E14] Tables have no sticky header, no column chooser and no "export this list"
What the user feels: On a long payouts or tasks page the column names scroll away; an accountant cannot get the payouts or the money ledger as a spreadsheet.
Evidence: `src/app/v2.css:245` `.v2-tbl th` has no `position: sticky`; `src/components/v2/ui.tsx:313-345` `DataTable` is fixed columns. CSV export exists only for People/Segments (`PeopleList.tsx:116`, `Segments.tsx:171`) and Reports (`ReportsV2.tsx:117`); none on payouts, refunds, money entries or the audit log (`AuditV2.tsx`).
Change: Make `th` sticky inside `.v2-tblwrap`; add CSV links on Payouts, Money entries, Refunds and Audit using the existing `csvResponse` and the `export-audit` log.
Gain: Medium      Effort: S
Plan: NEW

[E15] Dangerous-action design is strong, with three gaps
What the user feels: Mostly safe; two places could still go wrong.
Evidence (good): three tiers, typed word or amount, reason box, STAGING/PRODUCTION label, pending lock, Undo toast that fires once (`src/components/v2/Confirm.tsx:1-130`, `undoOnce`). Gaps: (a) Undo is only on tier 1 (tags, owner, follow-ups); hiding a task (tier 2, `ModerationCardsV2.tsx:30-34`) has Unhide in the page but no toast Undo. (b) "Mark all as read" in Alerts is team-wide with no undo (`AlertsV2.tsx:52-60`). (c) The audit trail is a settings page (`/settings/audit`), not shown on the person, task or payout page being acted on.
Change: Add a "Recent staff actions on this person/task" strip (last 5 audit rows) to the person page, task page and payout detail; make Alerts "mark all read" per-view with an Undo toast.
Gain: Medium      Effort: M
Plan: NEW

[E16] Whole app is `force-dynamic`, with no loading screen per route
What the user feels: Every click waits for the server render; the page area stays blank or on the same generic loader.
Evidence: `src/app/layout.tsx:36` `export const dynamic = 'force-dynamic'` (needed for the CSP nonce, per the comment); only one `loading.tsx` at `src/app/(dashboard)/loading.tsx` ("Loading the latest numbers…"), none per route (counted 0 beyond it); the dashboard has `Suspense` only around health and devices (`page.tsx:60-71`) while the main reads block the page.
Change: Stream the dashboard: render header + Needs-you first, put the Money tiles and earnings chart in `Suspense` boundaries with skeletons (the v2 `Loading` component exists). Add route-level `loading.tsx` for People, Tasks, Payouts.
Gain: Medium      Effort: M
Plan: NEW

[E17] The layout reads the session and nav counts, then every page re-runs requireAdmin
What the user feels: Small extra delay on every page.
Evidence: `src/app/(dashboard)/layout.tsx:36-37` `requireAdmin()` then `getNavCountsFor` + `mfaState` in parallel, then `getV2()`, then another parallel batch (`:44`); each page calls `requireAdmin()` again (`src/lib/data/shared.ts:29`, comment explains it is required). Whether `checkAdmin` is wrapped in React `cache()` was not checked.
Change: Confirm `checkAdmin` is `cache()`d per request; if not, wrap it. Move `getV2()` into the first `Promise.all` in the layout.
Gain: Low      Effort: S
Plan: NEW

[E18] Only one keyboard shortcut ("/") and no hint that it exists
What the user feels: A desk user who lives in the keyboard has to reach for the mouse for everything else.
Evidence: grep for key handlers: `src/components/v2/V2TopBar.tsx:49-58` ("/" jumps to search), `Confirm.tsx:104` and `V2Frame.tsx:63` (Escape only). No "g n" style jumps, no shortcut list.
Change: Add `g n` (Needs you), `g m` (Money), `g p` (People), `j/k` on queue rows, `?` to show the list; show "Press / to search" as the input placeholder.
Gain: Low      Effort: S
Plan: IN PLAN BUT WEAKER (line 1989 mentions keyboard shortcuts for the user app only, after launch)

[E19] Phone use of the admin: good bar and card tables, but money confirm and long forms were not checked
What the user feels: Checking "needs you" from a phone works; paying out from a phone is unproven.
Evidence: `src/components/v2/V2BottomBar.tsx` (Home, Needs you, Money, People, Menu under 760 px); `src/components/v2/ui.tsx:~300` tables become cards on a phone. Not verified in a browser (not run). The 6-second toast timer for Undo (`Confirm.tsx`/`V2Frame`) is short for a thumb.
Change: Run the `e2e/v2` harness at 390 px for Needs you, dispute decide, refund; lengthen the Undo toast to 10 s on touch.
Gain: Medium      Effort: S
Plan: NEW

[E20] Role-based hiding is good, with one trap: locked buttons explain only on hover
What the user feels: Support or Viewer staff see a greyed button and no reason on a phone or tablet.
Evidence: `src/components/v2/roles.ts:28-31` `lockReason` text; `Confirm.tsx:120-129` shows it via `title` attribute only (hover). `src/components/v2/V2Sidebar.tsx:62` menu is per role (`v2NavFor(role)`), and Sales gets a different dashboard (`page.tsx:30-35`), which is good.
Change: Show the reason as small text under the locked button, or on tap, not only as a tooltip.
Gain: Low      Effort: S
Plan: NEW

[E21] "Hide test data" is a per-browser cookie that every list re-filters in memory
What the user feels: Staging staff must remember to turn it on; lists show fake people otherwise; some lists filter after reading.
Evidence: `src/lib/v2-gate-server.ts:30-34` cookie; `V2Dashboard.tsx:~51-56` filters escrow, queue and movements in JS after reading all of them; `src/lib/data/users.ts` pushes it to SQL for People/Tasks only.
Change: Not needed on production (no fake data); on staging, default it on for the owner. Push the filter into the SQL for the remaining dashboard reads, or drop it with the v2 cleanup.
Gain: Low      Effort: S
Plan: IN PLAN (v2 shell, line 2415, lists "hide test data")

[E22] Alerts page is capped at 100 with no way to page, and "unread" counts are team-wide
What the user feels: With a burst of alerts the older unread ones are hidden until the newer ones are marked read.
Evidence: `src/lib/alerts.ts:22,63` `.limit(100)`; `AlertsV2.tsx:35-38` copy says "Mark these as read to see the older ones". One person marking all read clears it for everyone (`:59`).
Change: Add a "Load older" link and a per-person read mark, or at minimum group by kind with counts so 100 rows are not needed.
Gain: Low      Effort: M
Plan: NEW

---

#### Cut for being weak or already good
- Search debounce: 200 ms, abort on new keystroke, Esc/arrow keys, 429 handling (`SearchTypeahead.tsx:10-60`). Good.
- Needs-you ranking by promise time with late/soon pills (`needs-you.ts:58-80`). Good.
- Paging: People/Tasks use `range()` with stable tie-break, last-page redirect (`users/page.tsx:35-41`, `data/paging.ts`). Good.
- No `<img>` weight problem: only two raw images (QR, private signed photos with `loading="lazy"`).
- Client libs: dependencies are tiny (no chart or table library; own `LineChart`). Bundle weight is not a concern.

#### Not checked
- No live browser run of staging admin (read-only, code review only): load time, request count, console errors, phone layout unverified.
- Live DB indexes and query times (E11, E10) are for area G.
- Whether `checkAdmin` is `cache()`d (E17); the settings click count (about 4) is from reading one file.
- Server actions' role checks were out of scope (UX only).

---

### Area F: server code (read-only review, 30 Nov 2026)

Paths are under `Taskdrop user/supabase/functions` unless stated. "Wave" = one serial database or outside round trip (queries inside a `Promise.all` count as one wave). Counted from the code, not measured live.

#### Table 1: hot path -> database round trips

Fixed cost in front of every `api` call (api/index.ts:239-345): the sign-in check is local (getClaims, cached keys). The rate counter (1 RPC) overlaps a read, but a write waits for it. Standing + session cutoff + admin switches are cached 5 s / 5 s / 30 s per instance; on a cache miss they add 1 wave before the op starts (index.ts:313-321). Writes in USERNAME_OPS add 1 more wave (profile read, ops.ts:136).

| Hot path (op) | Serial waves | Queries | Notes |
|---|---|---|---|
| Home / Explore list (`listOpenTasks`) | 1 | 1 | limit default 30, full TASK_PUBLIC columns |
| Explore with words (`searchTasksWithPosters`) | 3 + embed (up to 800 ms) | 3 | embed, then `search_posts`, then `tasks in(ids)`, then `profiles in(ids)` (reads.ts:416-429, 497; search.ts:461) |
| Explore without words, near | 2 | 2 | box query, then posters |
| `recommendedTasks` | 1 | 2 (60 rows each, incl. description) | sorted in JS (reads.ts:605-625) |
| Task detail (`getTaskDetail`) | 2 | 4 | 3 parallel, then profiles (reads.ts:512-540) |
| `getTask` | 1 | 2 | |
| Send offer (`placeBid`) | 3 | 3 | rate, username check, insert `.select()` (all columns) |
| Post task (`createTask`) | 3 (+3 if auto-hire, +1 per crew row for address) | 3-7 | `my_money_mode`, settings, wallet read are serial (writes.ts:489-502) |
| Chat send (`sendMessage`) | 4 (5 if text looks like a contact) | 4-5 | rate, username, `task_chat_states`, insert |
| Chat list (`listMessages`) | 1 | 1 | up to 500 rows |
| Inbox (`listThreads`) | 3 | 5 | threads + posted + hired parallel, then `tasks in(ids)` again, then chat states (reads.ts:1209-1241) |
| Notifications (`listNotifications`) | 1 | 1 | limit 50 |
| Bell badge (`countUnreadNotifications`) | 1 | 1 | head count, good |
| Per-side badge (`countUnreadFor`) | 1 + ceil(tasks/100), up to 21 | up to 21 | loop awaits one chunk at a time (reads.ts:1347) |
| `countNeedsAttention` poster | 2 | 2 | reads up to 500 task rows to count |
| app-config | 0 warm, 1 cold | 0-1 | 60 s instance cache + `Cache-Control: public, max-age=60`, no ETag |
| Money checkout (`money` fn) | about 7 + Razorpay | 7+ | auth HTTP call, standing, rate, `plan_b_config`, `get_app_controls`, terms, then `get_app_controls` again inside `guardKey`, Razorpay (up to 15 s), `plan_b_set_order` |
| Send SMS code (`phone-auth`) | about 8 + MSG91 | 8+ | IP budget x2, user lookup over HTTP, admin check, `auth_codes`, `take_sms_send`, upsert, MSG91 |
| Place search (`places-search`, signed in) | 5 + provider | 5+ | getUser, standing, quota, daily cap, then up to 3 provider tries of 6 s |

#### Table 2: Inngest executions per day (free limit 50,000 a month, about 1,660 a day)

Counting rule from docs/INNGEST.md:70: one for the run plus one per `step.run` (a sleep or a sendEvent step is also billed).

| Function | Trigger | Executions per day (idle) | Note |
|---|---|---|---|
| outbox-sweeper | every 10 min | 144 runs x 2 = 288 (up to 576 when the outbox has rows: +sendEvent +mark sent) | docs say 144; it is 2 per run |
| media-purge | hourly :41 | 24 x 3 = 72 | 2 if ImageKit unset |
| money-moves (cron) | hourly :12 | 24 x 4 = 96 | +2 per `money.move` event |
| safety-alarm | hourly :23 | 24 on staging, 48 on production | |
| nightly-reconcile | 02:30 IST | 3 | |
| money-match | 02:30 IST | 4 | |
| stray-imagekit-files | Sunday 03:30 | about 0.4 | |
| **Timers total** | | **about 510 a day, 15,500 a month** | matches the plan's "about 15,000" |
| push-notification | each `notification.created` | **about 4 per notification** (run, send step, sleep, receipts step) | not in the plan's budget |
| user-created / updated / deleted | each profile event | 2 per event, about 4-6 events per new user | pure database work |
| team-alert, job-failure-report | rare | about 3 per alert | |

Left for events after timers: about 34,500 a month = 1,150 a day. At 4 per push that is about 290 notifications a day. A chat message is a notification, so roughly 40 to 70 active people a day use it all up and push stops (events then wait in the outbox). Staging already ran out once, on 16 Nov.

---

#### Findings

[F1] Push notifications cost 4 Inngest runs each and will burn the free limit at tens of users
What the user feels: chat messages and offers stop buzzing the phone for the rest of the month once the limit is hit.
Evidence: inngest/index.ts:260-306 (run + "send" step + `step.sleep` 15 min + "read receipts" step); the budget in docs/INNGEST.md:70-81 counts only timers; migration 155 still has the direct push road when `push_via_inngest` is false. About 1,150 spare executions a day = about 290 pushes a day.
Change: send the push without Inngest steps for the common case (one step, no sleep), and read Expo receipts in one batched hourly job (one run for all tickets) instead of one sleep per notification. Or use the direct road for chat and keep Inngest only for retries.
Gain: High      Effort: M
Plan: IN PLAN BUT WEAKER (plan 3.5c row 7 "stays on Inngest"; the plan says "about 15,000 of 50,000" and has no push estimate)

[F2] The people-sync ledger spends Inngest runs on database-only work
What the user feels: nothing directly; it eats the push budget in F1.
Evidence: inngest/index.ts:427-447 (`userFunction`, one `step.run` calling `user_sync_apply`, no outside call); plan table lines 4144-4146 say "stays on Inngest: per-person concurrency". AGENTS.md rule 8: database-only work belongs on pg_cron.
Change: write the ledger inside the trigger (`evt_profile_updated`, migration 103) or from a one-minute pg_cron batch over the outbox; per-person order is kept by the table's own upsert. Saves 2 runs per profile event.
Gain: Medium      Effort: M
Plan: IN PLAN BUT WEAKER (decided "stays", but it breaks the rule-8 test)

[F3] Money function does about 7 serial trips before it calls Razorpay, and reads the admin switches twice
What the user feels: "Pay" waits a second or more before the payment page opens.
Evidence: money/index.ts:81-109 (`auth.getUser` over HTTP, `standingOf`, `withinRate`, `plan_b_config`, `readEnvironment`), then providerFor -> `guardKey` (_shared/keyGuard.ts:35) calls `readEnvironment` again (a second `get_app_controls`), then `plan_b_checkout_terms`, Razorpay, `plan_b_set_order`. Same shape in razorpay/index.ts:126-140 and razorpayx-payouts/index.ts:53-67.
Change: read the token locally with `getClaims` like `api` does; run standing, rate, `plan_b_config` and environment in one `Promise.all`; pass the environment already read into `guardKey` (saves one trip); cache `plan_b_config` for 30 s.
Gain: High      Effort: S
Plan: NEW (task 2.13 H46 added standing to these functions but never looked at the cost; API_CALLS.md covers `api` only)

[F4] A failed SMS still locks the person out for 60 seconds and burns one of 5 sends
What the user feels: "We could not send the code. Try again in a minute." then a second error "Wait 55s" on the first retry.
Evidence: phone-auth/index.ts:370-384 writes `last_sent_at` and `sends_in_window + 1` before `sendSms`; on failure (:406-413) only `release_sms_send` is called, the `auth_codes` row is not rolled back; cooldown :58-59, check :330-336.
Change: on a provider failure, restore `last_sent_at` and `sends_in_window` (or write the row after the SMS call succeeds and keep the code in memory). Add one retry to MSG91 inside the 8 s budget.
Gain: Medium      Effort: S
Plan: NEW

[F5] Send-code path is about 8 serial steps and looks the user up through a slow admin list call
What the user feels: tapping "Send code" waits noticeably before the SMS even leaves.
Evidence: phone-auth/index.ts:157-169 `findAccount` calls `/auth/v1/admin/users?filter=<email>&per_page=50` (a text filter scan, not an indexed lookup; it grows with the user count) and is called up to 3 times per sign-in (:311, :317, :355, and again in verify :475, :484, :516); then `isAdminAccount`, `auth_codes` select, `take_sms_send` and the upsert run one after another.
Change: replace `findAccount` with one `security definer` RPC that reads `auth.users` by email (indexed) and returns exists + confirmed + id + is-admin; run it in parallel with the `auth_codes` read; do it once per request.
Gain: High      Effort: M
Plan: NEW

[F6] Chat send and every write wait for two extra reads before the insert
What the user feels: a message sits on "sending" a beat longer than it should.
Evidence: api/index.ts:313-318 (writes wait for the rate counter), ops.ts:135-139 + index.ts:355-361 (username read, every time), writes.ts:615 `assertChatOpen` (RPC), then insert at :629. The insert policy already refuses a closed chat (comment at writes.ts:612). 4 waves for one message.
Change: cache "username is set" per person in the instance (it never becomes unset); run the rate counter, chat-state check and insert together, or drop the preflight and translate the policy refusal (CHAT_CLOSED) after the insert fails.
Gain: High      Effort: S
Plan: NEW (API_CALLS.md counts requests per screen, not waves inside one write)

[F7] Inbox and badge reads loop one chunk at a time and read the same tasks twice
What the user feels: the Messages tab and the unread dots are slower for helpers with many tasks.
Evidence: reads.ts:1342-1351 `sidesFor` awaits each 100-id chunk in a loop (up to 20 serial trips for the 2,000-row cap at :1292); `countUnreadFor` is called per side (poster + worker); `listThreads` (reads.ts:1209-1241) reads `tasks` for posted ids, then reads the same ids again, then chat states: 3 waves.
Change: run chunks in `Promise.all`; better, one SQL function returning unread counts per side (notifications joined to tasks). In `listThreads`, take title/status from the posted-tasks query and start `task_chat_states` as soon as the id set is known.
Gain: Medium      Effort: S (parallel chunks) / M (SQL function)
Plan: NEW

[F8] Task detail takes 2 waves and 4 queries where one embedded query would do
What the user feels: the job screen shows its grey skeleton for one extra round trip.
Evidence: reads.ts:512-540 three parallel reads, then `profilesById` as a separate trip (:536); `getPosterStats` reads every task id of the poster just to count (reads.ts:547-553, no limit, no `count`); `countNeedsAttention` reads up to 500 rows to count (reads.ts:1182).
Change: embed the poster and hired worker profile in the task/assignment select (PostgREST embed), and use `head: true, count: "exact"` for counts. `getPosterStats` should be one count.
Gain: Medium      Effort: S
Plan: IN PLAN BUT WEAKER (B11 shaved one trip in `getTaskDetail`; the rest is open)

[F9] Smart search runs three serial trips plus a model run before the first result
What the user feels: typing in Explore search lags; results arrive in steps.
Evidence: search.ts:459-461 (`refreshCatalogSynonyms`, then `embed` up to 800 ms, then `search_posts`), then reads.ts:416 re-reads the ranked ids through RLS, then `profilesById` (:497). The same words are re-embedded every time (no cache).
Change: keep a small in-instance cache of query -> vector (200 entries, 10 min); have `search_posts` return the task rows and posters so the two follow-up reads go away.
Gain: High      Effort: M
Plan: IN PLAN BUT WEAKER (smart search 1.19 T built; the latency of the chain is not in the plan)

[F10] Place search has no result cache, a serial 3-provider chain, and two quota trips
What the user feels: the area picker waits up to 18 s in the worst case and pays Google for the same word again.
Evidence: places-search/index.ts:225-300 each provider has `AbortSignal.timeout(6000)` and falls to the next, so Nominatim (403 since 27 Nov) then Photon then Google can take 6+6+6 s; `take_places_quota` (:100) and `take_places_daily` (:122) are two serial RPCs after `getUser` and `standingOf`; no cache of query text (grep: no cache or memo in places-search). Nominatim and Photon now refuse the server, so every real search pays a failed call first until the 15-minute skip flag is set (per instance).
Change: cache normalised query -> places for a day (areas are the same for everyone) in a small table or an instance map; try Google first when the key exists and the quota allows; cut each fallback to 2.5 s so the total stays under 8 s; merge the two quota RPCs into one; use `getClaims`.
Gain: High      Effort: M
Plan: IN PLAN BUT WEAKER (PR 619/621 added the Google backup and a 15-minute skip, plan line 7133; no caching, and the timeout budget is per hop, not total)

[F11] The legacy `razorpay` function creates payment links with no timeout and a non-repeat-safe reference
What the user feels: tapping pay twice can make two links; a slow Razorpay leaves a spinner until the platform's limit.
Evidence: razorpay/index.ts:283-312 `fetch(.../payment_links)` has no `signal: outsideCall()` (others at :374, :507, :640 do); `reference_id` uses `Date.now()` (:288) so a retry is a new link; a network failure is not caught (only `!res.ok`).
Change: add the 8 s signal and a try/catch with the existing "Nothing was charged" sentence; make the reference stable per (user, purpose, task) for a minute so a repeat tap re-uses the link. Plan B (`money`) already has a 15 s timeout and re-uses the order.
Gain: Medium      Effort: S
Plan: NEW (legacy path stays until the money-flow switch)

[F12] Money checkout waits up to 15 s on Razorpay while the app gives up at 8 s
What the user feels: the pay page "fails" in the app, but the payment order may still be created.
Evidence: _shared/money/util.ts:67 `AbortSignal.timeout(15_000)` for every provider call; money/index.ts:164-172 on timeout (UnknownOutcome) answers a 502 after the wait. The app-facing limit elsewhere is 8 s (_shared/timeouts.ts:10, plan 2.13 part J).
Change: use about 7 s for the person-facing `checkout` and `payout-setup`; keep 15 s for background moves. The order is already re-used per hold, so a second tap is safe.
Gain: Medium      Effort: S
Plan: NEW

[F13] Webhooks do database and Razorpay work before answering
What the user feels: nothing usually; under a slow Razorpay the same event is delivered again and again.
Evidence: money-webhook/index.ts:41 `readEnvironment` (a database trip) runs before the signature check, so a forged call costs a trip; on a "refund" result `runMoves` (an outside call, 15 s limit) runs before the 200 (:67-69); `plan_b_first_webhook` is awaited after all of it (:93). razorpay-webhook/index.ts:20-200 does up to 4 sequential writes before replying. Replay safety itself is fine (`plan_b_mark_paid` returns "already").
Change: verify the signature first, answer 200 as soon as the row is recorded, and run `runMoves` after the answer with `EdgeRuntime.waitUntil` (the hourly `money-moves` job is the safety net).
Gain: Medium      Effort: S
Plan: NEW

[F14] Cold start: every cold `api` instance waits for a Vault read before it can build its database client
What the user feels: the first tap after a quiet period is slower than the rest.
Evidence: api/index.ts:228 `await gatewayHeaders()` -> `secret("API_GATEWAY_SECRET")` -> `vault.load()` -> `app_secrets` RPC (_shared/secrets.ts:41-58) when the secret is not an env var; it sits before the body is read and before getClaims. app-config already avoids it with the service key (app-config/index.ts:72). No zod or SDK is loaded in the functions (good); `npm:inngest` is the only heavy import and is its own function.
Change: set `API_GATEWAY_SECRET` as a function secret (env wins, no Vault trip), or start `gatewayHeaders()` at module load so it overlaps the body read and token check.
Gain: Medium      Effort: S
Plan: NEW

[F15] Error codes for refusals are raw database codes, and the money functions use a different error shape
What the user feels: the same kind of problem shows different wording in different places; the app cannot react to a specific refusal.
Evidence: api/core.ts:118-123 `toOpError` uses the SQLSTATE as `code` ("P0001" for every purposeful refusal, "23505" for duplicates), so the app must match on message text; core.ts:112 answers "That already exists." for any duplicate. `money`, `razorpay`, `phone-auth` answer `{ error: "text", code? }` (money/index.ts:84, 134) while `api` answers `{ ok:false, error:{message,code,details} }` (api/index.ts:136).
Change: have SQL functions put a stable word in `HINT` or a prefix (`WALLET_SHORT` already exists as a model) and map it to `code`; share one `refuse(message, code, status)` helper so the app reads one shape.
Gain: Medium      Effort: M
Plan: NEW

[F16] Write inserts return every column of the new row
What the user feels: nothing visible; a bigger answer on a slow connection.
Evidence: writes.ts `createTask` `.insert(...).select()` (all columns incl. milestones, skills, description), `placeBid` `.select()`, `sendMessage` `.select().single()`, `submitProof`. columns.ts:6 exists to avoid `select *`, but inserts bypass it.
Change: use the named column lists (TASK_PARTY_SELECT, BID_SELECT, MESSAGE_SELECT) in `.select(...)` after inserts.
Gain: Low      Effort: S
Plan: IN PLAN BUT WEAKER (columns.ts covers reads only)

[F17] Lists with no page: saved tasks, saved ids, "my" lists up to 500 rows
What the user feels: Saved and My Tasks get slower the more they are used.
Evidence: reads.ts:645-653 and :661-668 `listSavedTaskIds`/`listSavedTasks` have no `.limit()` or paging; `MY_LIST_MAX = 500` full rows for My Tasks/assignments (reads.ts:354-372, 957-962) with description and money columns; `listMessages` returns up to 500 messages (reads.ts:1252-1257).
Change: add `limit` + `before` cursor to saved and my-lists (first page 30); slim list columns (no description) with the full row only in `getTaskDetail`.
Gain: Medium      Effort: M
Plan: IN PLAN BUT WEAKER (S1-21 added the 500 cap on purpose; no cursor)

[F18] The rate limiter writes a database row for every request
What the user feels: nothing now; it adds write load per tap at scale.
Evidence: api/ops.ts:121-123 + migration 143 `api_rate_spend`: one insert/upsert into `private.api_rate` (a logged table) per request, hourly delete only (migration 084:60). 12 reads on a busy screen = 12 writes into the log; a write call also waits for it (index.ts:331-345).
Change: make `private.api_rate` UNLOGGED (losing counters in a crash is harmless) and, for reads only, count in the instance and flush every 10 s or every 20 hits.
Gain: Low      Effort: S (unlogged) / M (flush)
Plan: NEW

[F19] app-config has a 60 s cache but no ETag and no shared-cache header
What the user feels: nothing; every app start pays a full request to a function.
Evidence: app-config/index.ts:90-94 `Cache-Control: public, max-age=60` only; no ETag / `If-None-Match`, no `s-maxage`; the instance cache is per instance and per platform+version key (controls.ts:326-345), so each new instance does its own `get_app_controls`.
Change: add an ETag from a hash of the JSON and answer 304; `s-maxage=60, stale-while-revalidate=300` so a CDN in front can absorb start-up bursts.
Gain: Low      Effort: S
Plan: NEW

#### What I could not check
- Live numbers (request times, real execution counts on the Inngest Billing page, Sentry slow-op lines): read-only code review, no live calls. Executions per day are computed, not read from Inngest usage.
- Plan B `razorpayRoute.ts` retry/idempotency details beyond headers; `razorpayx-*` payout functions only skimmed (they carry `AbortSignal.timeout(CALL_TIMEOUT_MS)`).
- SQL function bodies behind the RPCs (`my_thread_latest`, `search_posts`, `task_chat_states`): their own cost is area G.
- How many notifications per user per day the real app produces; F1 assumes each chat message creates one notification.
- Line numbers are from the files as read today; a few (F13 razorpay-webhook, F16) are approximate ranges.

---

### Area G: database (live staging)

Checked on the live staging database (`wjxvingpfbfvkfqhrguj`) through the Supabase tools on 30 Nov 2026. Read-only: advisors, statistics and two `EXPLAIN ANALYZE` runs inside rolled-back transactions.

**Numbers measured**

| What | Value |
|---|---|
| Database size | 52 MB (Postgres 17.6) |
| Public tables / indexes / RLS policies | 80 / 261 / 122 |
| Functions (public + private) / triggers | 502 / 131 |
| Connections in use / allowed | 17 / 60 |
| Timed jobs (pg_cron) | 18, about 9,400 runs a week, 10 failed runs in 7 days |
| Realtime tables | 2 (`messages`, `notifications`) |
| Query statistics counted since | 7 Sep 2026 |
| Performance advisor | 4 foreign keys without an index, 19 indexes never used |
| Security advisor | 181 definer functions callable by signed-in users, 1 by guests, leaked-password check off, 21 tables with RLS and no policy (all server-only tables) |

**Where the database spends its time (top callers since 7 Sep)**

| Call | Calls | Mean | Note |
|---|---|---|---|
| reads on `tasks` (all shapes) | 195,985 | 41 ms | biggest total by far (8,113 s) |
| `tasks` count by status (admin side-menu badge) | 8,818 | 555 ms | now 31 ms after migration 265 |
| `tasks` + assignments list (admin money) | 2,617 | 510 ms | same cause |
| `api_rate_spend` + `api_rate_hit` (rate limiter) | 244,704 | 4 ms | one or two extra database trips on every app call |
| `get_app_controls` | 80,797 | 10 ms | read on nearly every app open and admin call |
| `app_secrets` | 69,009 | 3.7 ms | same |
| `my_stats` | 11,222 | 53 ms | worst case 7.8 s |
| `guest_open_posts` | 9,194 | 55 ms | the first thing a guest sees |
| `promoted_live` | 3,009 | 83 ms | called from Home |
| `admin_reconcile` | 3,793 | 164 ms | see G2 |
| `admin_alerts` | 2,394 | 219 ms | polled by the admin |
| `admin_catalog_list` | 3,350 | 168 ms | |
| `admin_audit_log` | 360 | 400 ms | |
| realtime change polling | 231,671 | 6 ms | cost of live chat + notifications |
| `realtime.authorize` | 16,094 | 45 ms | paid each time a live channel is joined |

[G1] Every row of `tasks` runs four small functions before a user may see it
What the user feels: nothing today; with a busy city, Find work, the map and counts get slower in step with the number of open tasks.
Evidence: three separate SELECT policies on `public.tasks` (`tasks_select_visible`, `tasks_hide_blocked`, `tasks_hide_moderated`) call `private.blocked_between`, `private.task_is_hidden`, `private.has_assignment`, `private.user_bid_on_task` per row. Measured as a normal user: 335 open tasks took 24.5 ms (about 0.07 ms a row, 1,126 buffer hits). At 20,000 open tasks an unbounded read would take about 1.5 s.
Change: rewrite the three policies as one, using set-based checks (`poster_id <> all(my blocked ids)` computed once, `not exists` on the hidden table) so nothing runs per row; then re-measure with the same query.
Gain: High (at launch scale)      Effort: M
Plan: IN PLAN BUT WEAKER (migration 265 fixed the admin check only; the per-row helpers are still there)

[G2] The admin money check re-reads the whole money ledger about 190 times per call
What the user feels: the admin money page gets slower every week as the ledger grows; it is polled, so it also loads the database for everyone else.
Evidence: `public.money_ledger` has 3,173 rows but 716,934 full scans and 374 million rows read. The only heavy reader is `private.reconcile_rows` (behind `admin_reconcile`: 3,793 calls, 164 ms mean, 5.6 s worst). 716,934 / 3,793 is about 190 scans per call.
Change: inside `reconcile_rows`, add up the ledger once (`group by hold_id, kind`) and join to it, instead of one sub-query per hold; stop the page polling it when the tab is hidden.
Gain: Medium now, High after launch      Effort: S
Plan: NEW

[G3] The rate limiter costs one or two extra database trips on every app call
What the user feels: every tap that talks to the server is a little slower than it has to be.
Evidence: `api_rate_spend` 152,796 calls and `api_rate_hit` 91,908 calls, against about 196,000 task reads in the same period. Each is fast in the database (4 ms) but is a separate network trip from the Edge Function.
Change: fold the limiter into the same database call as the work for the hottest read paths (one RPC that spends the bucket and returns the data), or keep a short in-memory allowance per function instance for reads.
Gain: Medium      Effort: M
Plan: IN PLAN BUT WEAKER (latency work on 24 Oct overlapped the limiter with reads; writes still wait for it)

[G4] App settings are fetched about 150,000 times and almost never change
What the user feels: app start waits on a settings call (the live check saw `app-config` take 0.3 to 2.8 s).
Evidence: `get_app_controls` 80,797 calls at 10 ms, `app_secrets` 69,009 calls. The live Home made two `app-config` calls per load.
Change: serve `app-config` with a 60-second public cache header and an ETag, show the last saved copy at start and refresh in the background, and make the app ask once per start instead of twice.
Gain: Medium      Effort: S
Plan: NEW

[G5] The first calls a user or guest waits for are slow for a database this small
What the user feels: Home takes a moment to fill in.
Evidence: `guest_open_posts` 55 ms mean (9,194 calls), `my_stats` 53 ms mean with a 7.8 s worst case, `promoted_live` 83 ms, `ad_auction` 35 ms, on tables of 1,500 tasks and 330 people.
Change: profile these four with `EXPLAIN ANALYZE`, starting with `my_stats` and `guest_open_posts`; `guest_open_posts` can read from the snapshot table the `public-snapshots` job already refreshes every 10 minutes.
Gain: Medium      Effort: M
Plan: NEW

[G6] The admin is the heaviest database user per call, and it polls
What the user feels: staff pages feel slow; an open admin tab keeps the database busy all night.
Evidence: `admin_alerts` 219 ms, `admin_catalog_list` 168 ms, `admin_reconcile` 164 ms, `admin_live_counters` 83 ms (4,160 calls), `admin_live_events` 76 ms (4,226 calls), `admin_payout_queue` 45 ms (6,462 calls), `admin_audit_log` 400 ms.
Change: stop every poll while the tab is hidden, lengthen the counters poll, and add the missing indexes for the alert and audit queries after reading their plans.
Gain: Medium      Effort: S to M
Plan: NEW

[G7] Live chat and notifications use the heavier kind of realtime
What the user feels: fine today; at a few thousand people online, live updates start to lag.
Evidence: change-polling query ran 231,671 times (1,436 s); `realtime.authorize` costs 45 ms each of 16,094 joins. Both published tables use row-change listening.
Change: before launch, move chat and notifications to Broadcast sent from a database trigger (Supabase's own advice for scale); it also removes the per-row permission check on every delivered change.
Gain: Medium (scale)      Effort: M
Plan: NEW

[G8] The search indexes have never been used
What the user feels: search works, but it is not using the fast path built for it.
Evidence: advisor lists `tasks_search_fts_idx` and `task_embeddings_hnsw_idx` as never used, with 17 other unused indexes.
Change: run the search RPC's query through `EXPLAIN` and fix the query shape so it can use them (or accept that the table is too small today and re-check after seeding 20,000 tasks). Drop the unused indexes that cover nothing planned; add the 4 missing foreign-key indexes.
Gain: Medium      Effort: S
Plan: IN PLAN BUT WEAKER (DB tidy 262 added FK indexes; these 4 are new since)

[G9] A wallet-era job still runs every 5 minutes
What the user feels: nothing; it is cost and noise.
Evidence: `settle-cleared-often` runs 1,909 times a week (plus 6,464 calls through the API). Under Plan B there is no stored balance to clear.
Change: confirm with the money design, then switch it off with `money_flow = 'direct'` or slow it to hourly.
Gain: Low      Effort: S
Plan: NEW

[G10] Ten timed-job runs failed this week, in clusters
What the user feels: nothing seen, but a late money sweep or reminder is possible.
Evidence: `job-watchdog`, `settle-cleared-often` and `outbox-watchdog` each failed 3 times and `auto-complete-due` once in 7 days, with worst-case run times near 11 s at the same moments.
Change: read `private.job_runs` for those times; it looks like one stall hitting every job at once (likely a lock or a paused connection), so find that one cause.
Gain: Medium      Effort: S
Plan: NEW

[G11] Free-plan limits on the production database
What the user feels: a paused or full database at launch is a dead app.
Evidence: staging already holds 17 of 60 connections with a handful of testers; production was created on the free plan (15 Nov).
Change: move production to the Pro plan before real users (no pausing, daily backups, more connections) and make sure every server path goes through the pooler.
Gain: High      Effort: S (owner click, about $25 a month)
Plan: IN PLAN (Step 5)

---

### Area H: tools, delivery and running costs (read-only review, 30 Nov 2026)

#### Measured numbers

| Thing | Number | How measured |
|---|---|---|
| User repo, CI on a PR (all jobs in parallel) | median 2.0 min, max 3.3 | `gh run list` last 60 runs, 10 PR runs |
| Admin repo CI on a PR | median 1.0 min, max 1.4 | last 40 runs |
| Secret scan / Code scan / Android bundle scan | 0.2 / 0.9 / 1.3 min | same |
| CI failure rate (user) | 2 of 24 (8%), both on the newest AI-helper PR | same |
| Merge to staging live (deploy-staging.yml) | 2.9 min backend + web (1 run seen) | `gh run list` |
| E2E (Playwright, 331 tests incl. setup) last 100 runs | 2 success, 25 failure, 73 cancelled | `gh run list --workflow e2e.yml` |
| E2E last green | 21 Nov 2026 (9 days ago); 9 red in a row since 29 Nov | same |
| E2E cancelled runs that hit the 20 min cap | about 33 of 73 ran 20 to 39 min | start/update times |
| Two-person test | 9 red in a row on push (10 runs, 0 success) | `gh run list` |
| Unit tests (user app + packages) | 172 test files (`*.test.ts/tsx/mjs`) | `git ls-files` |
| Edge Function Deno tests | 38 test files under supabase/functions | `git ls-files` |
| SQL tests | 104 files in supabase/tests; 218 migration files | `git ls-files` |
| E2E specs (user) | 19 spec files, 27 baseline screenshots; admin: smoke + `e2e/v2` | `git ls-files` |
| Admin unit tests | 59 files | `git ls-files` |
| Skipped e2e | 3 conditional skips + `BREAKIT` suite off by default + `test.fixme` per KNOWN list in desktopRules | `git grep` |
| `wt-*` folders in `C:\complete taskdrop` | 151 folders (+100 loose files named wt-*), only 51 are registered git worktrees, so about 100 are orphans | `ls`, `git worktree list` |
| Worktree disk | not totalled (du over 151 folders timed out); a sample `wt-119-cards` has node_modules of 3.1 MB (mostly links). The 501 MB `apk/` folder is separate | `du` sample |
| Git pack size | 106.7 MiB; biggest tracked files: `e2e/fixtures/desktop-web-api.json` 1.9 MB, ULTIMATE_PLAN.html 1.3 MB, an older plan snapshot html 1.3 MB, a PDF 1.2 MB, fake_world.sql 1.1 MB | `git count-objects`, `ls -l` |
| Branches | user: 195 remote, 160 local (192 remote other than main/redesigned-2.0); admin: 34 remote. Open PRs: user 5 (oldest #502), admin 1 | `git branch`, `gh pr list` |
| `apk/` folder | 501 MB, not tracked (ignored or outside git) | `du` |
| `audit-exceptions.json` | 4 entries, review date 13 Dec 2026 | file |
| Lockfiles | one `package-lock.json` per repo, no duplicates | `git ls-files` |
| Monthly cost today | $0 (all free plans), planned $34 from money day | ULTIMATE_PLAN "What it costs" |

---

[H1] The browser tests have been red or timed out for 9 days and nothing blocks a merge
What the user feels: a bug in sign-in or the intro would reach testers, because the one test that walks the real app is ignored.
Evidence: 100 e2e runs: 2 success, 25 failure, 73 cancelled; last green 21 Nov. Latest failure (run 46367255363): `e2e/auth.setup.ts` sign-in for Asha, Ravi and Meera fails with "strict mode violation: getByRole('button', { name: 'Close' }) resolved to 2 elements" at auth.setup.ts line 232 (the new "How TaskDrop works" page now has two Close buttons), so 327 tests did not run. e2e.yml runs only on push to redesigned-2.0 (paths filter), not on a PR, so a red run happens after the merge.
Change: fix the locator (one-line, scope it to the dialog), then make the setup tolerant of the walkthrough, and add a daily red-run alert (see H2).
Gain: High      Effort: S
Plan: IN PLAN BUT WEAKER (task 1.21 / board note line 285 fixed the 20 minute timeouts on 20 Nov, but nothing watches for it going red again)

[H2] Failing checks on `redesigned-2.0` do not reach the owner or stop a release
What the user feels: nothing yet; the owner finds out a week later that the safety net is down.
Evidence: e2e red 9 runs in a row and Two-person test red 9 in a row (10 runs, 0 success). release-production.yml only requires "a commit staging already runs", not that e2e and two-person were green on it. No Slack, email or phone alert on a red scheduled run was found in the workflows.
Change: make "Release to production" refuse unless the latest e2e, two-person and CI runs on that commit are green (a `gh run list --commit` check, 10 lines); add one email on a red e2e/two-person run.
Gain: High      Effort: S
Plan: NEW

[H3] Two-person security test is red because the job never installs packages
What the user feels: nothing; the test that proves person A cannot see person B's address, UPI id or chat has not run for 9 days.
Evidence: run log: `Error [ERR_MODULE_NOT_FOUND]: Cannot find package '@supabase/supabase-js' imported from scripts/lib/staging-session.mjs`. two-person.yml sets up Node but the log shows no `npm ci` before the script (the weekly Monday schedule would also fail).
Change: add `npm ci` (with the npm cache already set) before the test step in `.github/workflows/two-person.yml`.
Gain: High      Effort: S
Plan: IN PLAN BUT WEAKER (H28 closed 4 Nov as built; the workflow has since broken and no task watches it)

[H4] Staging has two homes and the old one is rate limited
What the user feels: a merge may not show on taskdrop.in for a day, while a different copy on workers.dev is current.
Evidence: deploy-staging.yml now builds and uploads to Cloudflare Worker `taskdrop-staging`; plan line 29 says taskdrop.in is DNS-only on Cloudflare but "still served by Vercel"; plan line 5580: Vercel refused builds on 27 Nov ("Deployment rate limited, retry in 24 hours"). vercel.json (CSP with vercel.live, three X-Robots-Tag host blocks) and scripts/vercel-build.mjs are still in the repo; the admin repo still has vercel.json and runs on Vercel Hobby (non-commercial plan).
Change: finish 5.12 step 10: point taskdrop.in and www at the Cloudflare Worker, then delete vercel.json, vercel-build.mjs and the Vercel projects' Git links. Move the admin on money day as planned.
Gain: High      Effort: M
Plan: IN PLAN (task 5.12, steps 9 and 10)

[H5] No cache for Expo and Playwright, and e2e rebuilds the web app every run
What the user feels: slow check on every merge and the 20 minute e2e cap is easy to hit.
Evidence: only `cache: npm` (setup-node) is used in all workflows; no Turborepo remote cache, no Playwright browser cache (`~/.cache/ms-playwright`), no Expo/Metro cache. e2e uses `workers: 1` (playwright.config.ts line 22) for 331 tests and a 20 minute `timeout-minutes`; about 33 of the 73 cancelled runs ran 20 minutes or more.
Change: cache the Playwright browsers and the `apps/mobile` web export between runs; split e2e into 2 to 3 shards over different seed accounts, or run the slow `desktopWeb`/`sizes` snapshot specs on a nightly schedule instead of every merge.
Gain: Medium      Effort: M
Plan: NEW

[H6] Pull requests run no browser test and no admin test
What the user feels: a screen that breaks the sign-in only shows up after merge.
Evidence: e2e.yml triggers are `workflow_dispatch` and push to redesigned-2.0 only. Admin repo CI (typecheck, lint, tests, audit, build, DB-types check) has no Playwright step although `e2e/smoke.spec.ts` and `e2e/v2` exist. User CI `check` does not run the admin; there is no cross-repo run when `supabase/` migrations or the `api` contract change (the admin shares them).
Change: add a cut-down PR smoke (sign-in + Home + post a task, 4 tests, about 2 min) against a preview, and a nightly admin e2e run on staging.
Gain: Medium      Effort: M
Plan: IN PLAN BUT WEAKER (plan line 596 promises SQL checks on every PR; browser checks only after merge)

[H7] Sentry releases are tagged only with the app version, so an OTA cannot be told from the build
What the user feels: after a bad OTA the owner cannot see which update caused the crashes.
Evidence: apps/mobile/src/lib/monitoring.ts line 73: `release: Constants.expoConfig?.version` (1.1.0 for every OTA and build); no `dist` or update id. Sentry map uploads are by hand for OTA (plan line 284). Phone replay is set to 100% on beta builds (eas.json `EXPO_PUBLIC_SENTRY_REPLAY_RATE: "1"`), tracesSampleRate 0.1, profilesSampleRate 0.5, replaysOnError 1.0.
Change: set release to `version+updateId` (expo-updates `Updates.updateId`) and `dist` to versionCode; make the OTA publish script upload maps under that name. Lower replay to 0.1 before launch to stay inside the Sentry free quota.
Gain: High      Effort: S
Plan: NEW

[H8] Bad OTA rollback is written down but never rehearsed, and runtime versions are per build
What the user feels: a broken update reaches every tester phone and the fix is untested.
Evidence: docs/RELEASE.md lines 29, 82 and 108: `eas update --rollout-percentage 20` and `eas update:rollback` documented; "Not rehearsed: Phone update rollback, Play halt rollout". Plan line 284: runtime `c6960bec` is the 7 Nov build, and plan line "OTA no longer reaches 1.0.0" shows old builds are cut off by each native change.
Change: one dry run on the beta channel (rollout 20%, then rollback) and write the result in RELEASE.md; add the rollout step to the OTA publish checklist so every production OTA starts at 20%.
Gain: Medium      Effort: S
Plan: IN PLAN BUT WEAKER (documented, not rehearsed)

[H9] Production Supabase on the free plan: pauses, no backups, 60 direct connections
What the user feels: if production sits quiet a week the app is down; real money data with no point-in-time recovery.
Evidence: plan line 62: "Free pauses after a quiet week and has no backups"; production Supabase created 15 Nov on the free plan; hourly production-alarm.yml (cron 17 * * * *) keeps it awake by reading it, and production-backup.yml makes a nightly dump, but a dump is the only backup (restore never rehearsed per RELEASE.md section on restore). Plan: Pro ($25) only from the day real money starts (6.1).
Change: keep the plan as is, but rehearse one restore of the nightly dump into a scratch project this week, and move the Pro switch to the day before launch testing with real UPI.
Gain: High      Effort: S
Plan: IN PLAN (task 6.1); restore rehearsal IN PLAN BUT WEAKER

[H10] Inngest free tier: 50,000 runs a month, about 15,000 used, one run used 50k once already
What the user feels: pushes and Razorpay checks stop mid-month if the limit is hit.
Evidence: docs/INNGEST.md line 71: Hobby plan 50,000 executions for all jobs, each `step.run` counts; plan line 63 says about 15,000 used; memory note shows staging hit 50k on 16 Nov. At 1,000 users event-driven runs (push, money moves, people sync) scale with tasks, not time.
Change: add the monthly run count (Inngest API or dashboard export) to the weekly report and an alert at 70%; keep database-only jobs on pg_cron as the plan says.
Gain: Medium      Effort: S
Plan: IN PLAN (task 3.5c, 7.5)

[H11] Money paths: good SQL cover, thin cover of the webhook and of dispute-then-release in the browser
What the user feels: a payment signature or a refund edge case is the costliest bug and has the thinnest test.
Evidence: SQL tests named for money: money_rules, plan_b_money, manual_payout, hunt2_money, task_topup, raise_topup, promotion_payments, promotion_stop_refund, promotion_from_payment, check_money_staff, admin_money_check_explained, blocked_between_and_card_fine, cancel_rules (19 files mention dispute, 24 refund, 22 release, 13 auto-complete). Webhook text appears in only 4 SQL files and 1 e2e (breakit, off by default); the signature check is covered by Deno tests under supabase/functions (38 files) but those run in CI only as `deno check` (type check), not `deno test` (ci.yml functions job). e2e: money.spec, planB.spec, topup.spec, keepTask.spec exist but cannot run now (H1). No coupon feature exists, so none needed.
Change: run `deno test` for the Edge Function tests in the `functions` CI job; add one e2e on staging for poster pays, worker finishes, poster approves, release, plus a dispute.
Gain: High      Effort: M
Plan: IN PLAN BUT WEAKER (task 2.21 Plan B tests exist; Deno tests not executed in CI)

[H12] About 100 orphan `wt-*` folders and 195 remote branches
What the user feels: nothing, but the owner's disk and every Windows search/Explorer/antivirus scan slow down; commands like `du` or Glob over the folder time out.
Evidence: `C:\complete taskdrop` holds 151 wt-* folders (109 with node_modules) and 100 loose wt-* log/prompt files; `git worktree list` shows only 51 registered, so about 100 folders are leftovers. User repo: 195 remote and 160 local branches; admin 34 remote. The memory rule says "delete sub-sessions once merged + verified". 501 MB `apk/` folder sits beside them. Glob on `e2e/**` timed out at 20 s during this review.
Change: owner-approved cleanup: list worktrees whose branch is merged (`git branch --merged`), then `git worktree remove` and delete merged remote branches; move `apk/` to an archive drive. Add a `scripts/prune-worktrees.mjs` that only prints the list. (Not done here: report only.)
Gain: Medium      Effort: S
Plan: NEW (plan line "Delete finished sessions" is a memory rule, not a plan task)

[H13] Two TypeScript major versions in one workspace
What the user feels: nothing yet; a type that passes in the app can fail in a package.
Evidence: apps/mobile/package.json has `typescript ~6.0.3`; the root and all four `packages/*` use `^5.6.2`. React 19.3.1, RN 0.88.1, Expo ~58.0.26 are current for SDK 58.
Change: move the root and packages to the same TypeScript as the app (or pin all to 5.x) and run `npm run check`.
Gain: Low      Effort: S
Plan: NEW

[H14] npm audit exceptions expire 13 Dec and Dependabot is the only update bot
What the user feels: nothing; CI will turn red on 13 Dec when the 4 listed advisories lapse (glob, minimatch, uuid and one more).
Evidence: audit-exceptions.json has 4 entries, all `reviewBy: 2026-12-13`; they are build-tool-only (Expo CLI) and wait on Expo moving to glob 14. `.github/dependabot.yml` exists. `npm outdated` not run (slow disk).
Change: put the 13 Dec review in the plan's "Waiting" list and bump `reviewBy` once Expo ships a fixed tool chain; group Dependabot PRs weekly to limit noise.
Gain: Low      Effort: S
Plan: IN PLAN (plan line 896, item 10: one accepted warning), expiry date itself NEW

[H15] Uptime checks cover the website and admin only; no alert on slow `api` or money functions
What the user feels: the site is up but paying fails and the owner is not told.
Evidence: plan lines 602, 655 and 746: Uptime Robot has "staging website" and "staging admin" monitors by email (hitendureacts@gmail.com); the production alarm (hourly) only reads settings and test shortcuts. No monitor on the `api` health endpoint, `money` function or Razorpay webhook was found in the workflows. Sentry alert emails reach the owner's inbox, not phone push.
Change: add 3 Uptime Robot (free, 50 monitors) checks: api `health`, money-webhook reachable (expects 401/405), Supabase auth; send to a phone push (Uptime Robot app or Telegram) not only email.
Gain: Medium      Effort: S
Plan: IN PLAN BUT WEAKER (task 5.11 has three monitors, not the money path, no phone push)

[H16] Play Store readiness: AAB is built, upload and identity steps still wait on the owner
What the user feels: testers cannot install from Play, only a hand-sent APK.
Evidence: plan line 3875: `taskdrop-staging-store-r23-vc5.aab` versionCode 5, 1.1.0, "Waiting for your Play Console upload"; eas.json `appVersionSource: remote` (versionCode increments on EAS); Play Integrity needs the SHA-256 (App Check note in memory); several profiles (`preview`, `beta`, `staging-apk`) set `REPLAY_RATE=1` and point to the same Supabase project.
Change: upload the AAB to internal testing, add the Play app-signing SHA-256 to Firebase App Check, then set replay rate to 0.1 in the store profile.
Gain: Medium      Effort: S (owner clicks)
Plan: IN PLAN (task 5.3, owner manual)

[H17] Large documents and test fixtures are committed to git
What the user feels: slower clones for every new worktree (and the 150 worktrees multiply it).
Evidence: tracked: ULTIMATE_PLAN.html 1.27 MB plus an older `november_snapshotof_ultimeplan.html` 1.25 MB, `TaskDrop_Build_Plan.pdf` 1.23 MB, `desktop-web-api.json` 1.87 MB, `fake_world.sql` 1.10 MB, design PNGs about 1 MB each; pack is 106.7 MiB. `dist/` and `test-results/` are ignored and not committed (checked `.gitignore`, 0 tracked files under apk/dist).
Change: remove the old plan snapshot and the PDF from git (keep locally), shrink the fixture, and clone worktrees with `--filter=blob:none` (or `git worktree add` which shares the pack).
Gain: Low      Effort: S
Plan: NEW

[H18] Cost at 1,000 and 10,000 users: what breaks first
What the user feels: pushes late, signups failing, admin slow, or a surprise bill.
Evidence (from plan "What it costs", docs/audit/SCALE_READINESS.md, INNGEST.md; rough, not load-tested; SCALE_READINESS says "No load test was run"):
Today: $0 (all free plans). From money day: about $34 a month (about ₹2,900): Supabase Pro $25, Cloudflare Workers Paid $5, GitHub Pro $4.
At 1,000 users (about 310 tasks a month pays for itself per plan): first limits are Inngest Hobby 50,000 runs (H10), Sentry free errors (5k/month; replay at 100% on beta is a risk), Supabase Pro 8 GB database and 250 GB egress fine, 60 direct connections only matter for the admin and Edge Functions. Likely cost still about $34 to $55 (Sentry Team $26 if errors exceed 5k).
At 10,000 users: Inngest Pro $99 or more jobs on pg_cron, Supabase compute add-on (Small $15 to Medium $60) and Realtime concurrent limit (SCALE_READINESS: about 1,500 subscribers), ImageKit free 20 GB bandwidth ends, Loops free 1,000 contacts ends (paid from $49), Firebase push free, Razorpay fees scale with volume (about 2% of paid amount, not a tool cost), MapLibre free tiles via OpenFreeMap need a fair-use check. Rough total ₹20,000 to ₹35,000 a month ($250 to $420), mostly Inngest, Supabase compute, Loops and Sentry.
Change: add a "limits dashboard" row in the weekly report: Supabase DB size and connections, Inngest runs, Sentry events, ImageKit GB, Loops contacts, each with the number that triggers a purchase.
Gain: Medium      Effort: S
Plan: IN PLAN BUT WEAKER (scaling ladder and 7.5 exist; no single weekly usage number list and no load test)

[H19] No load test has ever been run
What the user feels: a launch-day rush could stall sign-in or the map.
Evidence: SCALE_READINESS.md: "Load plan ... Not run"; plan H29: nobody has measured many people arriving at once; the 3.6 load test is small and only counts speed.
Change: run a one-hour k6 test at 200 and 1,000 simulated users on staging (browse, post, offer, chat) with owner-approved caps; record DB CPU, connections and Inngest runs.
Gain: High      Effort: M
Plan: IN PLAN (H29, task 3.6) but unscheduled

[H20] Admin repo CI does not run any browser check and DB-types check needs a secret
What the user feels: admin could break while only types pass.
Evidence: admin ci.yml jobs: typecheck, lint, test, npm audit (`--audit-level=moderate`, no exceptions file, unlike the user repo), build, and a "database types match the schema" job that first checks a secret is set. No Playwright step.
Change: reuse the user repo's `audit-gate` pattern so one known advisory does not turn admin CI red for long, and add the smoke spec to a nightly workflow.
Gain: Low      Effort: S
Plan: NEW

---

### Area I: attraction and growth (read-only review, 30 Nov 2026)

Paths are under `Taskdrop user/apps/mobile/src` unless stated. Plan = `docs/ULTIMATE_PLAN.md`.
Plan status words: NEW / IN PLAN (task n) / IN PLAN BUT WEAKER.

#### Part 1: Polish what exists (I1 to I18)

[I1] Desktop landing headline says "nearby" only; tasks are local AND remote
What the user feels: A visitor who needs a logo or a report thinks "this is for plumbers, not me".
Evidence: `components/DesktopAuthFrame.tsx:45-47` headline "Drop a task. Watch it ripple to people nearby."; `:20` STEPS = "Say it / People nearby offer / Pay when it's done"; `components/landing/LandingRealApp.tsx:137` the only chip is "Ravi offered ₹450, 1.2 km away". AGENTS.md rule: "No copy may suggest local-only."
Change: Headline and step 2 get "nearby or online"; add one remote example chip (for example "Priya offered ₹800 · online · logo").
Gain: High      Effort: S
Plan: NEW (the plan has only the tagline rule; this screen breaks it)

[I2] The sign-in page tells the story but has no proof, no numbers, no real names
What the user feels: Pretty animation, but "is anyone actually here?".
Evidence: `DesktopAuthFrame.tsx:30-80`: headline, tagline, art, 3 steps, one lock line. Zero live numbers. The live pulse ("done near you today") exists at `components/HomeLive.tsx:279` but only after sign-in/guest.
Change: Under the steps, one real-numbers line from the same pulse source, hidden when zero ("31 tasks done this month · 12 helpers online"). Reuse the HomeLive data.
Gain: High      Effort: S
Plan: IN PLAN BUT WEAKER (A2 proof line, plan ~1870, is for Home only, not the first screen)

[I3] Play Store title and short description are the same line as the tagline; no keyword, no proof
What the user feels: In store search "taskdrop" says nothing; a stranger never finds it.
Evidence: `docs/PLAY_STORE.md` App name `taskdrop`; Short description = "Ask for anything. Someone gets it done for you." (45 of 80 characters used); category Business.
Change: Title "taskdrop: tasks, errands, help" style (30 char limit), short description e.g. "Post any task, nearby or online. Pay only when it is done." Keep tagline as first line of the long text.
Gain: High      Effort: S
Plan: NEW (4.8 mentions marketing, not store text)

[I4] Play listing text is out of date with Plan B money and shows a personal email
What the user feels: Store says "withdraw your earnings" but the app has no wallet; reviewers or users lose trust.
Evidence: `docs/PLAY_STORE.md` EARN bullets "Withdraw your earnings to UPI or your bank account"; Data safety "wallet" era; contact email is the owner's personal gmail; reviewer note relies on `dev_otp_for_all`. AGENTS.md: under Plan B "no stored balance, no top-up, no withdraw".
Change: Rewrite EARN bullets to "paid to your UPI or bank when the poster approves"; add the support@taskdrop.in address; keep the "in testing" last line only until launch.
Gain: Medium      Effort: S
Plan: IN PLAN BUT WEAKER (plan 2.22/2.23 cover the public email; the listing file itself is not on a task)

[I5] Play screenshots plan is "yours, later" with no shot list or captions
What the user feels: Store page is the first impression for most Android users; today it would be empty.
Evidence: `docs/PLAY_STORE.md` Graphics table: phone screenshots "Yours. Needs the app running"; feature graphic "no text".
Change: Write a 6-shot list with one caption each (Ask in your words / Offers with price and rating / Pay held until approval / Online or nearby / Map of jobs / Reviews). Start from the 5 walkthrough screens already built.
Gain: High      Effort: S
Plan: IN PLAN BUT WEAKER (S.x store tasks exist; no shot list)

[I6] A shared task link has no preview picture or title on WhatsApp
What the user feels: A poster shares a task to a group; the message shows a bare grey link, nobody taps it.
Evidence: `lib/taskShare.ts:15-22` builds `<site>/task/<id>` link; no `og:title`/`og:image` anywhere in `apps/mobile/scripts` (grep found only robots/description in `web-route-pages.mjs:94-106`); the web app is one static page so every link gets the same generic preview.
Change: Serve a tiny edge/route page per task (title, rough area, price, drop logo) with Open Graph tags, then redirect to the app route. Plan 4.3 already lists share tags: build the per-task one first, it is the WhatsApp growth loop.
Gain: High      Effort: M
Plan: IN PLAN BUT WEAKER (4.3 has site-level share tags only, plan ~4472; per-task preview not named)

[I7] Sharing is only a button deep in task screens; no "Share my profile"/"Invite a friend"
What the user feels: Happy users have nothing to forward.
Evidence: `ShareSheet` used only in `screens/TaskDetailScreen.tsx:204`, `TaskManageScreen.tsx:384`, `components/KeepTaskSheet.tsx:41`. `lib/share.ts` has WhatsApp wa.me support (good) but no profile or app-invite item. Referral is listed only as FUTURE SCOPE (plan line 702).
Change (polish only): after "approved" and after a first review, show the existing ShareSheet with a ready line "I got X done on TaskDrop"; add "Share my profile link" using the same sheet. No rewards, no referral engine.
Gain: Medium      Effort: S
Plan: NEW (referral engine is future scope; these two reuse-only placements are not planned)

[I8] "Verified" badge is meaningless and other people never see it
What the user feels: Cannot tell a trustworthy helper from a new one.
Evidence: `screens/PublicProfileScreen.tsx:91` `if (self) setVerified(await verificationState())`, `:227` badge only when `verified` is set, so visitors never see it. Also every sign-in is by phone, so "phone verified" would be true for everybody.
Change: Show the badge to others, and make it mean something visible: "ID checked" or "5+ jobs done"; otherwise drop it. AGENTS.md reserves gold for verified; use it only when earned.
Gain: Medium      Effort: S
Plan: NEW

[I9] Trust promise missing on the helper's offer sheet; take-home is not shown at the moment of pricing
What the user feels: A helper types a price and does not know they get 90% of it; may under- or over-price.
Evidence: `components/BidSheet.tsx` has no "you receive" or commission text (grep for receive/commission/fee: none). The poster sees the fee at accept time (`TaskManageScreen.tsx:902`, `ActiveScreen.tsx:626`) but the helper sees it only later (`myTasks/WorkerCard.tsx:54-126`, preview). Fee page is buried: AppHeader menu `:363`, Help `:115`.
Change: Under the amount box: "You get ₹X after TaskDrop's 10%. The poster pays ₹Y with the 3% fee." Live numbers from `platformFees`.
Gain: High      Effort: S
Plan: NEW

[I10] The "How fees work" page still describes a wallet that Plan B removes
What the user feels: Confusing and contradictory with "paid to your bank on approval".
Evidence: `screens/PricingScreen.tsx:~36-42` "Earnings reach your wallet in N days ... withdraw to UPI or your bank". AGENTS.md: Plan B has no stored balance, no withdraw. `data/extras.ts:387` fallback fees still carry `clearingDays: 7`.
Change: Read `money_flow`; under Plan B say "Released to your UPI or bank when the poster approves" and hide the wallet row and clearing days.
Gain: Medium      Effort: S
Plan: NEW (2.21 builds Plan B; this screen's copy not listed; verify when 2.21 lands)

[I11] Fees are shown late and in different words in 6 places
What the user feels: "3%? commission? share? service fee?" Four names for two fees.
Evidence: "service fee" `EscrowScreen.tsx:138`, `ActiveScreen.tsx:626`; "TaskDrop share" `MoneyScreen.tsx:302`; "commission" `PricingScreen`, `heldWords.ts`, `disputePolicy.ts:40`; "hiring fee" in dispute text. Counts of user-facing string lines: commission about 12, service fee about 9. First sight of fees for a new poster is only at accepting an offer.
Change: Pick two words (poster: "service fee 3%", helper: "TaskDrop's 10%") and replace the rest; add one line on the Post review step "You pay the offer + 3% only when you accept one. Posting is free."
Gain: Medium      Effort: S
Plan: IN PLAN BUT WEAKER (A3 two promises exist; fee wording consistency not planned)

[I12] Coming-back loops exist in code but sit deep in Profile
What the user feels: After the first task nothing invites a second one.
Evidence: Streaks only at `screens/ProfileScreen.tsx:66`; Regulars `:73` and `:416`; Saved `ProfileScreen.tsx:68`, `AppHeader.tsx:352`. Plan states it itself (plan 1856: "deep inside Profile"). Plan E1 "Book Ravi again?" is in the plan; grep of `ReviewScreen`/`TaskManageScreen` for "again" finds no rebook prompt.
Change: After approval and after the review, one card "Book Ravi again: same job next week / next month" using the existing Regulars/Repeat code; one Home line for Streak progress.
Gain: High      Effort: S to M
Plan: IN PLAN (task 1.19 E1/E2 in the "Coming back" part, plan ~1905); not visible in code yet

[I13] No alert tells a helper about a new job near them
What the user feels (helper): Opens the app, sees nothing, leaves; never returns.
Evidence: plan line 1856 and 140: "4.5 (smart alerts) ... after launch". Only offer and message pushes exist (`lib/push.ts`).
Change: Pull B4 forward as the single biggest helper retention loop (one switch, one morning line), even if only for the launch areas. This is the cold-start fix for supply.
Gain: High      Effort: M
Plan: IN PLAN BUT WEAKER (task 4.5 scheduled after launch; marked decided yes, "Done" label at plan 6475 is the decision, not the build)

[I14] Empty feed gives an empty answer, not a promise
What the user feels: In a city with few tasks the Find work list says "No tasks match these filters" and the user concludes the app is dead.
Evidence: `screens/ExploreScreen.tsx:1069-1074` title "No tasks match these filters", body "Try searching for something broader", button "Clear filters". Hire side handles it better: `components/HelpersNearHero.tsx:67` "No helpers within N km yet". No "we will tell you when one appears".
Change: When there are zero tasks in the area (not just filtered), show "No open jobs near you yet. Turn on alerts and we'll tell you the first one" with the alert switch; for posters, "We're finding someone for you" (A5).
Gain: High      Effort: S
Plan: IN PLAN BUT WEAKER (A5 covers the poster only; helper empty-area state not named)

[I15] First open: a story, then sign-up with six setup steps
What the user feels: Time to first real thing is long, especially on a slow phone.
Evidence: plan lines 1847-1855 (checked 9 Nov): splash 2.6 s, 5-part story, phone code, 6 setup steps. Code: `IntroScreen.tsx:40-75` already lets a guest skip to Home (good); `Create my account` is the big action, "Skip" small. Plan C1 and C3 fix this.
Change: Build C1 (Look around as big as Create account) and C3 (2 steps) before launch; they are polish of existing screens.
Gain: High      Effort: M
Plan: IN PLAN (task 1.19 parts C1 to C3); verify built state at the owner's 5-person test

[I16] Support is a mailto link to one address, no promised reply time
What the user feels: Money is held; "who do I talk to if it goes wrong?" has only an email answer.
Evidence: `screens/SupportScreen.tsx:99` `mailto:` opens the mail app; no "we reply within N hours"; no chat or WhatsApp. At the doubt moment (the pay step) there is no "Problem? Report it" link: `ConfirmScreen.tsx:88` only shows "Held safely".
Change: Add "If something goes wrong, we look at it within 24 h" with the Report button next to the held amount and on the offer-accept dialog; a WhatsApp support number is the India norm.
Gain: Medium      Effort: S
Plan: NEW

[I17] English only, by owner decision; jargon check
What the user feels: Many mid-range phone users in Telugu/Hindi areas read English slowly.
Evidence: no i18n/locale library in `src` (grep); plan lines 1649, 1667: owner dropped Hindi and Telugu (2 Nov). Naming spread in user-facing string lines (grep, screens+components+lib+legal): task 510, job 276, offer 227, worker 261, poster 112, customer 80, helper 75, quote 36, bid 20, tasker 1, gig 2. Same person is poster/customer/hirer; same person is worker/helper; same thing is offer/quote/bid.
Change: Do not translate (decided). Do fix naming: one pair for each (task, offer, helper); poster vs customer is the worst (112 vs 80). Add a glossary line to AGENTS.md and a grep test.
Gain: Medium      Effort: M
Plan: NEW (language is decided; naming consistency is not in the plan)

[I18] Home hero speaks to one task style ("clean my kitchen"); proof of remote is missing
What the user feels: The example sentence is local; the "ideas" are online. No bridge.
Evidence: `components/HomeSections.tsx:~318` placeholder "Tap to type it your way: clean my kitchen"; the hero sub-line repeats the tagline `:289` right under the question "What do you need done?".
Change: Rotate placeholder between a local and an online example ("clean my kitchen" / "design a logo for my shop"), 4 s each; replace the repeated tagline with a trust line ("Free to post. Pay only when it's done.").
Gain: Medium      Effort: S
Plan: IN PLAN BUT WEAKER (A3 two promises; placeholder rotation not named)

#### Part 2: Later list (new features, parked until after the freeze)

[L1] Per-city "request TaskDrop in my area" capture on the landing/sign-in page (Ghosla pattern). Plan 4.3 has it; keep but build only after the first city is full.
[L2] Referral with a small reward only for completed tasks (not sign-ups); plan FUTURE SCOPE line 702.
[L3] Fixed-price "starter packs" for the top 5 repeat jobs (Urban Company shows "fixed prices before you book"). Source: urbancompany.com home page snippet "See fixed prices before you book. No hidden charges."
[L4] Price guide page per task type with real local data (TaskRabbit cost guides, https://www.taskrabbit.com/cost-guides). Plan Marketing channel 4 mentions price guides.
[L5] WhatsApp-first notification channel (offers, approvals) with a "reply on WhatsApp" fallback; most India users watch WhatsApp more than push.
[L6] Cancellation policy page with an example (Airtasker https://www.airtasker.com/us/cancellation-policy/ shows who pays the fee and auto-cancels after 48 h silence). TaskDrop has a 5% fine and 3-day auto-complete; a one-screen example would reduce disputes.
[L7] Voice-first posting in Hindi/Telugu once the language rule is lifted.
[L8] Public helper profile pages with a share link and QR (for resident-association posters).
[L9] "Warranty or redo" promise for local jobs (Urban Company warranty, Play listing text: "warranty periods and insurances").
[L10] Weekly "this week you earned" email/push for helpers (plan E3 exists; counts as later because it needs the digest sender).

#### Rival patterns (patterns, not features)

- Urban Company: fixed prices shown before booking, "verified professionals", warranty (https://play.google.com/store/apps/details/Urban_Company_Prev_UrbanClap?id=com.urbanclap.urbanclap and https://www.urbancompany.com). TaskDrop has no price anchor on the landing page: see I2, L3.
- Airtasker: "Post a task for free" repeated on every section; how-it-works ends with "release payment and write a review"; payment-held explained in one sentence next to the first CTA (https://www.airtasker.com/us/how-it-works/). TaskDrop's desktop landing has the lock line but no "free to post" (I11, I18).
- Airtasker cancellation: "refunded the total price less the Cancellation Fee", auto-cancel after 48 h with no reply. Clear example text (L6).
- TaskRabbit: cost guides by task with hourly ranges (https://www.taskrabbit.com/cost-guides); sets expectations before the first post (L4). Reddit threads show users confused by its fee structure: a reason to keep TaskDrop's two-number fee in one place (I11).
- Upwork/Fiverr: escrow explained as a neutral holding place until work or a milestone is accepted; the fixed-price scam thread advises "fully funded before work". TaskDrop's milestone sentence exists for helpers (`SafeOnTaskDrop.tsx`); the poster side could use it for remote tasks.
- Dunzo-style errands and local WhatsApp/Facebook groups: not searched (budget used, results were generic); the plan's own playbook (line ~5890, "Answer day-old posts with a real offer") already covers the group pattern.

#### What I could not check
- Live landing page at 390 and 1440 widths, load time, console (area J belongs to the main session).
- Whether tasks 1.19 A to E1, C1 to C3 are merged in the running staging build; I read code and plan, not the live app.
- Real share preview on WhatsApp (needs a live message); inferred from no OG tags in scripts.
- Notification wording in `lib/push` server templates (inngest functions not opened).
- Dunzo, WhatsApp/Facebook group patterns (web).

---

### Area J: live look

Checked on https://taskdrop.in on 30 Nov 2026, signed in as a test user, in Chrome at desktop width and in the built-in browser at phone width (375 x 812). The real Android phone was not attached, so nothing here is from the phone.

**Numbers measured**

| What | Value |
|---|---|
| Main script | 1 file, 5,057 KB (1,262 KB over the network) |
| Extra scripts loaded on Home at phone width | 841 KB + 1,082 KB |
| Fonts | 5 files, 93 KB each; the app shows nothing until all 5 arrive |
| Server calls to draw Home (signed in) | 10: `app-config` x2, `recordDevice`, `touchPresence`, `getProfile`, `batch` x3, `nearbyPulse`, `promotedLive` |
| Slowest calls seen | `nearbyPulse` 4.2 s once (0.24 s on the next load), `recordDevice` and `touchPresence` 0.7 to 1.2 s |
| Console errors | none |
| Sideways scroll at phone width | none |

[J1] The whole app arrives as one 5 MB script before anything can show
What the user feels: a long blank screen on the first visit, worst on a cheap phone on mobile data.
Evidence: `index-d24ab7….js` is 5,057 KB (1,262 KB compressed) and is the only app script; `React.lazy` is used 0 times in `apps/mobile/src`; `AppProviders.tsx:69-82` renders an empty dark view until five font files load.
Change: load screens on demand (start with the map, AI post, wallet, admin-only and legal screens), show text in the system font until Plus Jakarta Sans arrives, and paint a static first frame (logo + headline) straight from `index.html`.
Gain: High      Effort: M
Plan: IN PLAN BUT WEAKER (3.6 covers the script split only)

[J2] Home asks the server 10 separate times
What the user feels: Home fills in piece by piece.
Evidence: live network list above; three `batch` calls, two `app-config` calls and four single calls on one screen.
Change: one `app-config` call per start, and fold `getProfile`, `nearbyPulse`, `promotedLive` and the three batches into a single batch; send `recordDevice` and `touchPresence` after the screen is drawn.
Gain: High      Effort: M
Plan: IN PLAN BUT WEAKER (API calls plan cut calls on 29 Oct; Home has grown since)

[J3] Floating buttons sit on top of content at phone width
What the user feels: the big green "+" drop covers the end of the "Needs you now" line, and a small round button on the right edge overlaps the post box and task cards on every screen.
Evidence: phone-width screenshots of Home, My tasks, Wallet and Explore.
Change: give the list bottom padding equal to the floating button, and dock the small round button into the header on phones.
Gain: Medium      Effort: S
Plan: NEW

[J4] Five strips stack above the "What do you need done?" box on a phone
What the user feels: the main action starts a third of the way down the screen.
Evidence: phone Home shows, in order: Android app banner, staging strip, header, location row, "4 workers online" pill, "Just posted" ticker, and only then the post box (at about 340 of 812 px).
Change: merge the "workers online" pill into the location row, and show the Android banner only after the first scroll or second visit. (The staging strip goes away in production.)
Gain: Medium      Effort: S
Plan: NEW

[J5] Two different "held safely" amounts on the Wallet screen
What the user feels: doubt about the money numbers, on the one screen where numbers must agree.
Evidence: phone Wallet shows "₹257.50 held safely" under the title and "Held safely ₹45.48" on the card directly below it.
Change: use one source for both lines, or rename one so the difference is clear (for example "held for your tasks" and "held for work you are doing").
Gain: High      Effort: S
Plan: NEW

[J6] A task card stayed faded for about 4 seconds after opening My tasks
What the user feels: the screen looks empty or broken for a moment.
Evidence: screenshot 4 s after opening `/my-tasks` showed the open-task card almost invisible; at 9 s it was normal. Seen once in the built-in browser; needs a check on the phone.
Change: start the card fade when the data is ready and cap it at 200 ms; show a skeleton until then.
Gain: Medium      Effort: S
Plan: NEW

[J7] On desktop, Home first paints with dashes and an empty map box
What the user feels: "Live on TaskDrop: — done today, — active now" and a grey box for a moment, before the numbers and map appear.
Evidence: desktop screenshot 5 s after load, compared with the same screen a few seconds later.
Change: keep the last known numbers and map image on the device and show them at once, then refresh.
Gain: Medium      Effort: S
Plan: NEW

**Not confirmed**
- First-paint timing. The Chrome tab was in the background during the timing runs, so its 5 to 9 second readings are not reliable and are not used here. Run Lighthouse on a visible tab (the plan quotes a phone score of 35).
- The Explore map stayed black at phone width in the built-in browser although the tiles loaded (HTTP 200) and the same map drew correctly on desktop Chrome. This is probably the test browser, not the app; check on the phone.
- Guest view, the post flow end to end, chat, and anything on the Android app.
