# The "Vibe Coder OS" guide against TaskDrop's code

Checked 16 December 2026 on `redesigned-2.0` (user repo `5e75b2f0`, admin repo `039df21`). It replaces the short mapping in `docs/ULTIMATE_PLAN.md` ("c-vibe-guide" and "c-left-out").

**How it was checked.** The proof column names what was read: a file and line, a migration, a test, a workflow run or a live setting. The plan's word was not used as proof. Staging was only read. "Setting" means read from GitHub or the staging database on 16 December. Paths starting `admin:` are in the admin repo.

**Counts (updated 16 Dec, evening).** 16 gaps: 3 fixed (1, 2 and 6), 1 half fixed (7), 12 still open. Four of them wait for you: 3, 4, 5 and 9.

**States.** Done · Partly · Missing · Does not apply (with the reason).

## 1. What is left, worst first

| # | Gap | Why it matters | Smallest fix | Who |
|---|---|---|---|---|
| 1 | **FIXED 16 Dec (PR 1052).** The weekly scan of Git history for secrets has failed every Monday since at least 16 November, and nobody was told.** The scan on each change is green, which hides it | A real leak in the history would look the same as the four finds already known | Done: the four finds were false alarms and are now listed by fingerprint, so the next red run means something. Also a new check that the tests' public key is accepted. Still to do, small: send failed scheduled runs to the same alert as the production alarm | Claude (CI lane) |
| 2 | **FIXED 16 Dec: both checks now run once a day (your choice).** The "hourly" production alarm ran only 12 times in 8 days, and the "every 15 minutes" uptime check about as often, because GitHub drops frequent schedules. It keeps daily ones: the nightly copy ran on all 29 of the last 29 days, sometimes hours late | A wrong production switch can still go unnoticed by this outside check for about a day. The inside half (Inngest `safety-alarm`, set to hourly, not changed here) covers the test shortcuts sooner | Done: daily schedules, and the daily staging check opens a GitHub issue if the alarm has not run for 36 hours. Still to do: the three production monitors in Uptime Robot (5.11) | You for the monitors |
| 3 | **Both code folders are public** and they hold this list, the plan's open holes and the emergency guide (H27) | No key is in them, but they are a map for an attacker | Make both private. First check what your GitHub plan keeps for private folders: branch rules, secret scanning and free build minutes can differ | You |
| 4 | **GitHub's alerts for vulnerable packages are off in both repos**, and so are its security updates. The plan (1 Nov) says the alerts are on | The audit gate only speaks when someone opens a change, or on Monday | Turn on "Dependabot alerts" in both repos (Settings, Advanced Security) | You, or Claude with your yes |
| 5 | **The admin repo has no required checks.** A change can be merged there while its checks are red. The user repo has four required checks | The admin holds the service key and the money actions | Require the same CI checks on the admin's `redesigned-2.0` | You, or Claude with your yes |
| 6 | **FIXED 16 Dec (admin PR 154).** Made-up names could lock staff out of password sign-in (2.25, F6): the panel's sign-ins share one server address, and 40 wrong tries lock it | Anyone can do it, with no account | Fixed in admin PR 154. A later, wider change in this repo (`password-auth` trusting the real address sent by the panel) is optional | Claude |
| 7 | **HALF FIXED 16 Dec (PR 1053).** The content policy no longer allows inline scripts or `eval`. The website still keeps the sign-in token in browser storage | If a bad script ever ran on the page, it could take the session | Script half done and checked signed in on Home, Messages, Explore and Account (nothing blocked); sign-in and payment pages not tried yet. Left: move the session out of browser storage (H81) | Claude |
| 8 | **Passwords are not checked against known leaks.** Supabase's own switch needs the paid plan; ours refuses 18 common words | People reuse leaked passwords | Until the paid plan: ask the free Have I Been Pwned range service from `password-auth`. It gets the first 5 characters of a hash, never the password. Let the password through if the service is down | Claude, after your yes to the new service |
| 9 | **Admin sign-in has no second step.** A code is asked only for money and team changes | A stolen staff password shows every customer record | Ask for the code at sign-in for Admin and Finance. The parts exist (`admin:src/lib/mfa-route.ts`). You chose to wait on this | You decide |
| 10 | **The nightly production backup has the database but not the photos and videos** | Proof of work and dispute photos would be lost | A weekly copy of the two Storage buckets and ImageKit. Needed before real customers, not before | Claude, at launch |
| 11 | **App Check only watches; it does not block**, and there is no CAPTCHA on sign-in | Bots can use the API with the public key. The limits slow them | After two clean weeks in the log, block on the code-sending door only | Claude, at launch |
| 12 | **This repo does not check that its database types match the database.** The admin repo does | A renamed or nullable column reaches the app as a wrong type | Copy the admin's "database types match the schema" job. It needs a Supabase token as a GitHub secret | Claude |
| 13 | **No set date for checking who has access** (staff, GitHub, Supabase, Vercel, Razorpay) | Old access is forgotten | One line in `docs/SECURITY_ROLES.md`: every three months, with the list of places | Claude writes, you do it |
| 14 | **No repeat date for attack tests.** They were done for real, but only when asked | New code brings new holes | Run the same attack scripts before each production release | Claude |
| 15 | **Uploads are not scanned for malware** | Low: only photo and video types, private, and never run by a server | None now. Look again if documents are ever allowed between people | Nobody |
| 16 | **No package list to hand out (SBOM), and one screen file is over 1,000 lines** (`NearMap.tsx`, 1,119) | Very low | GitHub can export the list when someone asks. Split the file when it is next changed | Nobody |

## 2. Debugging practices

| Practice (our words) | From | State | Proof |
|---|---|---|---|
| Report a bug with the steps, what happens, what should happen, a picture, the place and the build | Day 4; Prompt Academy; debugging manual | Done | `docs/debug-loop/BUG_PROMPT.md` Phase 1, items 1 to 7 |
| Reproduce it first, in a clean browser | Day 5; debugging manual | Done | `docs/debug-loop/BUG_PROMPT.md` Phase 1, item 1 |
| Read the browser console, and add log lines if there are none | Day 5; Prompt Academy | Done | `docs/debug-loop/BUG_PROMPT.md` items 5 and Phase 3 (`[DBG-B<n>]` lines, removed after) |
| Read server and Edge Function logs before the code | Day 5, Day 6; debugging manual | Done | `docs/debug-loop/BUG_PROMPT.md` item 11 |
| Run read-only SQL for the facts: columns, rules, triggers | Day 5; debugging manual | Done | `docs/debug-loop/BUG_PROMPT.md` item 10 and rung 4 |
| Say if it is the screen, the server or both | Debugging manual | Done | `docs/debug-loop/BUG_PROMPT.md` item 2 |
| Go from the simplest check to the hardest; do not guess and patch | Day 5 | Done | `docs/debug-loop/BUG_PROMPT.md` "What not to do" |
| Find the root cause and write it down before changing code | Claude Code subagents (debugger) | Done | `docs/debug-loop/BUG_PROMPT.md` Phase 2, last line |
| Stuck in a loop: stop, go back, plan again | Prompt Academy; Day 5, Day 6 | Done | `docs/debug-loop/BUG_PROMPT.md` Phase 3: two failed tries, back to the pinned commit |
| Patch or rebuild? Choose on purpose | Day 6 | Done | `docs/debug-loop/BUG_PROMPT.md` Phase 0 |
| One fix at a time, tested before the next | Day 11-12 | Done | `docs/debug-loop/BUG_PROMPT.md` Phase 3 |
| Change only what the fix needs; keep the rest | Prompt closers | Done | `docs/debug-loop/BUG_PROMPT.md` Phase 3 (keep-as-is list) |
| Never weaken security to make an error go away | Claude Code subagents (debugger) | Done | `docs/debug-loop/BUG_PROMPT.md` "What not to do" |
| Confirm nothing else broke | Debugging manual | Done | `package.json` `check`; `.github/workflows/ci.yml` |
| Write a test that fails first, then passes | Debugging manual (prevention) | Done | `docs/debug-loop/BUG_PROMPT.md` Phase 4, first row |
| Keep a record of problem, cause and fix | architjn; Prompt Academy | Done | `docs/debug-loop/LEDGER.md` (over 700 lines) |
| Separate what is proven from what is guessed | Prompt closers (reality filter) | Partly | This file does it. The bug template asks for evidence but has no such line. Fix: add one line |
| Scan the whole codebase, database settings and API now and then | Day 6 | Done | `docs/debug-loop/ROUND-4.md` to `ROUND-9.md` |
| Trace types from the database to the app, with empty and number-as-text cases | Debugging manual | Partly | Types are made by `scripts/gen-db-types.mjs`; nothing checks they are fresh here. The admin does: `admin:.github/workflows/ci.yml` job `types`. Gap 12 |
| Strict type checks and lint on every change | Debugging manual; nmn.gl | Done | `tsconfig.base.json:10`; `.github/workflows/ci.yml:32` |
| Old cached data must not show wrong or private facts | Debugging manual | Done | `apps/mobile/src/lib/cacheLeak.test.ts:98` |
| Late answers must not overwrite newer ones | Debugging manual (race conditions) | Done where found | `apps/mobile/src/screens/AccountScreen.tsx:225`. Not every screen was read |
| Two people acting at once | Debugging manual | Done | `scripts/two-person-test.mjs`, `scripts/rush-test.mjs`; workflow `two-person.yml` green 13 and 14 Dec |
| A retry or a double tap must not do the thing twice | architjn; debugging manual | Done | `supabase/functions/api/repeat.ts:17`; `apps/mobile/src/lib/repeatKeys.ts` |
| Time limits and retries on calls | Debugging manual | Done | `apps/mobile/src/lib/retry.ts:39`; `supabase/functions/_shared/timeouts.ts` |
| Check what outside services answer, and have a fallback | Claude Code subagents (external API) | Partly | Payment amounts: `supabase/functions/_shared/paymentAmount.ts:13`. Place search falls back with time limits: `supabase/functions/places-search/index.ts:155`. Not every service was read |
| A crash shows a calm screen, not a blank one | Debugging manual | Done | `apps/mobile/src/app/_layout.tsx:36`; `apps/mobile/src/components/ErrorBoundary.tsx` |
| Errors go to a monitoring tool, with readable stacks | architjn; debugging manual | Done | `apps/mobile/src/lib/monitoring.ts`; `supabase/functions/_shared/monitoring.ts`; `scripts/upload-web-sourcemaps.mjs` |
| The same id on the app's call and the server's log | nmn.gl (structured logs) | Done | `supabase/functions/api/http.ts:18` (`x-request-id`) |
| Logs with levels and no private data | nmn.gl | Done | `supabase/functions/_shared/monitoring.ts` (`LogLevel`); `supabase/functions/_shared/scrub.ts:24`; `apps/mobile/src/lib/scrub.test.ts` |
| A health address and an outside check on it | architjn | Partly | `supabase/functions/api/index.ts:140`; `uptime-check.yml` is green and runs once a day since 16 Dec; Uptime Robot watches the staging website and admin more often. Gap 2 |
| Slow pages: repeated queries, waterfalls, long lists, picture and bundle size | Debugging manual; performance subagent | Partly | Web size: `scripts/check-web-size.mjs`, run in `ci.yml:36`. Server speed: `scripts/load-test.mjs`. Long lists were not checked here |
| Sign-in trouble: expired tokens, several devices | Debugging manual | Done | `apps/mobile/src/lib/authFetch.ts:11`; `supabase/tests/session_cutoff.test.sql` |
| Edge Functions: CORS, settings, time limits, what is live | Debugging manual | Done | `supabase/functions/_shared/cors.ts:35`; `scripts/required-env.test.mjs`; `BUG_PROMPT.md` item 8 |
| Make sure the code and the live database agree | Release-controller subagent | Done | `scripts/deploy-migrations.mjs`; `scripts/check-old-app-db.mjs` |
| Old app versions keep working | Release-controller subagent | Done | `supabase/functions/api/contract.test.ts`; a required check on `redesigned-2.0` (setting) |
| Walk the ideal path, then every button, menu and odd case | Day 11-12 | Done | `e2e/walkthrough.spec.ts`, `e2e/monkey.spec.ts`, `e2e/breakit.spec.ts` |
| Test every email the app sends | Day 9-12 | Partly | Not tested from end to end here. Fix: one staging send of each, when the email sequences (4.10) are built |
| Flag tests that pass only sometimes | Release-controller subagent | Partly | `playwright.config.ts:26` retries once on GitHub, so one flaky pass can hide. Fix: read the "flaky" line at the end of each run |
| Block a release when a test fails | Release-controller subagent | Done | `scripts/release-test-gate.mjs:28`; `.github/workflows/release-production.yml` |
| Go back quickly: versions, restore, old builds kept | Day 4, Day 9-12; architjn | Done | `docs/RELEASE.md:73` |
| A switch to turn a feature off without a release | architjn (blast radius) | Done | `docs/RELEASE.md:30`; `supabase/tests/app_controls.test.sql` |
| Copy of the database, and proof it can be restored | Day 11-12; architjn | Partly | `production-backup.yml` green nightly; `production-restore-test.yml` green 13 Dec (it failed 10 Dec). Photos and videos are not copied. Gap 10 |
| Read the official documents before adding a service | Day 4 | Done | `docs/integrations/razorpay-route.md` |
| Upload the code to a chat tool for help | Day 6; Stripe document | Does not apply | Refused on purpose: `BUG_PROMPT.md` item 9. Claude reads the repo itself |
| Auto-recharge off on paid tools | Day 4 | Partly | The rule is in `docs/USAGE_LIMITS.md:13`. The accounts themselves were not opened for this check |
| Ask questions, give a plan, wait for a yes | Prompt closers | Done | `CLAUDE.md` plan rules; `BUG_PROMPT.md` (a migration waits for a yes) |

## 3. Security practices

| Practice (our words) | From | State | Proof |
|---|---|---|---|
| **Secrets** | | | |
| No key in the app, website or Git | Basics; nmn.gl; Appwrite; Lovable; YouTube | Done | `scripts/secret-guard.mjs`; `scripts/scan-build.mjs`; `android-bundle-scan.yml` green 16 Dec |
| `.env` files never committed | nmn.gl; subagents | Done | `.gitignore` (`.env.*`); only `.env.example` is tracked |
| Scan the whole Git history | architjn | Partly | `.github/workflows/secret-scan.yml`: each change green, every scheduled run was red since at least 16 Nov; the 4 finds were false alarms and are listed (PR 1052, gap 1 fixed). The next scheduled run, on Monday, has not been seen yet |
| GitHub stops a push that holds a key | Lovable overview | Done | Setting: secret scanning and push protection on, both repos |
| Keys live in the server's secret store | Basics; Stripe document | Done | `supabase/functions/_shared/secrets.ts`; `supabase/migrations/20260914130000_016_vault_secrets_rpc.sql` |
| Change a key if it leaks | nmn.gl | Does not apply | Your standing rule: no key changes |
| A list of every secret and what it can do | Lovable overview | Done | `docs/KEY_RUNBOOK.md` |
| **Sign-in and sessions** | | | |
| Use a proven sign-in service and strong hashing | nmn.gl; Appwrite | Done | Supabase Auth; bcrypt limit handled in `supabase/functions/_shared/passwordRules.ts` |
| Good passwords: length, no common words | Appwrite | Done | `supabase/functions/_shared/passwordRules.ts` (12 or more) |
| Refuse passwords known from leaks | Lovable overview | Missing | `docs/SECURITY_OWASP.md:44`. Gap 8 |
| Lock after many wrong tries | architjn; Appwrite | Done | `supabase/migrations/20261006110000_088_sign_in_throttle_hardening.sql`. The lock could be turned on staff: fixed in admin PR 154 (gap 6) |
| Reset codes run out | architjn | Done | `supabase/functions/_shared/spentCode.ts`; fresh sign-in of 15 minutes in `passwordRules.ts` |
| Confirm the email address | architjn | Does not apply | People sign in with a phone code or Google |
| Sessions end, and can be ended everywhere | architjn; Lovable | Partly | Admin: 30 idle minutes, 12 hours (`admin:src/middleware.ts`). Phone and website sessions renew until signed out; ending them works (`supabase/tests/session_cutoff.test.sql`). Accepted for a consumer app |
| Server checks the session on every call | Lovable | Done | `supabase/functions/_shared/caller.ts:37`; `verify_jwt` in `supabase/config.toml` |
| Cookies hidden from scripts | Appwrite | Partly | Admin yes (`admin:src/app/api/auth/password/route.ts`). The website uses browser storage (`apps/mobile/src/lib/supabase.ts:17`). Gap 7 |
| Second step for powerful accounts | Appwrite | Partly | Money and team changes: `supabase/migrations/20261004127000_080_admin_mfa_for_money.sql`. Sign-in itself: no. Gap 9 |
| Second step on your own cloud accounts | Appwrite | Partly | Cannot be read from code. The plan still lists ImageKit and the domain account as yours to do |
| CAPTCHA or a bot check | Lovable overview; YouTube | Partly | `supabase/functions/_shared/appCheck.ts:2` is monitor only. Gap 11 |
| **Who may see and do what** | | | |
| Rules on every table | Lovable; Stripe document; YouTube | Done | Setting: 90 of 90 public tables have row rules on |
| A new table cannot appear without rules | Lovable | Done | `supabase/migrations/20261115100000_178_auto_enable_rls.sql:50`; live on staging |
| Tests that one person cannot read another's data | Lovable; MVP audit | Done | `supabase/tests/column_lockdown.test.sql`, `supabase/tests/gateway_lockdown.test.sql`; required check "money and access rules" |
| Signed-out people cannot write | MVP audit | Done | Setting: 0 write grants for signed-out callers on staging |
| Cannot open a thing by changing its id (IDOR) | MVP audit; OWASP API list | Done | `supabase/tests/chat_access.test.sql`; `supabase/tests/media_owner_paths.test.sql` |
| Roles decided on the server, least access | Appwrite; Lovable | Done | `docs/SECURITY_ROLES.md`; `supabase/tests/admin_roles_alerts.test.sql` |
| Staff see only what their role allows | Lovable | Done | Checked for five roles on staging; `admin:src/lib/home-roles.test.ts` (admin PR 154) |
| Check who has access, on a date | Lovable; debugging manual | Missing | No date in `docs/SECURITY_ROLES.md`. Gap 13 |
| Return only the fields needed | nmn.gl; MVP audit | Done | `supabase/functions/api/columns.test.ts`; `supabase/tests/column_decisions.test.sql` |
| The app talks to an API, not to the tables | nmn.gl | Done | `scripts/check-gateway-only.mjs` |
| Powerful database functions are pinned down | Supabase-architect subagent | Done | Setting: 0 such functions without a fixed search path on staging |
| Internal tools not open to everyone | Lovable; architjn | Partly | The panel needs an admin role. The website hides some pages from search (`vercel.json:38`). The staging website itself is open, with fake data only |
| **Input and output** | | | |
| Check every input on the server | nmn.gl; Appwrite; Lovable | Done | `supabase/functions/api/core.ts:272` and the checks around it; 205 check rules in the database (setting) |
| No SQL built from typed text | Appwrite; architjn | Done | Calls go through Supabase's client and database functions; `semgrep.yml` green 16 Dec |
| No script injection | architjn | Done | No raw HTML in `apps/mobile/src` (searched); the policy no longer allows inline scripts or `eval` (PR 1053, gap 7) |
| Limit the size of a request | Appwrite | Done | `supabase/functions/api/http.ts:15` (256 KB) |
| Errors tell the person nothing internal | MVP audit; architjn | Done | `supabase/functions/_shared/refusal.ts`; `supabase/functions/_shared/monitoring.ts:173` |
| Treat text typed by people as data, not orders, in AI calls | Our addition | Done | `supabase/functions/_shared/aiGuard.ts:24`; `scripts/ai-injection-live.mjs` |
| **Limits and network** | | | |
| Limits per person and per address | nmn.gl; YouTube; Lovable | Done | `supabase/functions/api/ops.ts:30`; `supabase/migrations/20261211090000_370_api_rate_spend_ip.sql` |
| HTTPS only | Appwrite; architjn | Done | `vercel.json:22`; `apps/mobile/app.json:42` |
| Only our websites may call the API from a browser | Appwrite | Done | `supabase/functions/_shared/cors.ts:35`; `supabase/functions/_shared/corsOrigins.test.ts` |
| Safety headers | Appwrite | Partly | `vercel.json:22-27`. The plan's "report only" note is out of date: the policy is enforced, and since 16 Dec (PR 1053) it no longer allows inline scripts or `eval`. Sign-in and payment pages not tried yet. Gap 7 |
| Firewall, flood protection, attack mode | Basics; Appwrite | Partly | The host's automatic protection only; the attack switch was not looked at. Fix: write in `docs/RUNBOOK.md` where the switch is |
| **Files** | | | |
| Only certain file types and sizes | Appwrite | Done | Setting: both buckets limit type and size (50 MB, 20 MB); `supabase/functions/api/media.ts:70` |
| Private files, new names | Appwrite | Done | Setting: both buckets private; `scripts/check-private-files.mjs` |
| Remove hidden location from media | Privacy (our addition) | Done in the app | `apps/mobile/src/lib/media.ts:79`, `apps/mobile/src/lib/videoMeta.test.ts`. The plan still says this is open (H38). The server does not check it |
| Malware scan | Appwrite; Kiro article | Missing | Searched; none. Gap 15 |
| **Money** | | | |
| Payment checked on the server, never in the app | Stripe document; payments subagent | Done | `supabase/functions/razorpay/index.ts:172`; `supabase/functions/_shared/paymentAmount.test.ts` |
| Payment messages must carry a valid signature | Payments subagent | Done | `supabase/functions/razorpay-webhook/index.ts:97`; `supabase/functions/money-webhook/index.ts:68` |
| The same message twice changes nothing | Payments subagent | Done | `supabase/tests/webhook_record_and_apply.test.sql` |
| Card details stay with the payment company | Payments subagent | Done | Razorpay's own form; `docs/integrations/razorpay-route.md` |
| Paid features checked on the server | architjn | Done | `supabase/tests/promotion_payments.test.sql` |
| Make the repo public to get help | Stripe document | Does not apply | Bad advice for us. See gap 3 |
| **Packages and code checks** | | | |
| Known-hole check on packages | Appwrite; Lovable overview | Partly | `scripts/audit-gate.mjs`, `weekly-audit.yml` green. GitHub's own alerts are off. Gap 4 |
| Keep packages updated | YouTube; Appwrite | Done | `.github/dependabot.yml`, weekly, with a 7-day wait |
| Package list for others (SBOM) | Lovable overview | Missing | Gap 16 |
| Automatic code scan | Appwrite | Done | `.github/workflows/semgrep.yml:46`, both repos |
| Security review before merging | Appwrite; nmn.gl; Kiro article | Done as a rule | `AGENTS.md` rule 9. It depends on the person or agent doing it; nothing enforces it |
| Red checks stop a merge | Release-controller subagent | Partly | User repo: 4 required checks, for admins too. Admin repo: none. Gap 5 |
| Attack the live system now and then | Appwrite; architjn; Lovable overview | Partly | `scripts/security-round2.mjs`, `e2e/breakit.spec.ts`; no repeat date. Gap 14 |
| Review against the OWASP lists | Kiro article | Done | `docs/SECURITY_OWASP.md`. Its notes on the content policy are out of date |
| Split big files | Knowledge base | Partly | Gap 16 |
| **Watching and recovering** | | | |
| Record who did what | Debugging manual; Kiro article | Done | `supabase/migrations/20261004123000_076_audit_throttle_live_notifications.sql:13`; cannot be edited (`supabase/tests/audit_and_throttle.test.sql`) |
| Tell the owner about attacks | Appwrite | Done | `supabase/functions/_shared/monitoring.ts` (`captureSecurityEvent`); `docs/SECURITY_ALERTS.md` |
| Watch production's safety switches | Devops subagent | Partly | `.github/workflows/production-alarm.yml`: green since 11 Dec (red 8 to 10 Dec); once a day since 16 Dec, with an alert if it has not run for 36 hours. Production monitors in Uptime Robot still to add. Gap 2 |
| Know how far one failure can spread | architjn | Done | `docs/KEY_RUNBOOK.md`; `docs/RUNBOOK.md` |
| A public address for reporting holes | Trust page (Lovable overview) | Done | `scripts/web-env-guard.test.mjs:145`. A full trust page: not needed yet |
| Encrypt sensitive data | Appwrite; architjn | Partly | Server keys are in the vault, the phone session is in the key store, and the backup is encrypted. Phone numbers and addresses rely on the host's disk encryption and the access rules. Accepted |
| Public AI tool access (MCP) | Lovable overview | Does not apply | TaskDrop offers none |

## 4. Pages that could not be opened or were not read

**Tried, refused:** the Reddit post on a security masterclass for Lovable apps.

**Not tried, because they need a sign-in or sit outside the guide:** the custom ChatGPT tools (Debugging Prompt Wizard and others), the X and LinkedIn posts, the other Reddit links, most YouTube tutorials, and the linked GitHub projects (SuperClaude, context engineering, cursor rules).

**Returned nothing:** two small GitHub link blocks and one link to another Notion page.

**Seen only as headings:** the design prompt library, app ideas, and the marketing and personality prompts. They are not about debugging or security.

Read in full: the main Notion page with every fold opened, its child page on the security audit, and the linked debugging manual, the Stripe document, the Appwrite, nmn.gl, architjn, Lovable and Kiro articles. For the one security video, the chapters and the transcript were read.

## 5. Advice in the guide we should not follow

- Making the code public, or uploading it to a chat tool.
- Changing keys as a routine. Your rule is no key changes.
- Testing in production. Staging exists for that.
