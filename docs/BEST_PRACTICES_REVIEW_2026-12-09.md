# Best-practices review, 9 Dec 2026

**In plain words:** you asked if TaskDrop follows the best practices and what to change to make it the best app it can be. Short answer: **yes, the base is strong, and the money and security parts are better than most apps at launch.** There is one bug to fix today (staff cannot open the Payouts page), one rule to decide on (Google place search on our own map), and a short list of dated things coming from the tools themselves.

**How this was done.** Read-only: no code, setting, staging or production was changed. Eight workers read the code and the tools' official pages; the main session checked the live sites, the Supabase advisor on staging and every claim that looked surprising. Every tool fact was read on its official page on **9 Dec 2026**; the link is in the row and the full list is in section 6. Earlier reviews are not repeated; an old finding that is still open and matters gets one line in section 3.

**How to read a row.** Size: S = under 1 hour, M = half a day, L = more than a day. Risk is the risk of making the change. "When" is one of: before launch (a fix), after launch, only when a number says so.

---

## 1. One-page answer

### Each tool: Keep, Change or Watch

| Tool | Verdict | Why, in one line |
|---|---|---|
| Expo and React Native | **Keep** | On SDK 58, the current stable one (SDK 59 is test-only). Only small patch updates are behind. |
| Next.js (admin) | **Keep, one dated change** | Next.js has said a security release comes on **15 Dec 2026** and the fix will be on the 16.5 line. Admin is on 16.4. Update that day. |
| Supabase | **Keep, Watch** | Row rules, gateway and money tables are done right. Watch: the old `anon` and `service_role` keys are being retired "in early 2027", and production is on the free plan (no backups by Supabase; already decided: Pro on money day). |
| Inngest and pg_cron | **Keep** | Jobs are locked, logged and sent twice with de-duplication. The free plan pauses at 50,000 runs a month; it does not bill. |
| Cloudflare Workers | **Keep** | Static files are free and unlimited. One change at the domain swap: turn off the `workers.dev` address. |
| Vercel | **Change (already decided)** | Hobby is for "personal or non-commercial use". The staging site and both admins are still there (old finding H4). |
| ImageKit | **Keep, Watch** | The free plan fits. Their terms forbid a second account opened to get round plan limits; production uses a second account. Ask them. |
| Sentry | **Keep** | Good privacy set-up. Use the free uptime monitor and cron monitor the plan already includes. |
| PostHog | **Watch** | The account exists but the app sends nothing to it. Wire it after launch or stop counting it as a tool. |
| MapLibre and OpenFreeMap | **Keep, Watch** | Free and allowed for business use, but OpenFreeMap promises no uptime. Keep a second map style ready. |
| Google sign-in | **Keep** | Works through your own domain. |
| Google place search | **Change (decide before launch)** | Google's terms say Places results must not be used with a non-Google map. Ours is a MapLibre map. |
| Razorpay | **Keep** | Webhooks are checked on the exact bytes, repeats are stopped, amounts are whole paise. Textbook. |
| Loops | **Keep** | The free plan (1,000 contacts) is enough. Email sequences stay after launch. |
| GitHub Actions | **Keep, small changes** | Every action is pinned, least rights, release guard. But GitHub's timer is not a monitor, and Dependabot alerts are off. |
| npm and Turborepo | **Keep** | Do not move to pnpm without a number. Raise the Node floor from 20 (end of life) to 22. |

### Top 10 changes, in order of gain

1. **Fix the admin Payouts page (today). · Done 9 Dec 2026** (admin PR 129; checked live at 7:17 pm: `admin.taskdrop.in/payouts` no longer goes to Money). The menu has Payouts, but an old rule sends `/payouts` to Money, so staff cannot open it. Under Plan B that is the page used to pay workers. Row B1.
2. **Decide on Google place search before launch.** Safest: use the OpenStreetMap search on production until Google or a lawyer confirms. The switch already exists. Row B2.
3. **Update admin to the patched Next.js on 15 Dec.** Eight high-severity fixes are announced for that day. Row A27.
4. **Make a night alert reach your phone** (old finding E3). Sentry's free uptime and cron monitors plus UptimeRobot. GitHub's timer ran the "every 15 minutes" check only 15 times in 5 days. Row A34.
5. **Plan the Supabase key change for January 2027.** Supabase is retiring the old keys. This is forced by them; it is not a rotation you chose. Needs your OK and a staging test first. Row A18.
6. **One clean Android build before the first Play upload:** target Android 16 (API 36), the 16 KB page-size check, and "open links in the app" (App Links) together. Row A2.
7. **Make the first web load lighter.** The first script is about 646 KB compressed; the page froze the browser tab for over 5 seconds for me (old Lighthouse finding, still open). Row A1.
8. **Launch-day tidy-ups:** fix the rollback steps in RELEASE.md (they name Vercel, production is on Cloudflare), switch on Dependabot alerts, get the "Production safety alarm" green, change "Helpers" to "Workers" in the search description. Rows B3 to B6.
9. **Small screen fixes:** the desktop Home map traps the mouse wheel, some buttons are under the 44 to 48 px touch size, typing in the Home box is lost when the Post page opens, no "You are offline" bar. Rows A3 to A6.
10. **Supply-chain hardening:** Node 22 floor, pin the Supabase CLI, npm's new "no install scripts" and "wait N days for new packages" settings, admin action pins. Rows A22, A33, A37, A38.

---

## 2. Every suggestion as a row

### Before launch (a fix)

| ID | What to change | Why it matters | Proof and source | Size | Risk |
|---|---|---|---|---|---|
| B1 | Admin: remove the `/payouts` → `/money` redirect (both lines) | Staff cannot open Payouts, so workers cannot be paid by hand under Plan B | Admin `next.config.mjs:11-12`; the page exists at `src/app/(dashboard)/payouts/page.tsx`; the menu links it at `src/components/v2/nav.ts:32`. Live: `admin.taskdrop.in/payouts` answers 307 to `/money` (checked three times on 9 Dec; still on admin `redesigned-2.0` head `299fd4c`). **Done 9 Dec 2026:** admin PR 129 (commit `494d273`) removed the redirect of `/payouts` itself; only old detail links (`/payouts/<id>`) now land on the list. Checked live signed out at 7:17 pm: `/payouts` asks for sign-in like every other page, and `/payouts/abc` goes to `/payouts`. The signed-in page was covered by that pull request's own admin tests, not seen again here | S | Low |
| B2 | Decide the place-search source for production. Safest: OpenStreetMap only (the switch is in `supabase/functions/places-search/index.ts:142`). Whatever you choose, also set a daily cap on the Places API in Google Cloud (a budget alert does not stop use) | Breaking Google's terms can get the key cut off, on the screen where people pick their place | Google Maps Platform Service Specific Terms, last modified 24 Nov 2026, section 15.2: "Customer must not use Google Maps Content from the Places API in conjunction with a non-Google map". https://cloud.google.com/maps-platform/terms/maps-service-terms. The app shows "Results from Google Maps." (`apps/mobile/src/components/LocationSheet.tsx:607`) beside a MapLibre map. I am not a lawyer; this is the plain reading. Quota advice: https://developers.google.com/maps/api-security-best-practices | S (switch) | Low; OpenStreetMap results are a little weaker |
| B3 | `docs/RELEASE.md` line 78: the production website undo is Cloudflare (dashboard → Workers → taskdrop-production → Deployments → Rollback, or `npx wrangler rollback`), not Vercel Instant Rollback | On a bad release night the written steps would not work | `docs/RELEASE.md:78`; the release workflow sends the site to the Cloudflare Worker `taskdrop-production` | S | None (doc) |
| B4 | Switch on Dependabot alerts and security updates in both repos (GitHub → Settings → Security) | You get told the day a package you use has a known hole. Free | GitHub answers "Dependabot alerts are disabled for this repository" for both repos. https://docs.github.com/en/code-security/getting-started/github-security-features | S | None |
| B5 | After the release, check that "Production safety alarm" turns green | It has been red on every run since at least 4 Dec (`app-media` and `whatsapp-webhook` missing on production), so a real alarm would be lost in the noise | GitHub Actions run log: `FUNCTION_MISSING_app-media`, `FUNCTION_MISSING_whatsapp-webhook`; the newest 14 runs all failed | S | None |
| B6 | Change "Helpers send offers" to "Workers send offers" in the page description | Wording rule; it is the line Google shows | `apps/mobile/scripts/web-route-pages.mjs:39` | S | None |
| B7 | At the domain swap: set `"workers_dev": false` for production, and make sure sitemap, robots and share tags name `taskdrop.in` | Today the production `workers.dev` address is open to search and its sitemap names itself, so Google could list the wrong address | Production `robots.txt` says `Allow: /` and `Sitemap: https://taskdrop-production.hitendureacts.workers.dev/sitemap.xml` (seen 9 Dec). Cloudflare: "It's recommended to run production Workers on a Workers route or custom domain, rather than on your workers.dev". https://developers.cloudflare.com/workers/configuration/routing/workers-dev/ | S | Low |
| B8 | After the release, check `/refunds`, `/shipping` and `/contact-us` open on production | Razorpay asks for these pages before live payments | All three answer 404 on the production address (seen 9 Dec; the last release was 2 Dec). Staging has them. https://razorpay.com/docs/payments/dashboard/account-settings/business-website-details/ | S | None |

### After launch

**The app and its screens**

| ID | What to change | Why it matters | Proof and source | Size | Risk |
|---|---|---|---|---|---|
| A1 | Lighter first web load: open the 15 screens that still load up front only when used, then lower the size limit from 790 KB | The first visit is slow on a cheap phone (old Lighthouse: largest picture at 7.1 s) | `scripts/check-web-size.mjs:18`; first script about 646 KB compressed; the tab froze for over 5 s twice on staging | L | Medium |
| A2 | Before the first Play upload, in one build: target API 36, check every native library for 16 KB pages, add App Links (intent filters with `autoVerify`, and `/.well-known/assetlinks.json`) | Play blocks updates that are not 16 KB ready from 1 Feb 2027. Without App Links a shared task link opens the browser, not the app | https://developer.android.com/guide/practices/page-sizes, https://developer.android.com/google/play/requirements/target-sdk. `assetlinks.json` is 404 on production; no intent filters in `app.json` or `app.config.js` | M | Medium; needs a new APK |
| A3 | Desktop Home: let the mouse wheel scroll the page when the pointer is over the hero map | The page feels stuck | `apps/mobile/src/components/JobsMap.web.tsx:115` (`cooperativeGestures: !fill`); `MapPicker.web.tsx:45` already does it right. Seen on staging at desktop width | S | Low |
| A4 | Touch sizes up to 44 px: Hire/Earn tabs (46×28), "How TaskDrop works" (32×32), Emergency (110×32), "See all ideas" (48×16), chips (36 tall) | Easier to tap; Android's guide is 48 dp | Measured on staging at 375 px wide | S | Low |
| A5 | Keep what was typed in the Home box when the Post page opens | I typed during the load and the text was lost (close to old A16) | Seen on staging | S | Low |
| A6 | Show a "You are offline" bar and try again when the connection is back | Today a failed load looks like a broken app (old B18) | No connection check anywhere in `apps/mobile/src`; only `lib/errors.ts:115-120` names "offline" | M | Low |
| A7 | "Done today –": show 0 or hide the line (old J7) | A dash reads as broken | Seen on the Home screen as a guest | S | None |
| A8 | Sign-in page at about 1,024 px wide: the cookie bar covers the steps. "How TaskDrop works" on desktop is a narrow phone column | First things a new visitor sees | Seen on staging | S | Low |
| A9 | Tighten the page security policy: drop `'unsafe-eval'`, move inline scripts to hashes | Today the policy would not stop an injected script | `vercel.json:27`, `scripts/lib/cloudflare-headers.mjs:64-71`. Razorpay or reCAPTCHA scripts may need eval: test on staging first | M | High (can blank the site) |
| A10 | Use the shared Zod checks on forms, or remove that rule from AGENTS.md | The rule says so; the app does not. The server still decides, so this is only faster feedback | No `zod` or `@taskdrop/schemas` import in `apps/mobile/src` | M | Low |
| A11 | Pay buttons: guard with a ref as well as the busy state | Two taps in the same frame can both pass. The server's repeat key makes it harmless today | `apps/mobile/src/screens/ConfirmScreen.tsx:111,126,134` | S | Low |
| A12 | Large-text phones: cap text scaling on tight widgets, and stop forcing normal size in the intro | Text can overflow; the intro ignores large fonts | `components/DemoIntro.tsx:336-367`; no cap elsewhere | S | Low |
| A13 | Replace raw colour codes with theme tokens | Dark theme and a later re-skin break where a literal stays | 33 in `src/screens`, 104 in `src/components`; AGENTS.md says never | M | Low |
| A14 | Small updates: expo-router 58.0.35, expo-updates 58.0.23, expo-image 58.0.19, expo-notifications 58.1.11, React Native 0.88.2, Sentry 8.38, maplibre-gl 6.21 | Same-version fixes; maplibre-gl 6.20 cleans map text that comes from outside | https://expo.dev/changelog, https://github.com/facebook/react-native/releases, https://github.com/maplibre/maplibre-gl-js/releases | S | Low |
| A15 | Try Android's "predictive back" in a test build | It is the direction Android is going; the app switches it off | `apps/mobile/app.json:39` | S | Medium |
| A16 | Wire PostHog (5 funnel events, only after "Accept all", with a billing limit set), or drop it from the tool list | "Spend only when a number says so" needs numbers | No PostHog code in `apps/mobile/src`; the consent choice is already stored (`lib/consent.ts`). Free to 1M events: https://posthog.com/pricing | M | Low |
| A17 | Plan the move to SDK 59 after its stable release | Expo ships three versions a year and supports the newest ones | https://expo.dev/changelog (59 is canary only on 9 Dec) | L | Medium |

**Server and database**

| ID | What to change | Why it matters | Proof and source | Size | Risk |
|---|---|---|---|---|---|
| A18 | January 2027: move to Supabase's new keys on staging, then production. The code must change first | Supabase is "deprecating the `anon` and `service_role` keys in early 2027". Our code compares the anon key as the guest token, and 3 functions use the built-in check that only knows the old keys. New keys are added beside the old ones, so it can be undone | https://supabase.com/docs/guides/getting-started/api-keys (updated 18 Nov 2026), https://supabase.com/docs/guides/getting-started/migrating-to-new-api-keys. `supabase/functions/_shared/secrets.ts:29`, `api/index.ts:234,238`, `supabase/config.toml` (`verify_jwt = true`) | M | Medium: sign-in and the guest path |
| A19 | Give guest reads a 3-second limit in the database | The only door open without sign-in runs with full rights and no time limit; one slow search could hold a connection | `supabase/functions/api/index.ts:214` | S | Low |
| A20 | Migration script: set a 5-second `lock_timeout` | A waiting migration can block every query on a busy table | `scripts/deploy-migrations.mjs:105-112` | S | Low |
| A21 | Add a test that one person cannot read another person's live channel | Nothing would catch a wrong rule today | No `realtime.messages` test in `supabase/tests`; rules at migrations `083:78-81`, `091:70`, `099:137` | S | None |
| A22 | Pin the Supabase command-line version, add a `deno.lock`, add time limits to the two outside calls without one | A tool update should never change money code by itself | `.github/workflows/ci.yml:124` (`version: latest`), `production-database.yml:172` (`supabase@2`), `razorpay/index.ts:475-483`, `app-media/index.ts:33-37` | S | Low |
| A23 | Make the ledger's delete rule agree with "add only" | A hand erase of one user (a data-erasure request) fails with "The money ledger is append-only". Safe, but it blocks the erase | Migration `195:159-187` | M | Medium |
| A24 | When the allowed-sites setting is empty, allow no site (today: the staging list plus localhost) | One missed secret on production would open the functions to staging pages | `supabase/functions/_shared/cors.ts:36-37` | S | Low |
| A25 | Razorpay: a daily check that the webhook is still switched on, and run the webhook test end to end once (old H11) | Razorpay switches a webhook off after 24 hours of failed answers, without telling the app | https://razorpay.com/docs/webhooks/best-practices/ | S | Low |
| A26 | Update supabase-js (2.116 in functions, latest 2.120) and Inngest (4.23, latest 4.27) after reading their notes | No known hole; keeps the gap small | https://registry.npmjs.org/@supabase/supabase-js, https://www.inngest.com/changelog | S | Low |

**Admin**

| ID | What to change | Why it matters | Proof and source | Size | Risk |
|---|---|---|---|---|---|
| A27 | **15 Dec:** move admin from Next 16.4 to the patched 16.5 line | "eight high, one medium, and one low severity vulnerabilities"; "the security patch will be on the 16.5.x line" | https://nextjs.org/blog/upcoming-nextjs-security-release-december-2026 (1 Dec 2026); admin `package.json` `^16.4.5` | S to M | Low |
| A28 | Rename `middleware.ts` to `proxy.ts` (one command: `npx @next/codemod@canary middleware-to-proxy .`) | The old name is deprecated since Next 16; do it before the admin moves to Cloudflare | https://nextjs.org/docs/app/api-reference/file-conventions/proxy; admin `src/middleware.ts:134` | S | Medium (the page security policy lives there) |
| A29 | Money actions (refund, dispute, payout sent): add a per-staff limit and a repeat guard, and write the refund's audit line in the same call | A double click or a second tab could call twice; if the audit call fails the money has moved with no record | Admin `lib/action-limits.ts:13-18`, `actions.ts:236-281` | M | Medium (money) |
| A30 | Error page: show a plain message, not the raw error text | Can show a database sentence to staff | Admin `(dashboard)/error.tsx` | S | None |
| A31 | Confirm dialog: keep the Tab key inside it and return focus on close | Keyboard staff can tab out of an open money dialog | Admin `Confirm.tsx:107-111` | S | Low |
| A32 | Remove or fix the old links to `/payouts/<id>` | They point to a page that no longer exists | Admin `PayoutsView.tsx:155,175` | S | Low |
| A33 | Admin repo: required checks on the branch, a 7-day wait for new packages in Dependabot, time limits on CI jobs, newer action pins (still v4) | The user repo has these; the admin, which moves money, does not | Admin `.github/dependabot.yml`, branch rules show no checks. https://docs.github.com/en/code-security/dependabot/working-with-dependabot/dependabot-options-reference | S | None |

**Building and shipping**

| ID | What to change | Why it matters | Proof and source | Size | Risk |
|---|---|---|---|---|---|
| A34 | Night alerts to your phone: one Sentry uptime monitor on the site, one Sentry cron monitor on the nightly backup, UptimeRobot with phone push. Write in the docs that GitHub's timer is a backup only | Old E3: today nothing wakes you. GitHub delays and drops timed runs | Sentry's free plan includes 1 uptime and 1 cron monitor: https://sentry.io/pricing/. GitHub: timed runs can be delayed and are switched off after 60 days without activity: https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows. Seen: 15 runs in 5 days of the 15-minute check; the hourly alarm ran 60 times in 23 days | S | None |
| A35 | CI: cancel an older run when a new push comes, add time limits, stop running twice for the same commit | Each push runs the 4 jobs twice; a hung job holds a runner for 6 hours | `.github/workflows/ci.yml:8-10`; no `concurrency` or `timeout-minutes` | S | Low |
| A36 | Make "Browser smoke", the secret scan and the code scan required before merge | A red one can be merged today | Branch rule lists only the 4 CI jobs | S | Low |
| A37 | Node floor 22 in both repos; later npm 12 with install scripts off and a 7-day wait for new packages | Node 20 is past end of life. The npm worms of 2025-26 spread through install scripts | `package.json:51`. https://nodejs.org/en/about/previous-releases, https://github.com/orgs/community/discussions/198547, https://socket.dev/blog/npm-introduces-minimumreleaseage-and-bulk-oidc-configuration | S to M | Medium (test `npm ci`) |
| A38 | Production-database job: install with `--ignore-scripts` | Package scripts run on the machine that then holds the production database password | `.github/workflows/production-database.yml:153`; the alarm job already does it (`production-alarm.yml:52`) | S | Medium |
| A39 | Move the Cloudflare token from a repo secret to the `web-production` environment with a branch rule | A repo secret can be read by a workflow on any branch | `gh secret list`; the environment has no rules | S | Medium |
| A40 | Switch on logs for the production Worker | If a shared task link fails there is nothing to read | `wrangler.production.jsonc` has no `observability`. https://developers.cloudflare.com/workers/observability/logs/workers-logs/ (billing for logs began 1 Dec 2026; I could not find the free amount) | S | Low |
| A41 | Phone updates: send a risky one to a share of phones first (`eas update --rollout-percentage`), practise `eas update:rollback` once on staging (old H8), add `autoIncrement` for store builds | A bad update reaches every phone at once today | https://docs.expo.dev/eas-update/rollouts/, https://docs.expo.dev/eas-update/rollbacks/; `eas.json` | S | Low |
| A42 | One automatic Android walk-through (Maestro) | A phone-only break (permission, link, push) ships unseen | No Maestro or Detox files; only `docs/ANDROID_TEST_PLAN.md` by hand | L | Low |
| A43 | `turbo.json`: list the public settings each build reads, or stop using Turbo | A later cache could serve a build made with the wrong setting. Low gain today | `turbo.json` (4 tasks, no `env`). https://turborepo.dev/docs/reference/configuration | S | Low |
| A44 | AGENTS.md still says "Web is deployed on Vercel" and "phone OTP" | Agents read it first and act on it | `AGENTS.md` Stack section; production is a Cloudflare Worker and sign-in is WhatsApp | S | None |
| A45 | Pin the test machine to `ubuntu-24.04` for browser tests and backup | `ubuntu-latest` is moving to 26.04 and can change test results with no code change | https://github.com/actions/runner-images | S | Low |

**Tools and accounts**

| ID | What to change | Why it matters | Proof and source | Size | Risk |
|---|---|---|---|---|---|
| A46 | Ask ImageKit if one staging and one production account is allowed | Their terms forbid extra accounts made to get round plan limits | https://imagekit.io/terms/ | S | Low |
| A47 | Keep a second map style ready behind one setting | OpenFreeMap may stop "at any time without notice" | https://openfreemap.org/tos/ | S | None |
| A48 | Google: finish brand check of the sign-in screen (name and logo); on Android move to "Credential Manager" sign-in later | No "unverified app" warning; the old Android sign-in kit is deprecated | https://support.google.com/cloud/answer/13463073, https://developer.android.com/identity/sign-in/legacy-gsi-migration | S, then M | Medium |
| A49 | Sentry: spike protection on, and three alert rules (new issue, came back, sudden jump) | The free plan holds 5,000 errors a month; one loop could use them in an hour | https://docs.sentry.io/pricing/quotas/ (I could not see the current rules) | S | None |
| A50 | Play: if the account is a new personal one, start the closed test early (12 testers for 14 days) | It gates the first public release | https://support.google.com/googleplay/android-developer/answer/14151465 | S | Low |
| A51 | India rules, for the lawyer: data-protection duties in force by 13 May 2027; CERT-In asks for a report within 6 hours of an incident and 180 days of logs | Dates to plan around; the app already names a grievance officer | Read from summaries, not the gazette (see section 5) | M | Medium |

### Only when a number says so

| ID | What | The number |
|---|---|---|
| N1 | Supabase Pro ($25): backups, leaked-password check, session time limit | The day real money starts (already decided). https://supabase.com/pricing |
| N2 | Inngest Pro ($99) | Near 50,000 runs a month. https://www.inngest.com/pricing |
| N3 | Cloudflare paid ($5) | Near 100,000 Worker requests a day (only `/task/*` and `/profile/*` count). https://developers.cloudflare.com/workers/static-assets/billing-and-limitations/ |
| N4 | Sentry Team | More than 5,000 errors a month, 50 replays used up, or a second person needs access |
| N5 | Expo paid plan (also the only way to sign updates) | More than 1,000 monthly users of updates or 15 Android builds a month. https://expo.dev/pricing |
| N6 | ImageKit Lite ($9) | Near 20 GB a month of picture traffic. https://imagekit.io/plans/ |
| N7 | Loops paid | Near 1,000 contacts. https://loops.so/pricing |
| N8 | Back up the uploaded files, not only their list | Storage above a few hundred MB (`production-backup.yml:104` saves the list only) |
| N9 | Presence beat every 90 s instead of 60 s; a give-up count on the outbox | About 2,000 people online at once; any unsent event older than 1 hour |
| N10 | Drop the 79 unused indexes | After 30 days of real traffic (already decided) |
| N11 | Lower Sentry replay or switch logs off | Replays run out before the month ends (`monitoring.ts:114,117`) |
| N12 | Smoother lists and pictures: native-driver animations (12 left, old C11), picture placeholders, fewer font weights, FlashList | A measured frame drop or slow list on a cheap Android phone |
| N13 | React Compiler, TypeScript 7, same TypeScript in both repos, Turbo remote cache, pnpm (F.16) | Build or type-check time starts to hurt |
| N14 | Move the admin off Vercel with OpenNext | Before staff use it for the business with real money (Hobby is non-commercial). https://vercel.com/legal/terms, https://opennext.js.org/cloudflare |
| N15 | Sentry tunnel route in admin | Staff errors go missing because of ad-blockers |
| N16 | Razorpay Route (old Plan B) | Turnover proof above ₹40 lakh, or ₹5 lakh export (already known). https://razorpay.com/docs/payments/route/ |

---

## 3. Old findings still open that matter (one line each)

- **E3:** nothing reaches you at night unless an admin tab is open. Row A34.
- **G11 / H9:** production database on the free plan: no Supabase backups and it pauses after a week without use. Fix is N1.
- **H4:** staging web runs on two hosts; Vercel Hobby is non-commercial.
- **H8:** phone-update undo, Play halt and website undo were never rehearsed. Rows A41, B3.
- **H11:** the live Razorpay webhook is tested in the database only. Row A25.
- **H16:** Play upload and identity still wait on you; the store test build records every session.
- **Lighthouse item 1:** one big first script. Row A1.
- **A12, B6, B18, J3:** greyed Continue with no reason; two offer forms end on different screens; failed loads with no retry; floating buttons cover content on phones.
- **I13:** no alert for a new task near a worker.
- **E8, E20:** each payout needs its own page; locked admin buttons explain only on hover.

## 4. Already best practice: do not touch

- **Money:** webhook signature on the exact bytes, repeats stopped by Razorpay's event id in the same transaction, amounts in whole paise, a ledger that can only be added to, one live hold per task.
- **Database safety:** row rules on every table, anon access removed, the gateway header lock, every privileged function has a fixed search path. Supabase's own advisor on staging shows **no errors**; its warnings are by design (functions that check the caller themselves) or need the Pro plan.
- **Sign-in and API:** token checked with cached public keys, an exact allowed-site list (never `*`), guests limited to a fixed list of reads, calls pinned to the database's region.
- **Background jobs:** one runner with a lock, a log and India time; events sent two ways and de-duplicated; push receipts read and dead phone tokens dropped.
- **Shipping:** every GitHub action pinned to a commit, least rights, release guard, secret scanning with push protection, encrypted nightly backup with a passing restore test (6 Dec), 420 test files and about 170 browser tests. DNSSEC is on for `taskdrop.in`.
- **Admin:** every server action checks the staff member itself, the full-rights key sits in a server-only file, strict page security policy with a nonce, idle time-out, typed confirm.
- **App:** 51 screens load only when opened, a retry and time-out layer, reduced-motion support, spoken names on the post flow, per-page search tags, Sentry with private data removed, the notification question asked only after a user action, map credit kept visible, report and block built in.
- **Decisions that are right:** Razorpay over Stripe for India, Inngest over n8n, npm workspaces (npm 12 now has what pnpm was wanted for), no key rotation by habit, a $0 bill until a number says so, real-world services need no Play Billing.

## 5. Could not check, and why

- **Signed-in screens** (offers, chat, paying), the **light theme**, the **Android app** on a phone, and the **admin beyond its sign-in page**: no test sign-in was used, and the phone tool did not connect.
- **Dashboards and live settings:** Sentry alert rules, UptimeRobot, Cloudflare, Expo, Play Console, Google Cloud quotas and consent screen, production keys and allowed-sites list. Those tools were not signed in for this session, and the review was read-only.
- **Whether guests open in Earn mode by default:** the browser may have kept an old choice.
- **Razorpay "authorised but not captured" payments** (they are refunded by Razorpay after 3 days): I did not trace whether payment links here capture by themselves.
- **India rules** (data-protection dates, CERT-In, grievance times): read from summaries, not the official gazette. Pointers for the lawyer only.
- **WhatsApp free-message count** (1,000 a month per number from 1 Oct 2026): one summary page only.
- **Supabase key date:** one Supabase page said "end of 2026" and the API keys page, updated 18 Nov 2026, says "early 2027". The newer page is used here; check the dashboard notice.
- Some help pages would not open for the workers; each notes file lists them.

## 6. Sources, all read on 9 Dec 2026

- **Expo and React Native:** https://expo.dev/changelog · https://docs.expo.dev/versions/latest/ · https://reactnative.dev/blog · https://docs.expo.dev/eas-update/rollouts/ · https://docs.expo.dev/eas-update/rollbacks/ · https://docs.expo.dev/eas-update/code-signing/ · https://expo.dev/pricing
- **Android and Play:** https://developer.android.com/guide/practices/page-sizes · https://developer.android.com/google/play/requirements/target-sdk · https://support.google.com/googleplay/android-developer/answer/14151465 · https://support.google.com/googleplay/android-developer/answer/11926878
- **Next.js:** https://nextjs.org/blog/upcoming-nextjs-security-release-december-2026 · https://nextjs.org/blog/november-2026-security-release · https://nextjs.org/docs/app/api-reference/file-conventions/proxy · https://nextjs.org/support-policy
- **Supabase:** https://supabase.com/docs/guides/getting-started/api-keys · https://supabase.com/docs/guides/getting-started/migrating-to-new-api-keys · https://supabase.com/pricing · https://supabase.com/docs/guides/functions/limits · https://supabase.com/docs/guides/functions/regional-invocation · https://supabase.com/docs/guides/deployment/going-into-prod · https://supabase.com/docs/guides/platform/backups
- **Inngest:** https://www.inngest.com/pricing · https://www.inngest.com/docs/usage-limits/inngest · https://www.inngest.com/docs/guides/handling-idempotency
- **Razorpay:** https://razorpay.com/docs/webhooks/best-practices/ · https://razorpay.com/docs/payments/payments/capture-settings/ · https://razorpay.com/docs/payments/route/ · https://razorpay.com/docs/payments/dashboard/account-settings/business-website-details/
- **Cloudflare:** https://developers.cloudflare.com/workers/configuration/routing/workers-dev/ · https://developers.cloudflare.com/workers/static-assets/billing-and-limitations/ · https://developers.cloudflare.com/workers/platform/pricing/ · https://developers.cloudflare.com/workers/static-assets/headers/ · https://opennext.js.org/cloudflare
- **Vercel:** https://vercel.com/legal/terms · https://vercel.com/docs/plans/hobby
- **GitHub, npm, Node:** https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows · https://docs.github.com/en/actions/reference/security/secure-use · https://docs.github.com/en/code-security/dependabot/working-with-dependabot/dependabot-options-reference · https://github.blog/changelog/2026-10-28-github-actions-workflow-lockfiles-are-generally-available · https://nodejs.org/en/about/previous-releases · https://github.com/orgs/community/discussions/198547 · https://turborepo.dev/docs/reference/configuration
- **ImageKit, Sentry, PostHog:** https://imagekit.io/terms/ · https://imagekit.io/plans/ · https://sentry.io/pricing/ · https://docs.sentry.io/pricing/quotas/ · https://posthog.com/pricing · https://posthog.com/docs/libraries/react-native
- **Maps and Google:** https://openfreemap.org/tos/ · https://openfreemap.org/quick_start/ · https://github.com/maplibre/maplibre-gl-js/releases · https://cloud.google.com/maps-platform/terms/maps-service-terms · https://developers.google.com/maps/documentation/places/web-service/policies · https://developers.google.com/maps/api-security-best-practices · https://developer.android.com/identity/sign-in/legacy-gsi-migration
- **Loops:** https://loops.so/pricing · https://loops.so/docs/deliverability

## 7. Where the detail is

Eight worker notes with every file and line: `bp-code-frontend.md`, `bp-code-backend.md`, `bp-code-shipping.md`, `bp-code-admin.md`, `bp-web-expo.md`, `bp-web-backend-tools.md`, `bp-web-hosting-ci.md`, `bp-web-media-maps-google-rules.md`, in the sessions' shared notes folder (`side-session-notes\local_1f168336-2540-45d2-815e-d48edd6289eb`). They are outside the repo; copy them in if you want them kept.
