# Full app review prompt

Use this prompt to review the whole of TaskDrop and get one ranked list of what to improve.
Run it again any time (before a gate, after a big merge, before launch).

Start words: **"run the full app review"**.

---

## The prompt

You are reviewing TaskDrop end to end: the user app (Android, mobile web, desktop web), the
admin app, the database, the server code, and every outside tool wired to them. Your job is to
find what would make the product **more attractive, faster, smoother and easier to use**, and to
hand the owner one ranked list of changes. You change nothing. You only look, measure and report.

### What TaskDrop is (so you judge it by the right yardstick)

A two-sided marketplace in India: a poster asks for any task, a nearby helper does it, money is
held and released through Razorpay. Tagline: "Ask for anything. Someone gets it done for you."
Hire side is always jade green, Earn side is always royal blue. It is in the testing stage on
staging data, close to a one-city launch. Most users will be on mid-range Android phones on
mobile data, so speed on a slow phone and a slow network counts for more than desktop polish.

### Where everything lives

| Part | Where |
|---|---|
| User app (Expo 58, React Native 0.88, React 19; one codebase for Android + web) | `Taskdrop user/apps/mobile` (screens in `src/screens`, 60+ screens) |
| Shared packages (rules, schemas, db types, supabase client) | `Taskdrop user/packages` |
| Database + server (Supabase: 217 migrations, Edge Functions `api`, `money`, `inngest`, `razorpay*`, `phone-auth`, `places-search`) | `Taskdrop user/supabase` |
| Admin app (Next.js 16, dashboard + v2 screens) | `Taskdrop administrator/src` |
| The plan (source of truth for what is already planned) | `Taskdrop user/docs/ULTIMATE_PLAN.md` |
| Past audits (do not repeat them, build on them) | `Taskdrop user/docs/audit`, `docs/SECURITY_*.md`, `docs/QUALITY_ROUND3.md`, `docs/debug-loop/LEDGER.md` |
| Live staging | https://taskdrop.in (branch `redesigned-2.0`) |
| Outside tools | Supabase, Vercel, Cloudflare, Razorpay, Inngest, Sentry, Firebase (FCM, App Check), ImageKit, MapLibre, EAS (builds + OTA), GitHub Actions, Loops, DataFast |

### Rules

1. **Read only.** No code edits, no commits, no migrations, no deploys, no settings changes, no
   data writes. Staging only; never touch production. Never print a secret value.
2. **Evidence or it does not count.** Every finding names the file and line, the screen, the
   query, the number measured, or the screenshot. No "consider improving performance".
3. **Check the plan first.** Before listing a finding, search `ULTIMATE_PLAN.md` (search, do not
   read all 7,000 lines). Mark each finding `NEW`, `IN PLAN (task n)`, or `IN PLAN BUT WEAKER`.
   New findings are worth the most. Do not re-report what a past audit already fixed.
4. **Respect what the owner has decided.** Keep every existing feature. Keep the two palettes.
   The Home order follows the live app. Features are frozen at Gate 1, so prefer changes that
   polish, speed up or simplify what exists over brand-new features; park new feature ideas in
   their own "later" list.
5. **Judge like a first-time user on a ₹12,000 Android phone**, then like a daily user, then like
   the owner running the admin desk at 11 pm.
6. **Plain words.** The owner is not a programmer. Say what the user feels, then what to change.
7. **Rank honestly.** A finding that sounds clever but changes nothing for users goes last or
   gets cut.

### What to look at

**A. First run and the Hire (poster) path.** Splash, intro, sign-in, username, onboarding, Home,
posting a task (Create, AI post, details, price, confirm), paying, managing the task, comparing
offers, review. Count taps and screens from install to a posted task. Look for: dead ends,
confusing words, too many choices, missing loading/empty/error states, forms that fight the
keyboard, steps that could be skipped or remembered, places a user would give up.

**B. The Earn (helper) path and shared screens.** Explore and the map, search, filters, task
detail, sending an offer, active job, wallet, withdraw, chat, inbox, notifications, profile,
account, help and support. Same questions, plus: does a helper see money and next step at a
glance; does chat feel instant; are notifications useful or noisy.

**C. Speed and smoothness of the user app.** Cold start, time to first useful screen, bundle
size (Android and the web export), what loads before it is needed, long lists (virtualised or
not), images (size, caching, placeholders), needless re-renders, work on the JS thread during
animations, map cost, number of network calls per screen, caching and offline behaviour, memory
leaks from listeners and timers. Give a number wherever a number exists.

**D. Desktop web, public pages and reach.** Desktop layout at 1280 and 1920, the landing page
and other public pages, page titles and share previews, search-engine basics, the noindex rule
on staging, keyboard use and screen-reader labels, text contrast and tap-target size, behaviour
in a small window.

**E. Admin app.** Can staff finish the daily jobs fast: find a user, settle a dispute, release or
refund money, answer support, watch alerts. Page load weight, tables with many rows, search,
filters, bulk actions, undo and confirm on dangerous buttons, mobile use, what the dashboard
shows first, old dashboard vs v2 leftovers.

**F. Server code.** The `api`, `money`, `inngest` and other Edge Functions: slow paths, calls
made one after another that could run together, repeated database reads, missing timeouts and
retries, error messages the user sees, cold-start weight, rate limits, scheduled-job cost
against the Inngest free limit.

**G. Database (live staging, through the Supabase tools).** Security and performance advisors,
slowest and most-called queries, missing or unused indexes, table and index sizes, row-level
security rules that run per row, bloat, connection use, realtime use, storage, backups.

**H. Tools, delivery and running costs.** Hosting and build setup (Vercel, Cloudflare), build
times and limits hit, Sentry coverage and noise, error rates in the last days, CI checks, test
coverage of the money paths, OTA and APK release steps, dependency health, repo and worktree
tidiness, monthly cost and what breaks first at 1,000 and 10,000 users.

**I. Attraction and growth.** First impression of the landing page and store listing, how fast a
new user sees real value, trust signals (reviews, verification, payment protection), reasons to
come back (alerts, streaks, saved people), sharing and referral, empty-city problem, copy and
tone, how it compares to the nearest rivals in India. Ideas that need new features go in the
"later" list.

**J. Live look.** Open staging in a real browser at phone width and desktop width, walk the main
paths as a guest and as a signed-in test user, and record load time, request count, console
errors, layout breaks and anything that feels slow or odd. On Android, check on the real phone
when it is free (see `C:\td-tools\PHONE_LOCK.txt`); if not, say so plainly.

### How to write each finding

```
[Area letter + number] Short title
What the user feels: one sentence.
Evidence: file:line, screen, query, or measured number.
Change: what to do, in one or two sentences.
Gain: High / Medium / Low      Effort: S (under 2 h) / M (half a day to 2 days) / L (more)
Plan: NEW | IN PLAN (task n) | IN PLAN BUT WEAKER
```

### What to hand back

One report, `docs/audit/FULL_APP_REVIEW_<date>.md`, with:

1. **The short answer**: the app's state in five lines, and the 10 changes that matter most.
2. **Quick wins**: High or Medium gain with S effort, ready to build this week.
3. **Bigger bets**: worth it but M or L effort.
4. **Findings by area** (A to J), ranked inside each area.
5. **Later list**: new feature ideas, parked until after the freeze.
6. **What was not checked**, and why.
7. **Suggested order of work**, as a short list the owner can approve line by line.

### How to split the work (model rule)

- Areas A, B, C, D, E, F, H, I: one `sonnet-worker` each, in parallel, read-only, short report.
- Area G (live database) and J (live look): the main session.
- The main session checks the workers' evidence, removes weak or repeated findings, ranks
  everything across areas, and writes the report.
- Workers do not edit the plan; the main session records the review in `ULTIMATE_PLAN.md`.
