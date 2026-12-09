# Best-practices review, 9 Dec 2026

**In plain words:** you asked if TaskDrop follows the best practices and what to change to make it the best app it can be. Short answer: **yes, the base is strong, and the money and security parts are better than most apps at launch.** There is one bug to fix today (staff cannot open the Payouts page), one rule to decide on (Google place search on our own map), and a short list of dated things coming from the tools themselves.

This was a read-only review. No code, setting, staging or production was changed. Every tool fact below was read on its official page on **9 Dec 2026** (links in each row). Earlier reviews are not repeated; where an old finding is still open and matters, it gets one line.

**Status of this file:** the session ran out of its usage limit while writing. The one-page answer, the top 10 and the main rows are here. The longer worker notes (8 files, with every line reference) are in the shared notes folder named at the end.

---

## 1. One-page answer

### Each tool: Keep, Change or Watch

| Tool | Verdict | Why, in one line |
|---|---|---|
| Expo and React Native | **Keep** | On SDK 58, the current stable one (SDK 59 is test-only). Only small patch updates are behind. |
| Next.js (admin) | **Keep, one dated change** | Next.js has said a security release comes on **15 Dec 2026** and the fix will be on the 16.5 line. Admin is on 16.4. Update that day. |
| Supabase | **Keep, Watch** | Row rules, gateway and money tables are done right. Watch: the old `anon` and `service_role` keys are being retired "in early 2027", and production is on the free plan (no backups by Supabase, already decided: Pro on money day). |
| Inngest and pg_cron | **Keep** | Jobs are locked, logged and sent twice with de-duplication. Free plan pauses at 50,000 runs a month, it does not bill. |
| Cloudflare Workers | **Keep** | Static files are free and unlimited. One change at the domain swap: turn off the `workers.dev` address. |
| Vercel | **Change (already decided)** | Hobby plan is for "personal or non-commercial use". Staging site and both admins are still there (old finding H4). |
| ImageKit | **Keep, Watch** | Free plan fits. Their terms forbid a second account opened to get round plan limits; production uses a second account. |
| Sentry | **Keep** | Good privacy set-up. Use the free uptime monitor and cron monitor it already includes. |
| PostHog | **Watch** | The account exists but the app sends nothing to it. Either wire it after launch or stop counting it as a tool. |
| MapLibre and OpenFreeMap | **Keep, Watch** | Free and allowed for business use, but OpenFreeMap gives no promise of uptime. Keep a second map style ready. |
| Google sign-in | **Keep** | Works through your own domain. |
| Google place search | **Change (decide before launch)** | Google's terms say Places results must not be used with a non-Google map. Ours is a MapLibre map. |
| Razorpay | **Keep** | Webhooks are checked on the exact bytes, repeats are stopped, amounts are whole paise. This is textbook. |
| Loops | **Keep** | Free plan (1,000 contacts) is enough. Email sequences stay after launch. |
| GitHub Actions | **Keep, small changes** | Every action is pinned, least rights, release guard. But GitHub's timer is not a monitor, and Dependabot alerts are off. |
| npm and Turborepo | **Keep** | Do not move to pnpm without a number. Raise the Node floor from 20 (end of life) to 22. |

### Top 10 changes, in order of gain

1. **Fix the admin Payouts page (today).** The menu has Payouts, but an old rule sends `/payouts` to Money, so staff cannot open it. Under Plan B that is the page used to pay workers.
2. **Decide on Google place search before launch.** Safest: use the OpenStreetMap search on production until Google or a lawyer confirms. The switch already exists.
3. **Update admin to the patched Next.js on 15 Dec.** Eight high-severity fixes are announced for that day.
4. **Make a night alert reach your phone** (old finding E3). Sentry's free uptime and cron monitors plus UptimeRobot. GitHub's timer ran the "every 15 minutes" check only 15 times in 5 days.
5. **Plan the Supabase key change for January 2027.** Supabase is retiring the old keys. This is forced by them; it is not a rotation you chose. Needs your OK and a staging test first.
6. **One clean Android build before the first Play upload:** target Android 16 (API 36), 16 KB page-size check, and "open links in the app" (App Links) together.
7. **Make the first web load lighter.** The first script is about 646 KB compressed; the page froze the browser tab for over 5 seconds for me (old Lighthouse finding, still open).
8. **Launch-day tidy-ups:** fix the rollback steps in RELEASE.md (they name Vercel, production is on Cloudflare), switch on Dependabot alerts, get the "Production safety alarm" green, change "Helpers" to "workers" in the search description.
9. **Small screen fixes:** the desktop Home map traps the mouse wheel, some buttons are under the 44-48 px touch size, typing in the Home box is lost when the Post page opens.
10. **Supply-chain hardening:** Node 22 floor, pin the Supabase CLI, npm's new "no install scripts" and "wait N days for new packages" settings, admin action pins.

---

## 2. Every suggestion as a row

**Size:** S = under 1 hour, M = half a day, L = more than a day.

### Before launch (a fix)

| ID | What to change | Why it matters | Proof and source | Size | Risk |
|---|---|---|---|---|---|
| B1 | Admin: remove the `/payouts` → `/money` redirect (keep one for old `/payouts/<id>` links if wanted) | Staff cannot open Payouts, so workers cannot be paid by hand under Plan B | Admin `next.config.mjs:11-12` redirects; page exists at `src/app/(dashboard)/payouts/page.tsx`; menu links it at `src/components/v2/nav.ts:32`. Live: `admin.taskdrop.in/payouts` answers 307 to `/money` (checked twice on 9 Dec, still true on admin `redesigned-2.0` head `2b71ea3`) | S | Low |
| B2 | Decide the place-search source for production. Safest: OpenStreetMap only (the function already has the switch, `supabase/functions/places-search/index.ts:142`) | Breaking Google's terms can get the key cut off, on the screen where people pick their place | Google Maps Platform Service Specific Terms, last modified 24 Nov 2026, section 15.2: "Customer must not use Google Maps Content from the Places API in conjunction with a non-Google map". https://cloud.google.com/maps-platform/terms/maps-service-terms. The app shows "Results from Google Maps." (`apps/mobile/src/components/LocationSheet.tsx:607`) beside a MapLibre map. I am not a lawyer; this is the plain reading | S (switch) | Low; OSM results are a little weaker |
| B3 | `docs/RELEASE.md` line 78: the production website undo is Cloudflare (dashboard → Deployments → Rollback, or `npx wrangler rollback`), not Vercel Instant Rollback | On a bad release night the written steps would not work | `docs/RELEASE.md:78`; production site is a Cloudflare Worker | S | None (doc) |
| B4 | Switch on Dependabot alerts and security updates in both repos (GitHub → Settings → Security) | You get told when a package you use has a known hole. Free | Both repos show them off (worker check, `bp-code-shipping.md` SH-2). https://docs.github.com/en/code-security/getting-started/github-security-features | S | None |
| B5 | After the release, check the "Production safety alarm" turns green | It has been red on every run since at least 4 Dec (`app-media` and `whatsapp-webhook` missing on production), so a real alarm would be lost in the noise | GitHub Actions run history (SH-3) | S | None |
| B6 | Change "Helpers send offers" to "Workers send offers" in the page description | Wording rule; it is the line Google shows | `apps/mobile/scripts/web-route-pages.mjs:39` | S | None |
| B7 | At the domain swap: set `"workers_dev": false` for production, and make sure sitemap, robots and share tags name `taskdrop.in` | Today the production `workers.dev` address is open to search and its sitemap names itself, so Google could list the wrong address | Seen in production `robots.txt`, sitemap and page tags. Cloudflare: "It's recommended to run production Workers on a Workers route or custom domain, rather than on your workers.dev". https://developers.cloudflare.com/workers/configuration/routing/workers-dev/ | S | Low |
| B8 | Production web is missing `/refunds`, `/shipping`, `/contact-us` (404) until today's release lands; check them after | Razorpay asks for these pages before live payments | Seen on the production address (last release 2 Dec); staging has them. https://razorpay.com/docs/payments/dashboard/account-settings/business-website-details/ | S | None |

### After launch

| ID | What to change | Why it matters | Proof and source | Size | Risk |
|---|---|---|---|---|---|
| A1 | **15 Dec:** move admin from Next 16.4 to the patched 16.5 line | "eight high, one medium, and one low severity vulnerabilities"; "the security patch will be on the 16.5.x line" | https://nextjs.org/blog/upcoming-nextjs-security-release-december-2026 (dated 1 Dec 2026); admin `package.json` `^16.4.5` | S-M | Low |
| A2 | Night alerts to your phone: one Sentry uptime monitor, one Sentry cron monitor on the backup, UptimeRobot on the site and the `api` function | Old E3: today nothing wakes you. GitHub delays and drops timed runs | Sentry free plan includes 1 uptime and 1 cron monitor: https://sentry.io/pricing/. GitHub: scheduled runs "can be delayed" and are switched off after 60 days without activity: https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows. Seen: 15 runs in 5 days of a 15-minute check (SH-4) | S | None |
| A3 | January 2027: move to Supabase's new keys on staging, then production. Needs code changes first | Supabase: "deprecating the `anon` and `service_role` keys in early 2027". Our code compares the anon key as the guest token and 3 functions rely on the built-in check that only knows old keys | https://supabase.com/docs/guides/getting-started/api-keys (updated 18 Nov 2026). `supabase/functions/_shared/secrets.ts:29`, `api/index.ts:234,238`, `supabase/config.toml` (`verify_jwt = true`) | M | Medium: sign-in and guest path; test on staging |
| A4 | Before the first Play upload: target API 36, check native libraries for 16 KB pages, add App Links (intent filters with `autoVerify` and `/.well-known/assetlinks.json`) | Play blocks updates that are not 16 KB ready from 1 Feb 2027; without App Links a shared task link opens the browser, not the app | https://developer.android.com/guide/practices/page-sizes, https://developer.android.com/google/play/requirements/target-sdk. `assetlinks.json` is 404 on production; no intent filters in app config (FE-1) | M | Low; needs a new APK |
| A5 | Lighter first web load: lazy-load the 15 screens still imported directly, lower the size budget from 790 KB | First visit is slow on a cheap phone (old Lighthouse: LCP 7.1 s) | `scripts/check-web-size.mjs:18`; first script about 646 KB compressed; tab froze over 5 s twice | M | Low |
| A6 | Desktop Home: let the mouse wheel scroll the page over the hero map | The page feels stuck when the pointer is on the map | `apps/mobile/src/components/JobsMap.web.tsx:115` (`cooperativeGestures: !fill`); `MapPicker.web.tsx:45` already does it right | S | Low |
| A7 | Touch sizes: Hire/Earn tabs (46×28), "How TaskDrop works" (32×32), Emergency (110×32), chips (36 tall) up to 44 px | Easier to tap; Android guideline is 48 dp | Measured at 375 px wide on staging | S | Low |
| A8 | Keep what was typed in the Home box when the Post page opens | I typed during the load and the text was lost (close to old A16) | Seen on staging | S | Low |
| A9 | Show a "You are offline" bar | Today a failed load looks like a broken app | No NetInfo or offline bar in `apps/mobile/src` (FE-4) | S-M | Low |
| A10 | Admin: rename `middleware.ts` to `proxy.ts` | The old name is deprecated since Next 16 | https://nextjs.org/docs/app/api-reference/file-conventions/proxy; admin `src/middleware.ts` | S | Low |
| A11 | Admin money actions: add a per-staff limit and a repeat guard; write the refund audit line in the same call | A double click or a script could repeat a refund | `lib/action-limits.ts:13-18`, `actions.ts:274-281` (AD-4, AD-5) | M | Medium (money) |
| A12 | Admin error page: show a plain message, not `error.message` | Can show internal text to staff | `(dashboard)/error.tsx` (AD-6) | S | None |
| A13 | Guest reads: give them a 3-second limit in the database | The only door open without sign-in runs with full rights and no time limit | `supabase/functions/api/index.ts:214` (BE-1) | S | Low |
| A14 | Migration script: set `lock_timeout` 5 s | A waiting migration can block every query on a busy table | `scripts/deploy-migrations.mjs:105-112` (BE-3) | S | Low |
| A15 | Add a test that one person cannot read another person's live channel | Nothing would catch a wrong rule today | No `realtime.messages` test in `supabase/tests` (BE-2) | S | None |
| A16 | Pin the Supabase CLI version, add a `deno.lock`, add timeouts to the two calls without one | A tool update should never change money code by itself | `ci.yml` (`version: latest`), `razorpay/index.ts:475-483`, `app-media/index.ts:33-37` (BE-4, BE-5) | S | Low |
| A17 | Node floor 22; later npm 12 with install scripts off and a waiting time for new packages | Node 20 is past end of life; npm worms in 2025-26 spread through install scripts | `package.json:51`; https://nodejs.org/en/about/previous-releases; https://socket.dev/blog/npm-introduces-minimumreleaseage-and-bulk-oidc-configuration | S-M | Low |
| A18 | Admin repo: required checks on the branch, Dependabot cooldown, newer action pins | The user repo has these; the admin (which moves money) does not | SH-7, SH-11; https://docs.github.com/en/code-security/dependabot/working-with-dependabot/dependabot-options-reference | S | None |
| A19 | Patch updates: expo-router, expo-updates, expo-image, expo-notifications, Sentry, maplibre-gl 6.20+ | maplibre-gl 6.20 cleans map text that comes from outside | https://expo.dev/changelog, https://github.com/maplibre/maplibre-gl-js/releases | S | Low |
| A20 | Wire PostHog (5 funnel events, only after "Accept all") or drop it from the tool list | "Spend only when a number says so" needs numbers | No PostHog code in `apps/mobile/src`; consent flag already stored in `lib/consent.ts`. Free to 1M events: https://posthog.com/pricing | M | Low |
| A21 | Ask ImageKit whether a staging and a production account is allowed | Their terms forbid extra accounts made to get round limits | https://imagekit.io/terms/ | S | Low |
| A22 | Keep a second map style ready (one setting) | OpenFreeMap may stop "at any time without notice" | https://openfreemap.org/tos/ | S | None |

### Only when a number says so

| ID | What | The number |
|---|---|---|
| N1 | Supabase Pro ($25) | The day real money starts (already decided) |
| N2 | Inngest Pro ($99) | Near 50,000 runs a month: https://www.inngest.com/pricing |
| N3 | Cloudflare paid ($5) | Near 100,000 Worker requests a day (only `/task/*` and `/profile/*` count): https://developers.cloudflare.com/workers/static-assets/billing-and-limitations/ |
| N4 | Sentry Team | More than 5,000 errors a month or a second person needs access |
| N5 | Presence beat 90 s instead of 60 s; outbox attempts cap | About 2,000 people online at once; any unsent row older than 1 hour (BE-8, BE-9) |
| N6 | Drop the 79 unused indexes | After 30 days of real traffic (already decided) |
| N7 | Move to pnpm (F.16), React Compiler, Turbo remote cache | Only if install or build time hurts |
| N8 | Move the admin off Vercel with OpenNext | When you take real money through it (Hobby is non-commercial): https://vercel.com/legal/terms |

---

## 3. Already best practice: do not touch

- **Money:** webhook signature on the exact bytes, repeats stopped by Razorpay's event id in the same transaction, amounts in whole paise, a ledger that can only be added to, one live hold per task.
- **Database safety:** row rules on every table, anon access removed, the gateway header lock, every privileged function has a fixed search path. Supabase's own advisor on staging shows **no errors**.
- **Sign-in and API:** token checked with cached public keys, exact allowed-site list (never `*`), guests limited to a fixed list of reads.
- **Background jobs:** one runner with a lock, a log and India time; events sent two ways and de-duplicated.
- **Shipping:** every GitHub action pinned to a commit, least rights, release guard, secret scanning with push protection, encrypted nightly backup with a passing restore test (6 Dec), 420 test files and about 170 browser tests.
- **Admin:** every server action checks the staff member itself, the full-rights key is in a server-only file, strict page security policy with a nonce, idle time-out, typed confirm.
- **App:** 51 screens load only when opened, retry and time-out layer, reduced-motion support, spoken names on the post flow, per-page search tags, Sentry with private data removed.
- **Decisions that are right:** Razorpay over Stripe for India, Inngest over n8n, no key rotation by habit, $0 bill until a number says so.

## 4. Could not check, and why

- **Signed-in screens** (offers, chat, paying), **light theme**, the **Android app** on a phone, and the **admin beyond sign-in**: no test sign-in used, the phone tool did not connect.
- **Dashboards and live settings:** Sentry alert rules, UptimeRobot, Cloudflare, Expo, Play Console, production key and site-list settings. Those tools were not signed in for this session, and the review was read-only.
- **Whether guests open in Earn mode by default:** the browser pane may have kept an old choice.
- **India rules** (DPDP dates, CERT-In 6-hour reporting, grievance officer times) were read from summaries, not the official gazette; treat as pointers for the lawyer.
- **WhatsApp free-message limits** came from one summary page only.
- Some doc pages would not open for the workers; each notes file lists them.

## 5. Where the detail is

Eight worker notes with every file and line: `bp-code-frontend.md`, `bp-code-backend.md`, `bp-code-shipping.md`, `bp-code-admin.md`, `bp-web-expo.md`, `bp-web-backend-tools.md`, `bp-web-hosting-ci.md`, `bp-web-media-maps-google-rules.md`, in the sessions' shared notes folder (`side-session-notes\local_1f168336-2540-45d2-815e-d48edd6289eb`). They are outside the repo; copy them in if you want them kept.
