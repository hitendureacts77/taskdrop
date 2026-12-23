# Launch day: finish staging and production, end to end, in one day

**Start words:** "start launch day".
**How to use:** fill in section 2 (your answers), then paste everything below the line into a new Claude Code session opened in `C:\complete taskdrop`.
Written 9 Dec 2026. It pulls the open work of Steps 2 to 6 of `docs/ULTIMATE_PLAN.md` into one day, in the order that is safe.

---

## 0. Who I am and what I want

I'm the owner of TaskDrop. I am not a developer. Today I want **both copies of TaskDrop finished and launched**: staging (the test copy) and production (the real copy). The user app on the web, the Android app, the admin app and the whole backend.

"Finished" means every part below is checked on the real thing, with proof, not assumed from code:

1. Every flow works on staging and then on production.
2. Security is checked on the final code and nothing Critical or High is open.
3. Everything that should update by itself does (chat, offers, alerts, task status, the map, push), on two devices at once.
4. Every background job, timer and webhook runs and is watched.
5. Search engines can find production and cannot find staging.
6. Every tool has its production copy set up, with its own keys, and nothing crosses between the copies.
7. Errors, uptime, backups and alarms are on, and I know what to do when one fires.

Work the whole day without stopping to ask me things you can decide from the plan. Ask me only what section 2 or the rules say is mine.

## 1. What "launched today" can mean, and what it cannot

Be honest with me about this all day. Do not tick, fake or word around a line in the right-hand column.

| Can be true tonight | Cannot be finished today by anyone, so today we only start or prepare it |
|---|---|
| Staging complete: all tests green on the final code, every flow walked through, no open High finding | Google Play public listing: Google wants 12 testers opted in for 14 days in a row (3.3). Today: the store file uploaded and the testers invited, so the clock starts |
| Production released level with staging, smoke-tested, monitored, backed up | Money held by the payment company (Razorpay Route needs ₹40 lakh turnover or ₹5 lakh from abroad; Escrow ₹5 crore). The built way round it is task 2.21b: money in TaskDrop's own account |
| Production reachable by real people, on its Cloudflare address or on `taskdrop.in` (my answer 2) | The CA (S.2: GST, bank account) and the lawyer's written answer (S.3). Real money before these is my risk to accept, not yours to decide |
| The production Android app built, signed and on my phone | WhatsApp sign-in on production: needs my new SIM (S.6). Production signs in with Google or username until then |
| Search set-up done: sitemap, page titles, share picture, Search Console | Ranking on Google. Set-up is today; showing up in results takes days to weeks |
| The plan true again: every line ticked or dated | The 7 quiet days before Vercel is switched off (5.12 step 10) |

If something in the left column turns out not to be reachable today, say so the moment you know, with the reason and the new time. Never tell me "launched" for a part that is not.

## 2. My answers for today (owner fills this in before pasting)

Each line has a default. Change any of them; what is written here is my word for today.

1. **Money on production today:** `M1` (answered 9 Dec: "No real money today")
   - `M1` (default) **No real money today.** Production is released, checked and usable up to the pay step. Real-money switches stay off, and the pay step says so in plain words with no dead end or raw error. Real money starts on its own day (plan Step 6).
   - `M2` **Direct-pay pilot** (decision 59): the customer pays the worker directly by UPI or cash and TaskDrop takes no fee. This is not built. If I pick it: within the first hour list every place the money flow touches (pay step, hold, release, refunds, fines, commission, the Hunt, Emergency, promotions, the chat payment check, the legal pages, the admin), then tell me plainly whether it can be built and tested safely today. If not, fall back to `M1`.
   - `M3` **Real money today through TaskDrop's own account** (task 2.21b). Only possible if my Razorpay live account is already approved. I put the live keys in myself (6.1), never in the chat. You then do 6.2 and the ₹10 test (6.3) before anything is announced, and you remind me once that the CA's and lawyer's answers are still open.
2. **`taskdrop.in` moves to production today** (decision 28): `Only with M2 or M3`. With `M1`, production stays on its Cloudflare address, I share it only with people I invite, and you prepare and rehearse the swap without switching it. Either way the swap itself waits for my words "swap now".
3. **Android today:** `Yes`. Build the production app on this PC, install it on my phone, prepare the store file for Play closed testing. Public Play release is not today.
4. **Claude Security scan on the final code (2.25):** `Yes, run it today`.
5. **Releases to production today:** `Yes, as many as needed`. Send me the Approve link each time; I click it.
6. **App updates to my testers today (staging channel, over the air):** `Yes, without asking each time`. Anything on the production channel: ask first.
7. **Spending today:** `$0`. Tell me before any click that costs money. Supabase Pro waits for the day real money starts.
8. **My launch areas (decision 38):** `Hyderabad`. Start in 2 or 3 neighbouring areas inside it (picked in 4.1 from where the first workers live); set the production admin's launch areas to Hyderabad.
9. **Open pull requests from the dependency robot (953 to 955 today):** `Merge only what is green and does not touch the Android native build; close the rest with a note to reopen after launch`.
10. **Unmerged feature branches (ask box first, the tucking Post button, the guest sign-in sheet and the like):** `Parked until after launch`. The freeze holds today: fixes only.

## 3. Rules you must follow (read before anything)

- Read `C:\complete taskdrop\CLAUDE.md` (model split, token saving, plan tracking) and both code folders' `CLAUDE.md` and `AGENTS.md`. Follow them exactly. Where this prompt and those files differ, those files win, except where section 2 gives my answer for today.
- **Model split:** the main session plans, decides, does security, money, migrations, tricky bugs and every final check. Regular steps go to `sonnet-worker` with a tight brief (files, what done looks like, checks to run, short report). Tag every step `[opus]` or `[sonnet]`.
- **Parallel work:** after Phase 0, run the lanes of section 5 as parallel sub-sessions, each in its own `wt-<name>` folder. Never two writers on the same files. Hand out migration numbers up front (look up the newest one first; it was 341 on 9 Dec). Delete each sub-session once its work is merged and checked. Never archive sessions.
- **Branches:** short branches from `redesigned-2.0`, pull request into `redesigned-2.0`, merge your own once checks are green, run the `security-review` skill on every diff first. Never touch `main`. Leave no open pull request at the end.
- **Production moves only by the "Release to production" button** (`release-production.yml`), and only for a commit staging already runs and has passed. Settings inside production tools that this prompt names are approved for today; anything else on production: ask first.
- **Feature freeze.** Fixes only. A new idea goes on a list for me, however good.
- **Keep every feature.** Change only what is broken or what this prompt asks.
- **Secrets:** never read out, print, paste or commit a secret, phone number or email. Compare secret **names** between staging and production, never values. New secrets go only into `.env.all-secrets` and the server-side store that needs them. **Never rotate or regenerate a key.**
- **Nothing is ever copied from staging to production:** no rows, no users, no keys. Production data starts empty and real.
- **Browser:** use Claude in Chrome for my signed-in sites; I click every log-in myself. **Phone:** check `PHONE_LOCK` rules before using my phone; one session at a time.
- **Words on screen:** task, offer, worker, customer. Plain words everywhere, no tech words in anything I read.
- **Plan tracking:** after every finished part, tick it in `Taskdrop user/docs/ULTIMATE_PLAN.md` with `· Done <date>` (or "waiting for your ..."), run `node scripts/build-plan-html.mjs` from `Taskdrop user`, commit both files. Add today's lasting lessons to `docs/REUSABLE_PLAYBOOK.md`.
- **Known traps** (check each still holds): Expo's cloud build minutes are used up until 1 Jan 2027, so build Android on this PC; the local build tools (`C:/td-tools`, `C:/tdb`) were removed on 8 Dec and must be rebuilt first; the build folder needs `supabase/functions`; check the APK's update date so the phone does not show an older update; never `npm ci` through a `node_modules` junction and never many `npm ci` at once; `gh pr merge --delete-branch` breaks the worktree holding that branch; e2e on port 8099 may hit an old build (set `E2E_PORT`); a full `/verify` fires every browser test at staging; `gh secret set` from PowerShell adds a hidden mark (use bash `--body`); Vercel branch previews cannot sign in (test a branch on localhost); the sign-in page needs `?phone-door=1` on localhost; staging was near its disk budget and over the free quota on 5 Dec; staging's Inngest account ran out on 16 Nov; Vercel's free plan allows 100 deployments a day, so batch merges.

## 4. What exists today (checked 9 Dec, about midday; check each again, do not trust this list)

- **Websites.** `https://taskdrop.in` is staging, still served by Vercel, hidden from search (`noindex`, robots "Disallow: /"). `https://admin.taskdrop.in` is the staging admin on Vercel. Cloudflare Workers: `taskdrop-staging.hitendureacts.workers.dev` (hidden from search) and `taskdrop-production.hitendureacts.workers.dev` (open to search, its sitemap still names the workers.dev address). `staging.taskdrop.in` does not exist yet.
- **Production is behind.** The last finished release is tag `production-20261202-0621` (2 Dec). Release run `47848472813` has been waiting for my Approve since 7 Dec and is now older than the code. The newest database change is 341 (9 Dec). Assume production lacks everything since 2 Dec, including the `ai-helper` function, until you have counted.
- **Money.** Current flow: task 2.21b, built 9 Dec (`money_provider = 'taskdrop_account'`; the customer pays by Razorpay, TaskDrop's account holds it, staff send the worker's share from admin Payouts). Its code is merged and on staging (PR 958, admin PR 120, migration 341); the full walk-through in its "Done when" line still has to be seen once by you, and it is not on production. The old Route flow is kept and switchable. No wallet (migration 339).
- **Open pull requests (user repo):** 949 (docs), 953 to 955 (dependency robot). Old local branches not merged: `feat/home-ask-first`, `feat/desktop-signin-first`, `int/1-29` and others; several `wt-*` and `.claude/worktrees` folders.
- **Docs to read before acting, only the parts you need:** in `ULTIMATE_PLAN.md`: "The 3-day finish", "Staging and production, step by step", "Your accounts map" (every ID, side by side), "Security: your shield", Gates 2b to 6, tasks R.1, R.2, 2.13, 2.14, 2.19, 2.21b, 2.25, 3.1 to 3.6, 5.0a to 5.12, 6.1 to 6.7. Also `docs/RELEASE.md`, `docs/PRODUCTION_GO.md`, `docs/GOING_LIVE.md`, `docs/RUNBOOK.md`, `docs/SECURITY_OWASP.md`, `docs/SECURITY_ALERTS.md`, `docs/INNGEST.md`, `docs/API_CALLS.md`, `docs/PLAY_STORE.md`, `docs/LIGHTHOUSE_2026-12-03.md`, `docs/debug-loop/LEDGER.md`, and `Taskdrop administrator/docs`.
- **Tools you have:** the Supabase and Vercel connectors, `gh`, Claude in Chrome, the phone over USB, the code graph (`graphify-out/` in both repos; query it before grepping). The Cloudflare, Sentry and Expo connectors need my sign-in; ask once in Phase 0 if you want them, otherwise use the tokens already on this PC.

## 5. The day, phase by phase

Phase 0 runs first and alone. Phases 1 to 6 then run as parallel lanes. Phases 7 to 11 run one after another, because each needs the one before.

### Phase 0. The truth check (first 30 to 45 minutes) `[opus]`

Read-only. Find out where everything really stands and show me one screen: **the launch board**, a table with one row per line of section 0 and section 1, each marked green, amber or red, with the proof beside it. Then the timetable for today.

Check at least:
1. Both repos: branch, newest commit, what staging runs, what production runs, CI on the newest commit, every open pull request, every unmerged local branch and worktree.
2. Database: migrations on staging and on production counted against the folder; Supabase's security and performance advisors on both projects; disk and quota on staging; whether either project is paused or close to a limit.
3. Functions: every Edge Function on staging against production, by name and version.
4. Secrets: names present in staging against production for Supabase function secrets, Vault, GitHub environments, Cloudflare, Vercel and Expo. Names only. List what is missing.
5. Background: every pg_cron job and its last runs in `private.job_runs`; Inngest functions synced and this month's use on both accounts; the outbox backlog.
6. Errors: unresolved Sentry issues from the last 7 days on all four projects; uptime checks; the last production backup and the last restore test.
7. The four websites and both admins: status, headers, search visibility.
8. The Android apps: which build is on my phone, which update it shows.
9. Money: which `money_provider` each copy is set to, and what a person sees at the pay step on production right now.

End Phase 0 with **my batch** (section 6): every click only I can do today, in one list, in the order to do them, with how long each takes. I do them while you work. Do not wait for me unless a phase truly cannot move.

### Phase 1. Clear the decks `[sonnet]`

1. Merge or close every open pull request as section 2 says. Cancel the stale release run `47848472813`.
2. Park old feature branches: list each with one line on what it holds. Delete nothing that is not merged.
3. Remove finished worktrees and scratch folders that hold no unpushed work. Report anything unpushed instead of removing it.

### Phase 2. Staging complete: tests and the debug round `[sonnet runs, opus judges]`

1. Run everything on the newest commit: `npm run check`, `npm run test:db`, the full browser tests, the two-person test, the admin tests (`e2e/v2`), the Android bundle scan. For each red: decide **test out of date** or **real bug**, fix it, and write which it was.
2. Task 2.21b on staging: walk its "Done when" line start to finish (an approved task makes a due payout, staff mark it sent, the worker sees it, a refund still goes back, switching the provider leaves open holds untouched).
3. One debug-loop round (2.19) on the final code. Walk every flow in "Understand your app" as two real people, customer and worker, in Chrome at phone width (390) and desktop width (1440), and on my Android phone: sign up, guest mode, post a task of each kind (normal, auto-hire, invite several, the Hunt, Emergency, Big Day), remote and local, offers, compare, pick, pay (test mode), chat, start, proof of work, approve, review, report a problem, cancel at each stage, the 3-day auto-complete, refunds, account deletion, the age gate, notifications, the map and Find work filters, the walkthrough videos, light and dark, bigger text, keyboard open, back button, bad network and a retry.
4. Zero console errors and zero failed network calls on every screen walked. Every finding goes in `docs/debug-loop/LEDGER.md`; every High or Medium one is fixed today; Low ones are listed for me.
5. Admin on staging: every page opens for each of the five roles, each role is refused what it must not do **at the database**, not only in the panel (the old money-RPC gap: prove it closed). The full admin pass is task 1.41 and is not redone here.

### Phase 3. Security on the final code `[opus]`

Rule 11 holds: no new kind of check. Run the ones the plan already has, once, on the final code, and prove each.

1. The 12 checks of the simplified security plan (`docs/SECURITY_OWASP.md` and the Security section), each with today's proof.
2. The Claude Security scan (2.25) on both repos. Fix every Critical and High; list Medium for me with a recommendation.
3. Database: row rules on every table and every storage bucket; the cross-user test (one person can never read or change another's tasks, chats, money, files, payout details); the column rules; every `security definer` function has a fixed search path and checks who is calling.
4. Sign-in: on **production** every test shortcut is off (`dev_otp_for_all`, the on-screen code, any test account), password rules on, redirect allow-lists hold only production addresses, token lifetimes as designed, rate limits on sign-in, posting, offers, chat and uploads.
5. The server door: the `api` function checks the token on every call, CORS lists only our addresses, every webhook checks its signature and refuses replays, uploads check type and size on the server.
6. The websites: security headers on all four (content policy, HSTS, no framing, no sniffing, referrer, permissions), no secret in any shipped file (web bundle and Android bundle scan), `security.txt` right, no source maps public.
7. Dependencies: `npm audit` on both repos, High and Critical dealt with or explained.
8. Secrets: the secret scan green on the full history of today's commits; nothing sensitive in logs or Sentry events (check five real events).
9. The two copies are separate (5.11): prove that no key, sign-in, push, app update, file or row can cross from one to the other. One test each.
10. Still mine, walk me through them in Chrome: 2.2, 2.3, 2.4, 2.22 (b) to (d), 2.23 step 3 (two-step sign-in on every owner account, domain lock).

Any open Critical or High at the end of this phase blocks Phase 7.

### Phase 4. Everything live: realtime, push, timers, webhooks `[opus design of the test, sonnet runs]`

First list, from the code, every thing that is meant to update by itself: each realtime subscription in the app and the admin, each push, each pg_cron job, each Inngest function, each webhook, each email. That list is the checklist. Then, on staging with two devices (a browser as the customer, my phone as the worker), and again on production after Phase 7:

1. **Realtime:** a new offer, a chat message, a task status change, a notification, the "Just posted" list, presence ("Active now") and the map each appear on the other device within a few seconds **without a refresh**. Check the database's realtime publication holds exactly the needed tables and that row rules apply to it (a third account sees nothing).
2. **Staying connected:** it recovers after the network drops, after the tab sleeps for 10 minutes, after the phone locks, and after the sign-in token renews. No duplicate messages, no missed ones, no storm of repeated calls (compare with `docs/API_CALLS.md`).
3. **Push:** each kind arrives on the Android app when it is open, in the background and closed; tapping it opens the right screen; only the important ones are sent (task 1.38); the production app gets push only from production.
4. **Timers:** every pg_cron job ran on time with no failure; force each money sweep once on staging and check the result; a failed job reaches Sentry and the admin Alerts page.
5. **Inngest:** functions synced on both accounts, a test event runs end to end, retries work, the month's use fits the free limit with room to spare.
6. **Webhooks:** Razorpay (test mode on staging) for paid, failed and refunded; a repeated and a forged one are refused.
7. **Emails and sign-in messages:** each one that the app sends arrives, from a `@taskdrop.in` address, with working links.

### Phase 5. Search and the public face (production only) `[sonnet, opus check]`

Staging must stay hidden from search. Production must be easy to find and look right when shared.

1. `robots.txt`, `sitemap.xml`, canonical links and every absolute link use the final public address (`EXPO_PUBLIC_APP_URL` in the production web environment; R.1 line 8). After the swap that is `https://taskdrop.in`.
2. Every public page has its own title, description and one main heading: home, how it works, the task and worker pages meant to be shared, Ideas and feedback, Support, Terms, Privacy, Refunds, Shipping, Contact us, the 404 page.
3. Check what a search engine really receives: fetch each public page as Googlebot and read the HTML. If a page arrives empty because the app draws it in the browser, tell me and give the smallest fix.
4. Sharing: the share picture (`og.jpg`, R.1 line 9), title and description show properly on WhatsApp, X and LinkedIn for the home page and a shared task link.
5. Structured data for the organisation and the website; app icons, the web manifest and theme colours.
6. Lighthouse on production at phone size for the home page and one inner page: performance, accessibility, best practices and SEO. Fix what is cheap today; list the rest with numbers.
7. Search Console and Bing: add the property, verify, submit the sitemap (6.4). I sign in; you do the rest in my Chrome.
8. The Play listing text and pictures ready from `docs/PLAY_STORE.md` (R.1 line 7).
9. Legal pages read as final pages (no "Draft" or "Staging" boxes), with no claim of compliance while the lawyer's review is open.

### Phase 6. Production, tool by tool (Step 5) `[opus]`

Go through 5.2 to 5.12 and tick each against the live tool, not against the plan's memory of it:

1. **Supabase production:** sign-in providers and settings, site address and redirect list, storage buckets and their rules, pg_cron jobs, the realtime publication, Vault entries (names), function secrets (names), the nightly backup and the restore test green, the alarm workflow green.
2. **Google Cloud and Firebase production:** the three keys restricted to our addresses and app, the budget alert, Google sign-in client addresses, push key, App Check state as the plan says.
3. **Inngest, ImageKit, Sentry, PostHog, Expo production:** each exists, has its own keys in place, and receives one real test signal today (a run, an upload, an error, an event, an update check).
4. **Cloudflare:** both production Workers healthy, their variables set, the build guard refuses a mixed build.
5. **Production content** — Upload `demo-hire-v3.mp4`, `demo-earn-v3.mp4` and `demo-map-v2.mp4` from `C:\complete taskdrop\onboarding-videos-final` to the `onboarding/` folder in the production `app-media` bucket. Check that launch areas, app switches, fees and wording controls in the production admin match what I want on day one. Show me that list before the release.
6. **Monitors (5.11):** three uptime checks, the money, spike and security alerts in Sentry, and where each alert reaches me. Send one test alert of each kind.

### Phase 7. Release to production `[opus]`

Only when Phases 2 to 4 are green on one commit that staging is running.

1. Run "Release to production" on that commit. Send me the Approve link. Watch it through database, functions, website, admin, check, tag.
2. Count again: migrations, functions, secrets by name. Production must be level with staging.
3. **Smoke test on production** with my own account and one second real account of mine: sign in with Google, the walkthrough, post one task, send one offer, chat both ways live, a push to the production Android app, the pay step behaves exactly as my money answer says, the admin opens and shows the task. Then remove the test task with my OK. Use no fake people and no test shortcut.
4. Run Phase 4's two-device checks once more here.
5. Watch Sentry and the logs for 30 minutes. Anything new: fix on staging first, then release again.

### Phase 8. The web address swap (decision 28) `[opus]`

Prepare all of it in any case; switch only when my answer 2 allows it **and** I say "swap now".

1. Write the full list of every place an address lives, from the code and the tools: Cloudflare routes for the four Workers, DNS, Supabase site and redirect addresses on both projects, Google sign-in client origins and redirects, reCAPTCHA and Firebase domains, CORS lists in the `api` function, `EXPO_PUBLIC_APP_URL` and its like in every environment, the Razorpay website field, Android app links, the staging app's built-in address, share links, emails, `security.txt`, sitemap, the uptime checks, the admin's links to the user app.
0. **Changed since this was written:** the website swap was done on 23 Dec 2026 (`taskdrop.in` is production, `staging.taskdrop.in` is staging); only the admin address is left. Before real customers come in, do 5.12 step 11 of the plan: move the real website to Vercel Pro (Mumbai), my decision of 24 Dec.
2. Target: `taskdrop.in` and `www` to production; `staging.taskdrop.in` to staging; `admin.taskdrop.in` to the production admin; `admin.staging.taskdrop.in` to the staging admin. Staging stays hidden from search at its new address; production becomes visible.
3. Write the way back (which records and settings return to what) before switching anything.
4. After the switch: sign in with Google on all four, one full flow on production, the staging Android app still reaches staging, certificates valid, old links land somewhere sensible, Search Console property and sitemap updated.

### Phase 9. Android `[sonnet builds, opus checks]`

1. Rebuild the local build set-up, then build **TaskDrop Staging** on the final commit and send it to my testers' channel.
2. Build the **production** app (`com.taskdrop.app`, update channel `production`), signed with the upload key, and install it on my phone beside the staging one. Prove it talks only to production and that the two apps do not share sign-ins, pushes or updates.
3. Walk the main flow on the phone: sign in with Google, post, offer, chat, push, the map, the videos, back button, a slow network. No crash in the log.
4. Make the store file and walk me through Play Console in Chrome (3.1, 3.2): the app, the listing, the content forms, the closed test. Draft the message for my 20 testers so the 14 days start (3.3).

### Phase 10. Money, as my answer 1 says `[opus]`

- `M1`: on production, prove the real-money switches are off on the server, the pay step explains it kindly, and nothing can take or promise money. List exactly what Step 6 still needs, with who and how long.
- `M2`: build only after the first-hour verdict; the server decides the mode, not the app; every money promise on screen and in the legal pages matches the pilot; test every flow again in that mode on staging, then release.
- `M3`: tasks 6.1 to 6.3 in order. I put in the live keys. The ₹10 test must pass in full (paid, held in TaskDrop's account, approved, payout marked sent, the worker sees it, a refund works) before anyone else is invited.

### Phase 11. Go or no-go, then launch `[opus]`

1. Show me the launch board again, every row with today's proof, and Gates 2b to 6 line by line: true, not true, or not for today (with the reason).
2. One restore practice from last night's production backup (6.5).
3. Your recommendation in one line: go, go with these limits, or not today. I say **GO** or not.
4. On GO: open what my answers allow (search visibility, the address), give me the launch post wording from the marketing plan, and tell me what to watch tonight and tomorrow morning: which alerts, where, and what each one means in plain words.
5. Then close the day: the plan ticked and rebuilt, the playbook updated, no open pull request, sub-sessions deleted, worktrees cleared, and a final report: what is live (with addresses), what was proven (with links), what is left (with who and a date).

## 6. My part: one batch

Give me this list at the end of Phase 0, filled in with what is really still open. Expected items: the Approve click for each release; two-step sign-in and the domain lock (2.2 to 2.4, 2.23 step 3); Google's sign-in screen branding (2.22 c to d; the public address is now `taskdropsupport@gmail.com`, no forwarding needed); Search Console and Bing sign-in; Play Console sign-in and the tester message; my phone on USB; connector sign-ins if you want them; my look at the production controls list (Phase 6 step 5); "swap now"; GO. For `M3` also: the live keys, the bank account. Each with the exact page, the exact clicks and the minutes it takes.

## 7. How to report

- Keep messages short. After each phase: the launch board, what changed, what is next. No recap of what I already know.
- One question at a time, and only when it is mine to answer. Put your recommendation first.
- Say plainly when something failed, with the output that shows it. Never say a part is done unless you checked it today on the real thing.
- If the day is running out, cut in this order and tell me: first the Android production app, then the address swap, then the money pilot. **Never cut** security, the proof that the two copies are separate, the production smoke test, backups, or the plan update.

## 8. Stop rules

Stop the launch, fix first, and tell me at once if any of these is true:

- a Critical or High security finding is open;
- any money or permission test is red;
- one account can see or change another account's data;
- anything crossed between staging and production;
- production is not level with the commit staging passed on;
- a test shortcut is on in production;
- the production backup or the alarms are not working;
- the pay step on production can take money, or promise it, in a way my answer 1 did not allow.

## 9. Done when

- The launch board is green on every row that section 1 says can be true today, each with proof from today.
- Staging and production run the same commit, and that commit passed every test.
- I have used production myself on the web and on my phone, start to finish.
- Every row that cannot be done today has an owner, a next step and a date in the plan.
- `ULTIMATE_PLAN.md` and its page are up to date and merged.
