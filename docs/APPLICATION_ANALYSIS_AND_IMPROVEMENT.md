# Application analysis and improvement

The one place that shows how far the whole-app review has got: what was analysed, what was found, what you have approved, and what is built. The proof for every line is in the report; this file only tracks progress.

- **Report (all 179 findings with proof):** `docs/audit/FULL_APP_REVIEW_2026-11-30.md`
- **Prompt (to run the review again):** `docs/FULL_APP_REVIEW_PROMPT.md`, start words "run the full app review"
- **Last updated:** 1 December 2026

## Where it stands

| | Count |
|---|---|
| Findings in the report | 179 |
| Lines in the order of work | 8 |
| Lines you have approved | 8 |
| Lines built | 3 (lines 3, 5 and 7) |
| Findings built | 26 (E6 except assigning) |
| Checks still to run | 5 |

**Approved 30 Nov:** you approved the whole improvement list: all 8 lines, "Not yet in a line" and "Later". The first wave is being built: 26 findings are merged so far. A box is ticked only when its finding is merged.

**Still open:**

- E6, assigning help requests to staff: needs a new field in the database.
- The "Unique" post flag cannot be set in the new posting flow: waiting for your design choice (where it goes, and which flag wins, since a post has only one: urgent, unique or emergency).
- Existing gap found while building, not fixed: City Hunt finds cannot be accepted under pay per task (the server refuses every accept, migration 227). The accept box now says so.
- F3 (slow pay path): only the double read of the admin switches is fixed (PR 696). Not done: checking the sign-in token locally, running the standing and rate checks side by side with the other reads, and caching the Plan B settings. F3 is not complete.
- G2, second idea: the admin money page still asks the server while its tab is hidden (admin app).
- Open low risk (reviewer note, older than PR 691): deleting an account does not lock the person's unlocked offers (bids), so a hire made at the same moment can leave money held for a deleted helper.

**Built, pull request open, not merged (no boxes ticked):**

- PR 692, website front door: D2, D3, D4, D6, D8, D9, D11, D12, D14, D17, D20, I1, I3 (text in the repo only; the Play Console was not touched) and J4. J3 is not changed: waiting for your design choice. The browser tests (e2e) were not run.
- PR 693, I8 (Verified badge for everyone): waiting for your choice of what "Verified" means (the PR uses "bank or UPI checked by the payment company") and your OK to send a beta update.
- PR 695, G1 (one read rule for tasks): waiting for your OK, because it replaces read rules, against the "only add" rule (AGENTS.md rule 2).
- PR 688, speed: phone test in progress.

**Note:** a merge that touches the app folder (`apps/mobile`, `packages` or the root package files) publishes an update to beta testers by itself, so such merges wait for your OK.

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

- [ ] H1: browser tests red since 21 Nov; `e2e/auth.setup.ts:232` matches two "Close" buttons
- [ ] H3: two-person test never installs its packages
- [ ] H2: block "Release to production" while either test is red
- [ ] H7: tag Sentry errors with the update id, not only the app version

### Line 2: money words and Wallet numbers (about half a day) · Approved 30 Nov

- [x] B1: Active job, Support and Account still say "wallet" and "withdraw" · Done 30 Nov (PR 682, 684)
- [x] I10: "How fees work" page still describes a wallet · Done 30 Nov (PR 682)
- [x] I4: Play text still says "withdraw" · Done 30 Nov (PR 682)
- [x] A1: Wallet and Promotions open the old posting form with made-up stats · Done 30 Nov (PR 682, 684)
- [x] J5: Wallet shows two different "held safely" amounts · Done 30 Nov (PR 682)
- [ ] I8: Verified badge shows only on your own profile

### Line 3: wrong or missing messages (about one day) · Approved 30 Nov

- [x] A8: a failed offer list says "No offers yet" · Done 30 Nov (PR 680)
- [x] A9: a failed Orders list says "Nothing here yet" · Done 30 Nov (PR 680)
- [x] A7: payment screen goes quiet after two minutes; Pay stays tappable · Done 30 Nov (PR 680)
- [x] A10: approve screen can release money while the amount shows a dash · Done 30 Nov (PR 680)
- [x] B11: "Mark work done" is disabled with no stated reason · Done 30 Nov (PR 682)
- [x] I14: empty Find work feed gives no next step · Done 30 Nov (PR 680)
- [x] F4: a failed SMS still locks the person out for 60 seconds · Done 30 Nov (PR 680)

### Line 4: cheap speed wins (about one day, then measure on the phone) · Approved 30 Nov

- [ ] C1: turn on inline requires so screens load when opened
- [ ] C3: 15 font files ship, 5 are used; do not block the app on fonts
- [ ] C4: two blank dark screens at start-up; hold the splash instead
- [ ] C5: warm the App Check token at launch
- [ ] C10: Home card memo defeated by inline functions
- [ ] C13: two screens redraw fully every second
- [ ] G4: cache `app-config` and call it once per start
- [x] G2: admin money check re-reads the ledger about 190 times per call · Done 1 Dec (PR 694). The page still asking while its tab is hidden (admin app) is not done

### Line 5: helper pay clarity (about one day) · Approved 30 Nov

- [x] I9: "You get ₹X after the 10% fee" on the offer sheet · Done 30 Nov (PR 686)
- [x] B10: the same on Earn cards · Done 30 Nov (PR 686)
- [x] B2: ask for payout details at the first offer, not only from Wallet · Done 30 Nov (PR 686)
- [x] B3: confirm before a one-tap offer is sent · Done 30 Nov (PR 686)

### Line 6: website front door (about one day) · Approved 30 Nov

- [ ] D2: share-preview tags, icons, theme colour
- [ ] D3: sitemap and a production robots file
- [ ] D6: Escape closes sheets and pop-ups
- [ ] D8: visible focus ring for keyboard users
- [ ] D9: light-mode jade and coral text contrast
- [ ] D12: noindex on private screens in production
- [ ] I1: desktop landing says "people nearby" only; add remote
- [ ] I3: real Play title and short description
- [ ] J3: floating buttons cover content at phone width
- [ ] J4: five strips above the post box on a phone

### Line 7: admin quick wins (about one day) · Approved 30 Nov

- [x] E5: "send and resolve" and "next request" in support · Done 30 Nov (admin PR 102)
- [x] E7: saved replies · Done 30 Nov (admin PR 102, PR 683)
- [x] E14: sticky table headers and CSV export · Done 30 Nov (admin PR 102)
- [x] E4: dashboard shows the same four counts twice · Done 30 Nov (admin PR 102)

### Line 8: bigger bets (each its own task, in this order) · Approved 30 Nov

- [ ] J1 (with C2, D5): split the app into screens loaded on demand
- [ ] J2 (with C8, C6): Home in one or two server calls
- [ ] B4 (with C7, F6): chat that sends instantly, with retry
- [x] A6: hire-and-pay as one confirm · Done 30 Nov (PR 680)
- [ ] F1 (with F2): one Inngest run per push
- [ ] G1: rewrite the three `tasks` read rules as one set-based rule
- [x] E1: admin search by phone or email · Done 30 Nov (admin PR 102, PR 683). Admin and Support roles only
- [ ] D1 (with I6): a preview card for every shared task and profile link

### Not yet in a line · Approved 30 Nov

- [ ] A2, A3, A5: lighter guest wall and shorter setup
- [x] B9: Earn Home "your jobs and next step" strip · Done 30 Nov (PR 686)
- [x] B8: search uses the shared filter set · Done 30 Nov (PR 686)
- [ ] G7: move chat and notifications to Broadcast
- [ ] F9, F10: cache place search and smart-search results
- [ ] E2, E10: dashboard totals worked out in the database
- [ ] E3: owner alerts by email or push, not only in an open admin tab
- [ ] E13: remove the old admin dashboard once v2 is released
- [ ] I13: new-job alerts for helpers before launch
- [ ] I12: surface Regulars, Saved and Streaks; "Book again?"
- [ ] H11, H19: run Edge Function tests in CI; one load test
- [ ] H4: finish the hosting move, delete the Vercel leftovers
- [ ] H12: tidy about 100 orphan worktree folders, 195 remote branches, 501 MB of APKs
- [ ] G10: find the stall behind ten failed timed-job runs this week

### Later (new features, parked until after the freeze) · Approved 30 Nov

- L5: WhatsApp messages when push is off
- L3: fixed-price starter packs
- L6: cancellation policy page with a worked example
- L4: price-guide pages per kind of task
- L2: referral reward paid after a completed task
- [x] E6: bulk actions in the admin · Done 30 Nov (admin PR 102, PR 683). Done except assigning requests to staff, which needs a new field and is open
- D15: installable web app

## Checks still to run

- [ ] Android phone: start-up time, smoothness, keyboard, the map (phone was not attached on 30 Nov)
- [ ] Website first-paint time with Lighthouse on a visible tab (bundle size is measured: one 5 MB script, 1.3 MB over the network)
- [ ] Explore map at phone width on the real phone (drew black in the test browser only)
- [ ] Guest view and one full post-to-paid run, clicked through live
- [ ] Sentry error rates, Inngest and EAS usage pages

## How to keep this file current

1. When you approve a line, add `· Approved <date>` to its heading.
2. When a finding is merged, tick its box and add `· Done <date> (PR n)`.
3. Update the "Where it stands" counts and add one line to the progress log.
4. After a re-run of the review, add new findings under the right line and note the date in the log.
