# Admin end to end: check every flow, fix the logic, make it easy, finish the build

**Start words:** "start admin end-to-end" (plan task 1.41).
**Paste everything below the line into a new Claude Code session opened in `C:\complete taskdrop`.**
Written 9 Dec 2026. It does for the admin app what task 1.36 did for the user app, then finishes the admin build so the owner can run all of TaskDrop from it.

---

## 0. Who I am and what I want

I'm the owner of TaskDrop. I am not a developer. I want to run the whole of TaskDrop, the app and the backend, from the **admin app on staging** (admin.taskdrop.in, the `taskdrop-admin` Vercel project, with the staging Supabase project), without opening Supabase, Vercel, Razorpay, Inngest or code.

Three goals, in this order:

1. **Logically correct.** Every admin flow works at every step, including when it is stopped half-way, when two staff act at once, and when a user acts at the same moment. That is my main rule, the same one I set for the user app in task 1.36.
2. **Easy to understand.** I should understand any screen in five seconds: what it shows, what I should do, and what happens when I press a button. Plain words, no tech words, no codes, no table names.
3. **Complete control.** Every feature of the user app and every moving part of the backend can be seen, changed and, where possible, undone from admin. Anything I can't control from admin is a gap to build, or a clear note saying why not.

## 1. Rules you must follow (read before anything)

- Read `C:\complete taskdrop\CLAUDE.md` (model split + plan tracking) and both repos' `CLAUDE.md` / `AGENTS.md`. Follow them exactly.
- **Model split:** you (Opus) do planning, design calls, money flow, security, migrations, tricky bugs and the final check. Every regular step goes to `sonnet-worker` with a tight brief. Write the plan with each step tagged `[opus]` or `[sonnet]`.
- **Parallel sub-sessions:** split the work into independent areas (section 4) and run them as parallel sub-sessions, each in its own `wt-<name>` worktree, never two writers on the same files. Hand out migration numbers up front (look up the latest number in `Taskdrop user/supabase/migrations` first).
- **Branches:** work on short branches cut from `redesigned-2.0` in both repos; PR into `redesigned-2.0`; never touch `main`. Merge your own PRs once checks are green (don't ask me). Leave no open PRs at the end.
- **Staging only.** Production stays untouched until I say "release admin to production".
- **Staging database:** you have full access (migrations, data fixes) without asking. Still ask me first before: deleting real user data, changing money amounts or fees, anything in an outside account (Razorpay dashboard, Google, Meta), or anything on production.
- **Keep every feature.** Improve, don't remove. Change only what this prompt asks; if something looks wrong but is outside the ask, list it for me.
- **Never rotate or regenerate keys.** New secrets go only into `.env.all-secrets` and the server stores.
- **Plan tracking:** after every finished part, tick it in `Taskdrop user/docs/ULTIMATE_PLAN.md` under task 1.41, run `node scripts/build-plan-html.mjs` from `Taskdrop user`, commit both files.
- **Known traps** (from memory, check them): Vercel free tier is 100 deployments a day, so batch merges; never run many `npm ci` in parallel (copy one good `node_modules`); never `npm ci` through a `node_modules` junction; `gh pr merge --delete-branch` breaks the worktree holding that branch; e2e on port 8099 may hit an old build (set `E2E_PORT`); gstack `/verify` full run fires every Playwright spec at staging (use `--only typecheck|lint|build` plus `npm test`).

## 2. What already exists (read it, don't rebuild it)

- **Admin repo:** `Taskdrop administrator` (`hitendureacts77/taskdrop-admin`), Next.js. Pages under `src/app/(dashboard)`: alerts, catalog, copyright, crm, devices, disputes, feedback, money, needs-you, payouts, promotions, refunds, reports, reports-queue, search, security, settings, support, tasks, team, users. Admin v2 styles in `src/app/v2`.
- **Admin v2 gate:** v2 shows only when `NEXT_PUBLIC_ADMIN_V2=on` (build-time, set only on Vercel project `taskdrop-admin`) AND the `environment` control is `staging` (`src/lib/v2-gate.ts`).
- **Staff roles:** Admin, Finance, Support, Sales, Viewer. Test sign-ins `test-{admin,finance,support,sales,viewer}@taskdrop.test` (ids `fa4e0001-…-a001..a005`), sessions injected, no passwords. Harness: `npx playwright test -c e2e/v2` (see `e2e/v2/README.md`). The full env copy (with `ADMIN_SESSION_SECRET`, `API_GATEWAY_SECRET`) was in worktree `wt-v2-pass2`; check if it still exists, else rebuild `.env.local` from `.env.all-secrets`.
- **Earlier admin docs:** `Taskdrop administrator/docs/ADMIN_BUILD_PROMPT.md` (Oct Ops Console brief), `docs/admin-redesign/` (v2 design and `08-test-report.md`, bugs B1-B12).
- **User app logic:** task 1.36 (flows checked, drawings), task 1.40 and the plan section **"Understand your app"** (life of a task, "what happens when someone stops" table, money drawings). Money is **Plan B**: Razorpay only, pay per task, the TaskDrop Guarantee hold; no wallet.
- **Backend:** Supabase staging (Postgres + RLS, `admin_*` RPCs, the single `api` Edge Function with `/api/<group>/<op>`, Razorpay functions and webhooks, WhatsApp sign-in), Inngest functions + outbox, crons, reconciliation runs, Sentry, Loops emails, app controls (`app_config` switches, launch areas, emergency flag, Hunt, environment).
- **Open gap noted in Oct:** Support/Viewer/Finance could call some money RPCs (e.g. `admin_mark_payout`) at database level; the block was only in the panel. Check whether this is fixed.
- **Code graph:** `graphify-out/` exists in both repos; use graphify to find callers and links before reading files.

## 3. The work, in order

### Part A. The control map `[opus plan, sonnet gather]`

Build one table: **every thing in TaskDrop → where admin sees it → where admin changes it → can it be undone → who (which role) can do it.**

Rows come from three lists, gathered by `sonnet-worker`s in parallel and short-reported:
1. Every user-app feature and screen (from the app source and "Understand your app", not from memory).
2. Every backend part: tables that hold real state, Edge Function routes, Inngest functions, crons, webhooks, app controls, outside services.
3. Every admin page, button, server action and the RPC behind it.

Mark each row: **Covered**, **See only** (admin can view but not act), **Missing** (no admin control), **Broken**. Save as `Taskdrop administrator/docs/admin-e2e/01-control-map.md`.

### Part B. Draw every admin flow `[opus]`

Like task 1.36, draw each flow as a simple mermaid flowchart in the plan (task 1.41), in plain words. At least these flows:

1. **Getting in:** sign in, wrong person, role decides what you see, session ends, staging vs production label.
2. **Morning check:** dashboard, "Needs you", alerts, morning brief.
3. **People:** find a person, see everything about them, verify, warn, block/unblock, fix birth date, age gate, delete account (self + admin), WhatsApp sign-in problems.
4. **Tasks:** find a task, see its full story, every task state, cancel with refund, pick someone else, stuck tasks (nobody does anything), late worker, Hunt and Big Days tasks.
5. **Money:** payments in, the Guarantee hold, release to the worker's bank or UPI, refunds (full and part), failed payments and failed releases, reconciliation mismatches, fees and timing controls. There is no wallet, top-up, withdrawal or RazorpayX payout any more (migration 339): old admin money pages must say so in plain words, not show empty lists.
6. **Disputes:** opened by customer, opened by worker, evidence, decision, money moves after the decision.
7. **Trust and safety:** reports queue, chat check (rules + AI second opinion), hidden content, blocking between users, copyright.
8. **Support desk:** a ticket from open to closed, canned fixes, talking to the user.
9. **Growth:** promotions (start/stop), CRM leads, catalog and templates, feedback board, emails and notifications sent to users.
10. **App controls:** every switch and setting, launch areas, emergency flag, what each one changes in the user app.
11. **Team:** add staff, change role, remove staff, what each role can and can't do.
12. **System health:** errors (Sentry), background jobs (Inngest, outbox), crons, deploy state, audit log ("who changed what, when").
13. **Security:** devices, sessions, staff sign-in rules.

For **every step of every flow**, answer the 1.36 questions, written for admin:
- **Admin stops here** (closes the tab, network drops, presses back). What state is left? Can it be finished or undone later?
- **The user acts at the same time** (pays, cancels, edits, deletes the account). Who wins? Is anything charged twice or lost?
- **Two staff act at once** on the same person, task or payment.
- **Wrong role** tries it: is it refused in the panel AND in the database?
- **Nobody does anything:** does it sit forever, or does a timer, alert or "Needs you" item catch it?

Put the "what happens when" table for admin next to the user one.

### Part C. Check every flow as a person would `[sonnet runs, opus judges]`

For each flow, on staging, with each of the 5 test roles:
- Do it in the admin app (built-in browser, or Playwright `e2e/v2`).
- **Check both sides:** after each admin action, check the user side (taskdrop.in or the test user's data) shows the right result: blocked user can't post, refunded customer sees the refund, switched-off feature disappears, and so on.
- Check the database row and the audit log entry.

Log every problem in `Taskdrop administrator/docs/admin-e2e/02-ledger.md`: ID (A1, A2, ...), flow, step, role, what happened, what should happen, severity (money / safety / wrong result / confusing / looks), proof (screenshot path or query).

### Part D. Make it easy for me `[opus decides, sonnet builds]`

Go screen by screen (use the `ui-ux-behaves:walkthrough` and `ui-ux-behaves:review` skills) and fix:
- **Words:** plain English, no tech words, no ids unless I need to copy one. Money always in ₹ with the right paise.
- **Every screen answers three things** at the top: what this is, what needs my attention, what I can do here.
- **Every button that changes something** shows what will happen before I confirm ("This refunds ₹450 to Ravi and closes the task. Ravi gets a WhatsApp message. You can't undo this."), like the user-app alerts in task 1.40. Offer undo where it is possible.
- **Empty, loading and error states** say what happened and what to do; a failed list never looks like "nothing here".
- **Each fact once per screen** (owner rule: no repeated info).
- **Small help:** a "?" on each screen with two or three lines in plain words, and one page **"How your admin works"** inside admin that links every flow drawing.
- **Works at phone width** too.
- **My five-minute test:** write 15 everyday jobs ("refund this customer", "stop this promotion", "who blocked this person?", "turn off Hunt in one city") and check each can be done in a few clicks with no help.

### Part E. Build the gaps and fix the bugs `[split by area]`

From the control map (Missing / See only / Broken) and the ledger, write the build plan, tagged `[opus]` / `[sonnet]`. Money, roles, security and migrations are `[opus]` (or `opus-worker` when parallel). Every change:
- has a database-level role check, not only a panel check;
- writes an audit log entry;
- has a test (SQL test for RPCs, Playwright spec in `e2e/v2` for the flow);
- is checked on staging after merge, both admin side and user side.

Group the work into parallel areas (one sub-session each), for example: (1) people + safety + support, (2) tasks + disputes, (3) money + payouts + reconciliation `[opus]`, (4) app controls + growth + notifications, (5) team + security + system health, (6) words, help and "How your admin works" across all screens (runs after 1-5 merge, or owns only copy files).

### Part F. Final check `[opus]`

- Run every flow again with every role (full `e2e/v2` run on staging) and the two-sided checks.
- Re-read the control map: every row is Covered, or has a written reason.
- Every ledger item is fixed, or waiting for my decision with a clear question.
- Write `Taskdrop administrator/docs/admin-e2e/03-report.md`: what was built, what was fixed, before/after screenshots of the main screens, what is left, and my decisions.

## 4. When to stop and ask me

Collect questions and ask them **once, after Part B**, as one short list with your suggested answer for each (I'll reply "yes" or change some). Examples of things that are mine to decide: whether old admin pages go away once v2 covers them, who besides me will use admin, any money amount, fee or timing, deleting real data, anything on production. Don't stop for anything else; make the sensible call and note it.

## 5. Done means

- I can do every job in the control map from admin on staging, in plain words, without help.
- Every admin flow is drawn in plan task 1.41, and every "stops half-way / both act / wrong role / nobody acts" case gives a correct, safe result.
- Every admin action is blocked for the wrong role in the database, logged in the audit log, and shows correctly on the user side.
- All PRs merged into `redesigned-2.0`, staging redeployed, no open PRs, plan task 1.41 ticked and the plan page rebuilt.
- Final message to me: five lines max on what changed, the link to the report, and my open decisions as one list.
