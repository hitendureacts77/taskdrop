# TaskDrop: agent guide

TaskDrop is a live marketplace. People post a task in plain words; others nearby, or online from anywhere, send offers; the poster picks one; TaskDrop holds the money until the poster approves the work. India first (₹, UPI, Indian names and places).

Tagline: "Ask for anything. Someone gets it done for you." Tasks are **local AND remote**. No copy may suggest local-only.

## Read first

- `docs/UPGRADE_PLAN.md` is the single source of truth for the upgrade (phases, decisions, to-dos). Update it, and its changelog, when a decision changes. Tick checkboxes in the same PR as the work.
- **Do not implement a phase until the owner says "start Phase N".**
- Design work: confirm the static design and animations with the owner **before** building any clickable prototype. See `TASKDROP_REDESIGN_PROMPT.md` in the parent folder.

## Stack

- **App:** one React Native codebase, `apps/mobile`. Expo SDK 58, React Native 0.88, React 19. Runs on Android, iOS and web (`react-native-web`). Web is deployed on Vercel. EAS is for app builds only.
- **Expo has changed.** Before writing Expo code, read https://docs.expo.dev/versions/v58.0.0/ (see `apps/mobile/AGENTS.md`).
- **Monorepo:** npm workspaces + Turborepo. `packages/rules` (money constants), `packages/schemas` (Zod, shared by app and Edge Functions), `packages/supabase` (client factory), `packages/db-types` (generated).
- **Backend:** Supabase (Postgres, RLS, Edge Functions in Deno) in `supabase/`. Project ref `wjxvingpfbfvkfqhrguj`, region ap-south-1.
- **Payments:** current Plan B (9 Dec 2026): pay per task; the customer pays by Razorpay, the money settles in TaskDrop's own bank account (`money_provider = 'taskdrop_account'`), and on approval TaskDrop sends the worker's share by UPI or bank (by hand in admin Payouts now, the bank's bulk upload later; RazorpayX is dropped, owner 18 Dec 2026, its code stays switched off); commission stays with TaskDrop. The old Route flow is kept, switchable, and called **Razorpay Plan B** (`razorpay_route`). There is no wallet, top-up or withdrawal (migration 339). See `docs/design/plan-b-money/DESIGN.md (Part A)` and `DESIGN.md`. **Background jobs:** hybrid (plan 3.5c). Postgres owns the rules and money, runs its own timed jobs on pg_cron (the money sweeps, prunes, reminders, watchdogs) and writes events to an outbox; Inngest runs outside calls and retries (push, file and ImageKit clean-up, Razorpay checks) (`supabase/functions/inngest/`, `docs/INNGEST.md`). Refund retries and webhook hand-off wait for the lawyer's answer on the money flow. **Images:** ImageKit; video and documents stay in Supabase Storage.
- **Sign-in:** phone OTP, Google, Apple, username + password.
- **Admin app:** separate repo, `../taskdrop-admin` (Next.js 16, port 3001). It controls the user apps, enforced server-side.
- Rejected, do not suggest: Clerk, Stripe, Pinecone, Flutter.

## Commands

```bash
npm run web          # app in a browser, http://localhost:8081
npm run android      # Expo dev server
npm run check        # typecheck + lint + unit tests (CI runs this)
npm run test:db      # SQL money/access tests (needs DATABASE_URL)
npm run db:types     # regenerate packages/db-types after a schema change
```

Run `npm run check` before calling anything done. Run `npm run test:db` for any migration or money/permission change.

## Rules that must not break

1. **The app asks, the server decides.** Money, permissions, limits, prices and switches are always checked on the server (RLS, RPCs, Edge Functions), never only in the client.
2. **One shared database until Phase 9.** The old app, old admin and the upgrade share the Supabase project. Migrations only **add**; never drop or rename. Existing `api` operations keep their inputs and responses. Old functions (`phone-auth`, `password-auth`, `razorpay`, ...) keep working.
3. **`redesigned-2.0` is the one working branch; `main` is never altered by agents** (user and admin repos; owner, 2026-11-21). All new work goes into **`redesigned-2.0`** by a short-lived branch and PR, then the short branch is deleted. Every merge deploys **staging** by itself (`taskdrop.in`, `admin.taskdrop.in`, the staging database and functions; `.github/workflows/deploy-staging.yml`). **Production moves as one release** (owner, 2026-11-27, plan decision 57): the workflow **Release to production** (`.github/workflows/release-production.yml`, run by hand on `redesigned-2.0`) sends out the database, the functions, the website and the admin in that order, only for a commit staging already runs, and its database step still waits for the owner's Approve on the `production-database` GitHub environment. A merge never starts a production deploy: the Vercel production projects skip every build outside a release run (docs/RELEASE.md section 4a), so after a merge, run the release once staging is green. `redesigned-2.0` is the default branch and is protected like `main` was (green checks, PR only). `main` is kept as an untouched copy (it matched `redesigned-2.0` on 2026-11-21). (`upgraded-plan-changes` and `taskdrop-redesigned` were retired on 2026-10-12.)
4. **The cloud Supabase project is the test environment** (owner decision, 2026-10-20). Backend changes are tested directly on the hosted project; there is no local Supabase stack and no Docker. CI starts a throwaway database only to run the SQL tests.
5. **Stage is testing only:** fake data, the owner plus ~10 testers, free plans. No real customer data until the owner decides to launch.
6. **Secrets:** never read, print, commit or paste `.env` values. Use `.env.example` for shape. Never put a service-role or Razorpay secret key in client code.
7. **Push, open the PR and merge it without asking (owner, 2026-10-31).** Once `npm run check` passes, push the short-lived branch, open the PR into `redesigned-2.0` and merge it (`gh pr merge N --merge --delete-branch`). Do not stop to ask permission to merge, and do not poll CI: check it once when the app wakes you or at the next natural point, and if it turns red after the merge, fix it straight away. **Still ask first** before: publishing an app update to testers (OTA or EAS build), a wipe, reseed or reset, rotating or regenerating any key, anything on `main`, a production change outside a normal merge (settings, data, keys, the production-database approval), and migrations or deploys nobody asked for. The hosted project is the test environment, so reads and tests there are fine, and migrations or data changes happen when the owner has asked for that work. Never touch another session's uncommitted files: when the shared folder is on someone else's branch, work in a separate `git worktree`.
8. **Background work: pg_cron for database-only schedules, Inngest for everything that leaves the database** (owner, 2026-11-09, plan task 3.5c). A job that is one SQL function on a timer, with no outside call, runs on Supabase pg_cron through `private.run_cron_job` (listed in `private.cron_jobs`, every run written to `private.job_runs`, failures sent to the team and Sentry). Anything that calls an outside service, needs retries with back-off, or must run one person at a time runs on Inngest. The three money sweeps stay on pg_cron. Events leave the database only through `private.emit_event` (the outbox). Do not add another automation tool. One owner-approved exception (2026-11-02, plan decision 13): email sequences run in Loops (loops.so); Inngest only passes contacts and events to it. Move one job at a time, removing the old job in the same deploy as its replacement.
9. **Security review before every merge (plan task 2.6).** Before merging any pull request, run the `security-review` skill on its diff and fix every Critical or High finding first; say in the PR what it found. Never log or print a secret, phone number or email (`apps/mobile/src/lib/scrub.ts` is only the last net). Keys live only in `.env.all-secrets` and the Vercel, Supabase and Expo secret stores.

## Product rules (keep in code, copy and design)

- **Keep every existing feature**, including remote tasks. Redesign changes look and motion only.
- **Words on screen, one per thing** (review I17): **task** (not job, request or order), **offer** (not quote or bid), **worker** for the person doing the work (not helper or tasker), **customer** for the person who posted (not poster or hirer). Legal pages keep their own defined terms. `apps/mobile/src/lib/wording.test.ts` checks this.
- **No "go live" switch.** Presence is automatic: "Active now" (heartbeat every minute), "Active today", or time since last seen.
- One account does both. A mode switch flips Hire and Earn; "My Tasks" becomes "My Work", "Explore" becomes "Find work".
- Money (constants live in `packages/rules`, never hard-code): poster pays the offer + 3% service fee, held until approval; worker pays admin-set commission (currently 10%); cancelling after work starts costs the poster a 5% fine, unless the worker is late (the agreed date has passed; migration 335), then everything comes back; poster has 3 days to approve or report, otherwise auto-complete; under Plan B the worker's share is released to their bank or UPI on approval; there is no stored balance, no top-up and no withdraw.
- Privacy: only the area name shows until a worker is chosen; exact address and contacts unlock when work starts, and the address closes for the worker once the task is finished and paid (owner, 19 Dec 2026). No "verified" mark: people choose by rating and finished tasks. Users must be 18+.
- Media: photos, videos up to 60 s, proof of work files up to 50 MB.
- Legal open items: DMCA agent, legal env vars and lawyer review are still open. Do not claim compliance in copy.

## Design and UI

- Brand: water drop with a check; lowercase wordmark `taskdrop.` with a jade dot. Never a map pin.
- Colours: jade `#0E8F72` (deep `#0A6F58`) = hiring and protected money; royal blue `#2F5BEA` = earning; violet `#7F77DD` = AI writer; gold `#E0A85A` = ratings and levels; coral `#E0724A` = warnings. White text only on the deep shades (4.5:1 minimum).
- Type: Plus Jakarta Sans; money uses tabular figures. Use tokens from `apps/mobile/src/theme.ts`, never raw hex in screens.
- Light, dark and System themes. Dark must be first-class.
- One component set for all three platforms. Phone: 390x844 with the bottom tab bar. Web desktop: left side menu (`SideNav`).
- Navigation: the **iOS and Android** apps use Expo Router's native tabs (`expo-router/native-tabs`) for the five bottom tabs: the tabs are `src/app/(tabs)`, every other screen is the route `src/app/screen/[name]` in a native stack (`src/navigation/NativeRoot.tsx`), started from `index.ts`. Screens still call `useNav()` (`go`, `back`, `reset`, `params`); on phones that is `providers/NavProvider.native.tsx` on top of Expo Router, on web `NavProvider.tsx`. Object params travel in `navigation/navParams.ts`, not in the URL. The **web** build is unchanged and custom (`BottomTabBar`, `SideNav`, `ScreenHost`, started from `App.tsx`), and never loads expo-router. Do not extend expo-router or react-navigation beyond the tabs without owner approval.
- Motion should respect reduced-motion settings.

## Code style

- TypeScript strict. No `any` without a comment saying why. Validate input with the shared Zod schemas.
- Match the surrounding file's style, naming and comment density. No unrelated refactors in a feature PR.
- Platform splits use the `.web.tsx` / `.native.tsx` suffix pattern already in `components/` and `lib/`.
- Errors go through `lib/errors.ts` and `lib/monitoring.ts`. Show people plain-language messages, not raw errors.

## Open decisions (ask the owner, do not assume)

- **Native tabs and headers, decided 2026-10-18:** the owner asked for native tabs on iOS and Android, then for every screen to be a native route and for native headers on the screens that use `TopBar` (`navigation/nativeHeader.ts` lists them; `TopBar` fills in the title and right-hand control, the web keeps its in-page row). Tested on an Android phone (tabs, pushes, Back, swipe-back, sign-out, Earn mode, headers); **not run on iOS**. Other pushed screens keep their own headers. Native headers for them would change the look: ask first.
