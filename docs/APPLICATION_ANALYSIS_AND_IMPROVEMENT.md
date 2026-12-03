# Application analysis and improvement

The one place that shows how far the whole-app review has got: what was analysed, what was found, what you have approved, and what is built. The proof for every line is in the report; this file only tracks progress.

- **Report (all 179 findings with proof):** `docs/audit/FULL_APP_REVIEW_2026-11-30.md`
- **Prompt (to run the review again):** `docs/FULL_APP_REVIEW_PROMPT.md`, start words "run the full app review"
- **Last updated:** 3 December 2026
- **Status of every unticked finding, with proof:** `docs/audit/FULL_APP_REVIEW_STATUS_2026-12-03.md`

## Where it stands

| | Count |
|---|---|
| Findings in the report | 179 |
| Built and merged (ticked before 3 Dec, not checked again) | 68 |
| Found fixed on the 3 Dec check | 2 (B19, C19) |
| Built after the check | 2 (A3, A15) |
| Need no change | 6 (A16, A21, B20, D19, E17, G7) |
| Partly done | 33 |
| Still open | 66 |
| Cannot tell from code | 2 (J6, F14) |
| Lines in the order of work | 8 |
| Lines fully built | 7 (line 6 waits for J3) |
| Checks still to run | 1, plus J6 and F14 |

## Open findings with the highest expected gain (3 Dec check)

- **First run and posting:** A2 (partly: the birth-date screen is still separate), I15 (partly: 4 setup steps, the plan wants 2).
- **Growth:** I2 (no proof of real people at sign-in), I5 (done 3 Dec, PR 792: shot list and captions; waiting for your phone captures), I12 (partly: repeat-use features sit deep in Profile), I13 (no new-job alert for helpers).
- **Server and speed:** F3 (done 3 Dec, PR 809: caller checks and switches read together), F9 and F10 (done 3 Dec, PR 810: posters asked beside the ranked rows; place search checks the token locally and spends both quotas in one call; Google answers stay uncached by their terms), F5 (done 3 Dec, PR 793, migration 313: one indexed lookup, reads in parallel); B5 done 3 Dec (PR 795: a notification opens with parallel calls). Also done 3 Dec, wave 3 (PRs 806-815 and 820, admin PR 114; migrations 315-320, staging only): F7, F8, F11, F12, F13, F15, F16, F17, F18, F19, G3, G8, G9, E11, H10, C11, C12, C14, C15, C16, C17, C18, B13, D7, D10, D16, I17, A13, A14, A18, A19, B14, B15, B16, B22. G10 and G6 partly done; C9 and B17 partly done (a second app-performance PR is coming).
- **Safety before launch:** G11 and H9 (production database on the free plan, backup never restore-tested), E3 (no alert to you at night), H11 (partly: the live Razorpay webhook was only tested in SQL), H19 (done 3 Dec, PR 815: first staging load test) and H9 (done 3 Dec, PRs 806/814/815: weekly restore test, first restore passed), H4 (staging on two hosts).

**Approved 30 Nov:** you approved the whole improvement list: all 8 lines, "Not yet in a line" and "Later". A box is ticked only when its finding is merged. **1 Dec, next wave started** ("start it"): line 8 bigger bets J1, J2, B4 and D1, plus the admin half of G2.

**Still open:**

- **Testers, once:** install the newest 1 Dec beta APK, unless they already have one of that day's; after that, open the app, close it fully and reopen to get updates. The APK is EAS build `b7128057-bec3-4064-b09d-e4bc37fdf217` (the link expires 15 Dec). Beta updates over the air publish again (PR 708, see the note below); nobody has checked on a phone that an update arrives.
- **Browser tests on `redesigned-2.0` are green again (1 Dec):** the "End-to-end (test project)" runs on `898d780c`, `ce34989f` and the PR 717 merge (`348c50ef`) passed, so the release gate (H2) is no longer blocked by them. The two-person test on the PR 716 merge (`b35a80c3`) failed once with "B's own state changed while A was trying things: tasks", because a local browser-test run was posting tasks as the same seed poster (Asha) at that moment. **Re-run alone, it passed** (also on `898d780c` and `16c0aa7d`). The browser tests also passed on `b35a80c3` and on the PR 721 merge (`d52a1084`).
- PR 699: remove the retired `push-notification` function about a day after the background-job (Inngest) sync of 1 Dec.
- F9 and F10, only partly done (PR 700: a repeated search is reused for 30 seconds, and OpenStreetMap place answers are kept for a day). Left unbuilt: caching Google place answers (Google's terms do not allow it; the recommendation is to keep to the terms), checking the sign-in token locally (`getClaims`), merging the two quota calls, and `search_posts` returning the task rows.
- J3, the floating drop button overlaps content mid-scroll: waiting for your design choice.
- H19, one load test: done 3 Dec (PR 815, `docs/LOAD_TEST.md`).
- E6, assigning help requests to staff: needs a new field in the database.
- The "Unique" post flag cannot be set in the new posting flow: waiting for your design choice (where it goes, and which flag wins, since a post has only one: urgent, unique or emergency).
- Existing gap found while building, not fixed: City Hunt finds cannot be accepted under pay per task (the server refuses every accept, migration 227). The accept box now says so.
- F3 (slow pay path): only the double read of the admin switches is fixed (PR 696). Not done: checking the sign-in token locally, running the standing and rate checks side by side with the other reads, and caching the Plan B settings. F3 is not complete.
- B4 (chat, PR 716): **checked in Chrome on the Cloudflare staging site, 1 Dec:** the bubble shows at once as "Sending"; with the send forced to fail it shows "Not sent · Tap to retry"; the retry carries the same message id and the database holds each message once; a message written by the other person appeared in under 2 seconds with no extra read. Not checked on a phone or in Safari (the reading position may still jump there: `maintainVisibleContentPosition` may do nothing in react-native-web). Every write still waits for the rate counter (two waves for a message instead of four).
- D1 (share previews, PR 717): **checked 1 Dec with a WhatsApp link-preview request** on the Cloudflare staging site: a task link gives its own title and "Budget ₹500. Send an offer on TaskDrop.", a profile link gives the person's name. `taskdrop.in` (Vercel) still serves the build of 17:28 India time (Vercel build limit), so it still shows the generic card. Production gets it only with the next release; Cloudflare preview answers are not cached (Vercel's are, 5 minutes); any production address other than taskdrop.in must be added to `HOST` in `api/_taskOg.mjs`.
- Found in web testing, 1 Dec, not fixed: on desktop the Find work list rows have no "You get ₹X after the fee" line (the Earn Home cards and the offer sheet do); the one-tap offer (B3) exists only on the phone-layout cards, so check it on the phone; when the My tasks list fails, the counters above it still say 0; the Android-app banner comes before "Skip to main content" in keyboard order.
- Sentry, 1 Dec: a production alarm "FUNCTION_MISSING_ai-helper" (fatal, 15 hours earlier): the production project has no `ai-helper` function, so it needs to go out with the next release; and the `api` function logs "error reading a body from connection" about 25 times a week.
- Flaky database test seen once on PR 717 (passed on its push run and on a re-run): `supabase/tests/role_doors.test.sql:577`, "signed out changed the other person's rows" (one more `settings` row and one more audit row). Look into it if it fails again.
- Open low risk (reviewer note, older than PR 691): deleting an account does not lock the person's unlocked offers (bids), so a hire made at the same moment can leave money held for a deleted helper.

**Notes on later merges:**

- PR 693, I8 (Verified badge for everyone): merged 2 Dec (migration 296). Verified = an active payout account.
- PR 695, G1 (one read rule for tasks): merged 2 Dec (migration 297). 0 of 385 people see a different set of tasks; reads 75.7 ms to 3.3 ms on staging.
- PR 688, speed: tested on your Android phone on 1 Dec, 7 cold starts each. Without the change the Home shell showed in 1251 ms and the content in 2549 ms (medians); with it 1244 ms and 2530 ms, so there is no measurable cold start difference. No crash. **2 Dec, main screens opened on your phone** (staging app, speed stack of PRs 688, 718 and 720 on top of `redesigned-2.0` at 8c7ef57d): Home, Find work map and list, offer sheet and a task page all open, no crash. Home layout shows about 2 s after a cold start and real content about 3 s; scrolling the Find work list: 273 frames, 1.5% janky, 90th percentile 20 ms. Merged 2 Dec (PR 688), after it was brought up to date with main.
- PR 718, J2 with C8 and C6 (Home in one call), built on PR 688 and merged 2 Dec (PR 718) after PR 688. New `homeFeed` and `listWithPosters` operations; Hire Home cold start goes from 7 server requests to 2 batches, Earn Home from 10 to 2 batches plus 2 small label reads; the other tabs no longer reload on every update, only the screen in front. No migration. The `api` function with these operations was deployed to staging to count calls; the next staging deploy without this PR removes them again, and the app falls back to the old reads. **Checked in Chrome on a local build of PRs 688 + 720 + 718 (1 Dec):** Hire Home cold start 2 batches done by 2.2 s, then the two bookkeeping calls after drawing (staging today: 7 requests in 4 rounds); Earn Home 2 batches, 2 label reads and the two bookkeeping calls; one live update cost 4 requests and no `getNotification`, against 8 on the staging build. Not tried on a phone.
- PR 720, J1 with C2 and D5 (screens loaded on demand, website only), built on PR 688 and merged 2 Dec (PR 720) after PR 718. The first script drops from 5.31 MB to 4.37 MB (1.38 MB to 1.15 MB compressed); 45 screens load when first opened; a static logo and headline show before any script runs; CI now fails if the first script grows past 4.5 MB (1.185 MB compressed). Phones unchanged (they keep the inline requires of PR 688). Sentry is the largest piece left (about 1.5 MB); loading it later changes monitoring, so it is not done. 72 web size tests passed on a local build; not checked on taskdrop.in. **Checked in Chrome on the local build (1 Dec):** the logo-and-headline frame is in the page with no inline script; Terms, Inbox, Notifications, Help and My Work each fetched their own file only when opened; no console errors. On that local build (with PR 718) the browser tests passed: all 72 size tests and all 5 Plan B money tests (payout details, hire to pay to approve to release, cancel before start, cancel after start, dispute), plus 25 more; one sign-in setup step failed once and passed on the next three runs.

**Five app bugs the browser tests turned up: fixed in PR 702 (merged 1 Dec), not checked on a phone. Web check in Chrome, 1 Dec:**

- "Sign out on this device" signed out every device. **Web check, 2 Dec: works as it should.** Signed in as the seed user on a local build and on the Cloudflare staging site, then chose Account, Sign-in, "Sign out on this device" and confirmed. The local tab went back to the sign-in page; the staging tab, reloaded, stayed signed in. Signing back in on the local build with the on-screen test code worked. Not checked on a phone.
- The Account screen showed "Username and password" ticked for any account with a username, even without a password. **Fixed on the web:** a username without a password shows "–".
- Profile menu rows had no button role. **Fixed on the web:** every row is a button named by its text.
- The Hire wallet on a phone (390 px) broke large amounts in the middle of the number. (Chrome would not shrink to 390 px; the size tests open every screen at 320 to 1440 px and passed.)
- The desktop wallet showed "Get paid is set up" twice. **Fixed on the web:** it shows once.

**Note:** a merge that touches the app folder (`apps/mobile`, `packages` or the root package files) starts the beta run by itself. You approved this on 1 Dec. On 1 Dec the runs for the merges of PRs 690, 692, 703 and 702 all ended "SUCCESS"; in each, "Build beta APK" succeeded and "Publish OTA to beta" was skipped, because the fingerprint job's hash differed from the built app's runtime version. **Fixed by PR 708:** in the run for its merge (`db578c7c`), "Build beta APK" was skipped and "Publish OTA to beta" succeeded (published 18:37 India time, update group `b422a642-f139-4200-b3e2-056c8cfd36bf`, Android, runtime `a33c42dee25597beb936c1c1aad6ac76c27dfddb`, the same as the 1 Dec APKs). That update was built before PR 707 merged. The run for the PR 707 merge was cancelled when a newer merge's run started; the run for the PR 710 merge, which includes it, was still in progress at 18:40.

**Website:** Vercel hit its build rate limit on 1 Dec, so `taskdrop.in` may lag behind `redesigned-2.0`.

## Progress log

- **30 Nov 2026: analysis done.** Prompt written. Review run on the user app (Android + website), admin app, server code, the live staging database, the live site at desktop and phone width, the build and test pipeline, costs, and attraction and growth. Report merged (PR 668). Nothing in the app, database or settings was changed.
- **30 Nov 2026: this progress file added.** No improvement built yet.
- **30 Nov 2026: whole list approved.** You said "complete everything in that". First wave being built; no box ticked yet.
- **30 Nov 2026: first fixes merged (PRs 680, 682, 684).** 13 boxes ticked: all of line 3, five of line 2 and A6 from line 8. PR 684 also changed leftover wallet words and gave back ways to old posting-form features (category group, photos or video on a new service listing, promote). For I4 only the Play text in the repo changed; the Play Console was not touched. Not yet checked in a browser or on a phone, payment e2e not run, no phone update sent.
- **30 Nov 2026: admin items merged (admin PR 102, PR 683).** 6 boxes ticked: E4, E5, E7, E14 (line 7 complete), E1 (Admin and Support roles only) and E6 (except assigning requests to staff). Migrations 270-272 are on staging. Not clicked through in a browser after the migrations; not released to the production admin.
- **30 Nov 2026: helper pay clarity merged (PR 686).** 6 boxes ticked: I9, B10, B2, B3 (line 5 complete), B9 and B8. It also fixed a wrong "You're hired" message on auto-hire tasks. Checked on a local web build as a guest only: signed-in flows and the phone are not checked, and the Earn picture baselines of the browser tests (e2e) need re-recording.
- **30 Nov 2026: speed work waiting for a phone test (PR 688).** Built and code-reviewed, not merged: it is held until it has been tested on a phone. No boxes ticked.
- **1 Dec 2026: server fixes merged (PRs 691, 694, 696).** 1 box ticked: G2 (PR 694, migration 273). PR 691 (migration 268): an account cannot be deleted while pay-per-task money for it is held or moving; the report has no numbered finding for this, so no box. PR 696: the part of F3 where the pay path read the admin switches twice; F3 is not complete. The staging deploys succeeded and migrations 268 and 273 are applied on staging.
- **1 Dec 2026: more built, not merged.** PRs 692, 693 and 695 are open; PR 688 is in a phone test. No boxes ticked.
- **1 Dec 2026: safety nets merged (PR 690).** 4 boxes ticked, line 1 complete: H1, H3, H2 and H7 (H7 not yet seen in Sentry or on a phone). H11 needed no change, G10 has no fix in the repo, H19 is still open. The browser tests and the two-person test passed on the branch before the merge.
- **1 Dec 2026: website front door merged (PR 692).** 14 boxes ticked: D2, D3, D4, D6, D8, D9, D11, D12, D14, D17, D20, I1, I3 (`docs/PLAY_STORE.md` only) and J4. J3 waits for your design choice. The browser tests were not run on this pull request. You approved app merges publishing to beta testers; the beta update run started.
- **1 Dec 2026: speed phone test (PR 688).** No measurable cold start difference (medians of 7 starts each), no crash. Still open until the main screens are opened on your phone.
- **2 Dec 2026: phone checks on the speed stack.** Built a staging APK locally from `redesigned-2.0` plus PRs 688, 718 and 720 and installed it over the staging app on your phone (same native fingerprint `0ef216b2`; the production app was not touched). Results: no crash on start, Home, Find work (map and list), offer sheet, task page; the map draws correctly at phone width (it only drew black in the test browser); list cards show the take-home line ("You get ₹2,070 after the 10% fee") with one-tap Accept next to Apply (B3, B10); a widget task link to a task that does not exist shows "That task is not available" and one to a real task opens it (PR 721 path, Android); smooth scrolling (1.5% janky frames). Not checked: the keyboard, tapping Accept (it would send a real offer), the "Couldn't load this task" message when offline (it needs the phone's network switched off, which would disturb the other sessions), the home-screen widgets themselves. One thing to fix before merging PR 720: `redesigned-2.0` added the `contact` and `helpArticle` screens after PR 720 was written, so its website screen list (`registry.web.tsx`) is missing them and its screen-list test fails until they are added (done on the local test branch only; PRs 688 and 720 also conflict with main in `registry.tsx`). One MapLibre log line "reactTag resolved to view null" appeared when the map opened, with no visible effect.
- **2 Dec 2026: speed PRs merged, phone checks finished (PRs 688, 718, 720).** Line 4 is complete and J1 and J2 are done: 13 boxes ticked (C1, C3, C4, C5, C10, C13, G4, J1 with C2 and D5, J2 with C8 and C6). Each PR was brought up to date with main first (the only real conflicts were the screen lists: main had added the `contact` and `helpArticle` screens), got a security review with no findings, and merged after its required checks passed, in the order 688, 718, 720. The staging backend deploy for the last merge succeeded (it carries the new `homeFeed` and `listWithPosters` operations); the browser tests on the merge were still queued when this was written. **Remaining phone checks, all done on the merged build installed on your phone's staging app:** keyboard (offer sheet, chat box, post box: all fine); one-tap Accept (asks "Send this offer?" with the take-home amount, then "Offer sent at ₹1,850" and the card becomes "Edit offer"; one test offer is left on the staging task "Mock interview for a Java developer role"); the offline message (with only that app's network cut, a task the phone had not loaded shows "Couldn't load this task" with Try again, and Try again recovers when the network is back; a task already on the phone from the list still opens from what the app has); the Earn home-screen widget shows live data and tapping a task row opens that task. One trap for next time: `adb shell cmd connectivity set-package-networking-enabled false <package>` does nothing until `set-chain3-enabled true` is run first; both were switched back off. Still open: Lighthouse (needs your OK) and the Hire-side widgets were not looked at.
- **1 Dec 2026: audit fix merged (PR 703, admin PR 105).** `cross-spawn` 7.1.2 (both repos) and `glob` 14.0.6 (app repo); two new package warnings had turned the `redesigned-2.0` checks red. No box: not a finding.
- **1 Dec 2026: one run per push merged (PR 699, migration 275).** 1 box ticked, covering F1 and F2. Migration 275 is applied on staging and the deploy synced the background jobs. Runs saved are estimated, not measured; no real push checked on a phone.
- **1 Dec 2026: five app bugs fixed (PR 702).** Not report findings, so no box. Not checked on a phone.
- **1 Dec 2026: search and admin totals merged (PRs 700, 701, admin PR 106).** 1 box ticked, covering E2 and E10 (migrations 276 and 277). F9 and F10 are only partly done, so not ticked. Reviewed and the GitHub checks passed; merged, staging deploy not yet confirmed.
- **1 Dec 2026: checks after the merges.** The staging deploys for the PR 699 and PR 702 merges succeeded, CI is green and the two-person test passed on the PR 699 merge. The browser tests are red on both. All 4 beta runs built a new beta app; none published over the air. Fixes for both are being worked on.
- **1 Dec 2026: beta updates and the size-test fix merged (PRs 708, 707).** Not report findings, so no box. The beta run for the PR 708 merge published an update over the air to the `beta` channel (runtime `a33c42de...`); not checked on a phone. The staging deploys for the PR 700 and PR 707 merges succeeded. The browser tests have not passed yet: the PR 700 merge run failed (49 tests), and the PR 707 merge run was still waiting.
- **1 Dec 2026: next wave, first merges (PRs 716, 717, admin PR 107).** 3 boxes ticked, covering 6 findings: B4, C7, F6 (chat sends at once, tap to retry, the live update carries the message; migrations 278 and 279 applied on staging), D1 and I6 (previews for shared profile links, and a Cloudflare Worker for task and profile previews), and the admin half of G2 (polling pauses in a hidden tab). Reviewed, checks green, merged. Not checked on a phone or in a browser. PR 718 (J2) is built and waits for PR 688; PR 720 (J1) is built and also waits for PR 688.
- **1 Dec 2026: web testing in Chrome (your ask: "complete everything testing in web").** Checked on the Cloudflare staging site (signed in) and on a local build of today's code plus PRs 688, 720 and 718: chat send, fail, retry and live receive (B4, C7); share previews for task and profile links on Cloudflare (D1); offer sheet and Earn Home take-home lines (I9, B10); Escape closes sheets (D6); focus ring (D8); failed My tasks list says so and Try again works; Wallet "Post a task" opens the new posting flow (A1); four of the five PR 702 bugs fixed on the web; Home calls and live-update calls for J2 and C6; first frame and screens on demand for J1; admin polling in a hidden tab (G2). The browser tests passed on the local build (72 size tests, 5 Plan B money tests and 25 more). Found and fixed: a task link whose read fails no longer says the task is gone (PR 721, merged and checked on staging). Found, not fixed: see "Found in web testing" and "Sentry" under Still open. Checks ticked: guest view and post-to-paid, Sentry, Inngest and EAS pages. 2 Dec: "Sign out on this device" checked (only this device signs out); the two-person test re-run passed and the browser tests passed on the PR 716 and PR 721 merges. Not done: Lighthouse (needs your OK), anything on the phone.

- **3 Dec 2026: unticked findings checked.** All 111 compared with the code on `redesigned-2.0`: 2 fixed, 6 need no change, 32 partly done, 69 open, 2 cannot be told from code. G7 ticked as no change needed. Nothing in the app was changed.

- **3 Dec 2026: signing up and posting.** A3 done (4 setup steps), A15 done ("Review and post"), A2 partly (guest finish asks only a username). Checks passed; the "Review and post" link was tried in a browser as a guest. The guest username-only finish passed a new browser test (local build, staging). Nothing was tried on a phone.

## What was analysed

| Area | What | How | Findings |
|---|---|---|---|
| A | First run and the Hire (poster) path | code | 21 |
| B | Earn (helper) path and shared screens | code | 22 |
| C | Speed and smoothness of the user app | code + built bundle | 19 |
| D | Desktop web, public pages, access | code | 20 |
| E | Admin app | code | 22 |
| F | Server code (Edge Functions, Inngest) | code | 19 |
| G | Database | live staging | 11 |
| H | Tools, delivery, running costs | code + GitHub run history | 20 |
| I | Attraction and growth | code + rival check | 18 |
| J | Live look at taskdrop.in | browser, desktop + phone width | 7 |

## The improvement list

Tick a box when the line is merged, and add `· Done <date> (PR n)`. Mark a line you approve with `· Approved <date>`.

### Line 1: put the safety nets back (about half a day) · Approved 30 Nov

- [x] H1: browser tests red since 21 Nov; `e2e/auth.setup.ts:232` matches two "Close" buttons · Done 1 Dec (PR 690). Red again since PR 692 merged: see "Still open"
- [x] H3: two-person test never installs its packages · Done 1 Dec (PR 690)
- [x] H2: block "Release to production" while either test is red · Done 1 Dec (PR 690)
- [x] H7: tag Sentry errors with the update id, not only the app version · Done 1 Dec (PR 690). Not yet seen in Sentry or on a phone: it needs the next phone update

### Line 2: money words and Wallet numbers (about half a day) · Approved 30 Nov

- [x] B1: Active job, Support and Account still say "wallet" and "withdraw" · Done 30 Nov (PR 682, 684)
- [x] I10: "How fees work" page still describes a wallet · Done 30 Nov (PR 682)
- [x] I4: Play text still says "withdraw" · Done 30 Nov (PR 682)
- [x] A1: Wallet and Promotions open the old posting form with made-up stats · Done 30 Nov (PR 682, 684)
- [x] J5: Wallet shows two different "held safely" amounts · Done 30 Nov (PR 682)
- [x] I8: Verified badge shows only on your own profile (PR 693, migration 296, 2 Dec)

### Line 3: wrong or missing messages (about one day) · Approved 30 Nov

- [x] A8: a failed offer list says "No offers yet" · Done 30 Nov (PR 680)
- [x] A9: a failed Orders list says "Nothing here yet" · Done 30 Nov (PR 680)
- [x] A7: payment screen goes quiet after two minutes; Pay stays tappable · Done 30 Nov (PR 680)
- [x] A10: approve screen can release money while the amount shows a dash · Done 30 Nov (PR 680)
- [x] B11: "Mark work done" is disabled with no stated reason · Done 30 Nov (PR 682)
- [x] I14: empty Find work feed gives no next step · Done 30 Nov (PR 680)
- [x] F4: a failed SMS still locks the person out for 60 seconds · Done 30 Nov (PR 680)

### Line 4: cheap speed wins (about one day, then measure on the phone) · Approved 30 Nov

- [x] C1: turn on inline requires so screens load when opened · Done 2 Dec (PR 688)
- [x] C3: 15 font files ship, 5 are used; do not block the app on fonts · Done 2 Dec (PR 688)
- [x] C4: two blank dark screens at start-up; hold the splash instead · Done 2 Dec (PR 688)
- [x] C5: warm the App Check token at launch · Done 2 Dec (PR 688)
- [x] C10: Home card memo defeated by inline functions · Done 2 Dec (PR 688)
- [x] C13: two screens redraw fully every second · Done 2 Dec (PR 688)
- [x] G4: cache `app-config` and call it once per start · Done 2 Dec (PR 688)
- [x] G2: admin money check re-reads the ledger about 190 times per call · Done 1 Dec (PR 694, admin PR 107). Admin polling now pauses while its tab is hidden. Checked 1 Dec in a browser on a local admin (test staff, 130 s hidden): the old code re-read at 71 s and 131 s, the new code made no timed read while hidden and one read on coming back; reads set off by a live event still run in a hidden tab, on purpose, so the tab-title count stays right

### Line 5: helper pay clarity (about one day) · Approved 30 Nov

- [x] I9: "You get ₹X after the 10% fee" on the offer sheet · Done 30 Nov (PR 686)
- [x] B10: the same on Earn cards · Done 30 Nov (PR 686)
- [x] B2: ask for payout details at the first offer, not only from Wallet · Done 30 Nov (PR 686)
- [x] B3: confirm before a one-tap offer is sent · Done 30 Nov (PR 686)

### Line 6: website front door (about one day) · Approved 30 Nov

- [x] D2: share-preview tags, icons, theme colour · Done 1 Dec (PR 692)
- [x] D3: sitemap and a production robots file · Done 1 Dec (PR 692). Sitemap and canonical links need `EXPO_PUBLIC_APP_URL`
- [x] D6: Escape closes sheets and pop-ups · Done 1 Dec (PR 692)
- [x] D8: visible focus ring for keyboard users · Done 1 Dec (PR 692)
- [x] D9: light-mode jade and coral text contrast · Done 1 Dec (PR 692)
- [x] D12: noindex on private screens in production · Done 1 Dec (PR 692)
- [x] I1: desktop landing says "people nearby" only; add remote · Done 1 Dec (PR 692)
- [x] I3: real Play title and short description · Done 1 Dec (PR 692). Text in `docs/PLAY_STORE.md` only; the Play Console was not touched
- [ ] J3: floating buttons cover content at phone width. Waiting for your design choice
- [x] J4: five strips above the post box on a phone · Done 1 Dec (PR 692)
- [x] D4: words on the landing page for crawlers and share previews · Done 1 Dec (PR 692)
- [x] D11: skip link, and focus follows the page after keyboard navigation · Done 1 Dec (PR 692)
- [x] D14: the tab shows the task or person name · Done 1 Dec (PR 692)
- [x] D17: no page slide when reduced motion is on · Done 1 Dec (PR 692)
- [x] D20: organisation data on the production Home page · Done 1 Dec (PR 692)

Not changed in PR 692: D7, D10, D13, D16, D18 and D19 (D19 needed nothing).

### Line 7: admin quick wins (about one day) · Approved 30 Nov

- [x] E5: "send and resolve" and "next request" in support · Done 30 Nov (admin PR 102)
- [x] E7: saved replies · Done 30 Nov (admin PR 102, PR 683)
- [x] E14: sticky table headers and CSV export · Done 30 Nov (admin PR 102)
- [x] E4: dashboard shows the same four counts twice · Done 30 Nov (admin PR 102)

### Line 8: bigger bets (each its own task, in this order) · Approved 30 Nov

- [x] J1 (with C2, D5): split the app into screens loaded on demand · Done 2 Dec (PR 720). Website only; first script 5.31 MB to about 4.1 MB, a CI size budget guards it
- [x] J2 (with C8, C6): Home in one or two server calls · Done 2 Dec (PR 718). New `homeFeed` and `listWithPosters` server operations, live on staging
- [x] B4 (with C7, F6): chat that sends instantly, with retry · Done 1 Dec (PR 716, migrations 278 and 279 on staging). Not checked on a phone or in a browser
- [x] A6: hire-and-pay as one confirm · Done 30 Nov (PR 680)
- [x] F1 (with F2): one Inngest run per push · Done 1 Dec (PR 699). Runs saved are estimated, not measured; no real push checked on a phone
- [x] G1: rewrite the three `tasks` read rules as one set-based rule (PR 695, migration 297, 2 Dec)
- [x] E1: admin search by phone or email · Done 30 Nov (admin PR 102, PR 683). Admin and Support roles only
- [x] D1 (with I6): a preview card for every shared task and profile link · Done 1 Dec (PR 711 task links on Vercel, PR 717 profile links and the Cloudflare Worker). Not checked with a real WhatsApp share

### Not yet in a line · Approved 30 Nov

- [ ] A2, A3, A5: lighter guest wall and shorter setup. A3 done and A2 partly done 3 Dec; A5 not built
- [x] B9: Earn Home "your jobs and next step" strip · Done 30 Nov (PR 686)
- [x] B8: search uses the shared filter set · Done 30 Nov (PR 686)
- [x] G7: move chat and notifications to Broadcast · No change needed, checked 3 Dec (the app already used private Broadcast)
- [x] F9, F10: cache place search and smart-search results · Done 3 Dec (PR 810; PR 700 earlier). Google place answers stay uncached on purpose (their terms)
- [x] E2, E10: dashboard totals worked out in the database · Done 1 Dec (PR 701, admin PR 106). The money page still reads the held-jobs list for its table; not opened in a browser against the new database functions
- [ ] E3: owner alerts by email or push, not only in an open admin tab
- [ ] E13: remove the old admin dashboard once v2 is released
- [ ] I13: new-job alerts for helpers before launch
- [ ] I12: surface Regulars, Saved and Streaks; "Book again?"
- [ ] H11, H19: run Edge Function tests in CI; one load test. H11 already runs in CI, no change needed (PR 690), but the live Razorpay webhook was only tested in SQL (PR 806, needs repository secret STAGING_RAZORPAY_WEBHOOK_SECRET); H19 done 3 Dec (PR 815)
- [ ] H4: finish the hosting move, delete the Vercel leftovers
- [ ] H12: tidy about 100 orphan worktree folders, 195 remote branches, 501 MB of APKs
- [ ] G10 (partly done 3 Dec, PR 807, migrations 318-320: job starts spread one per minute, fewer runs, one alert per stall; the stall itself needs a bigger database, G11, owner): find the stall behind ten failed timed-job runs this week. No fix in the repo: 10 of 9,534 scheduled database job runs in 7 days failed with "job startup timeout", on 27 and 29 Nov, when the staging database stalled for some seconds

### Later (new features, parked until after the freeze) · Approved 30 Nov

- L5: WhatsApp messages when push is off
- L3: fixed-price starter packs
- L6: cancellation policy page with a worked example
- L4: price-guide pages per kind of task
- L2: referral reward paid after a completed task
- [x] E6: bulk actions in the admin · Done 30 Nov (admin PR 102, PR 683). Done except assigning requests to staff, which needs a new field and is open
- D15: installable web app

## Checks still to run

- [x] Android phone: start-up time, smoothness, the map · Done 2 Dec (staging app with the speed stack: no crash, Home content in about 3 s, scrolling smooth; the keyboard was not checked)
- [x] Android phone: keyboard · Done 2 Dec (offer sheet, chat box and the post box: each rises above the keyboard, the field stays visible, the take-home line updates as you type)
- [ ] Website first-paint time with Lighthouse on a visible tab (bundle size is measured: one 5 MB script, 1.3 MB over the network; 4.37 MB with PR 720). 1 Dec: running Lighthouse was refused by the permission check (it downloads and runs a package), and Chrome gave no paint timings for the tab; needs your OK to run Lighthouse
- [x] Explore map at phone width on the real phone · Done 2 Dec (the map draws correctly with price pins and the "Top pay near you" panel; it only drew black in the test browser)
- [x] Guest view and one full post-to-paid run · Done 1 Dec. Guest: the first visit opens "How TaskDrop works" with the cookie choice, Terms loads, sign-in with the on-screen test code works (local build). Post to paid: the Plan B browser tests (post, offer, hire, pay in Razorpay test mode, proof, approve, release; both cancels; dispute) passed on the local build with the speed PRs. A guest opening a task link while the read fails was told "That task is not available": fixed in PR 721 (merged 1 Dec)
- [x] Sentry error rates, Inngest and EAS usage pages · Done 1 Dec. Sentry (7 days): see "Still open". Inngest: November hit the 50k Hobby limit around 16 Nov and stayed blocked to the month end; 1 Dec used 641 runs so far (about 900 a day, about 28k a month, under 50k). EAS (December): 4 Android builds, all on 1 Dec from the beta runs before PR 708; updates 0 monthly users so far

## How to keep this file current

1. When you approve a line, add `· Approved <date>` to its heading.
2. When a finding is merged, tick its box and add `· Done <date> (PR n)`.
3. Update the "Where it stands" counts and add one line to the progress log.
4. After a re-run of the review, add new findings under the right line and note the date in the log.
