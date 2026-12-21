# The reusable app-building playbook

**What this is.** Every practice that worked while building TaskDrop (October to December 2026), written so it can be used again for any other app. It is not about TaskDrop's features. It is about *how* the work was planned, built, checked, secured, released and run with Claude Code. TaskDrop names appear only as examples, in brackets.

**How to use it for a new app.** Read part 1 once. On day 1, follow part 14 ("Day 1 for a new app"). Copy the files listed in part 15. After that, open the part you need when you need it.

**Where the TaskDrop details are.** `docs/ULTIMATE_PLAN.md` (the live plan, built to `ULTIMATE_PLAN.html`), section "The playbook: how every kind of work is done", and the cards under "Cards: use these again and again".

---

## Contents

1. The ten ideas behind everything
2. One plan that runs the whole project
3. Working with Claude
4. Models, helpers and parallel sessions
5. Design
6. Building
7. Testing
8. Debugging
9. Security and secrets
10. Two copies: staging and production
11. Releasing a change, and when things go wrong
12. Store, web, email, legal
13. Money, costs and launch
14. Day 1 for a new app
15. The starter kit: files to copy

---

## 1. The ten ideas behind everything

1. **One plan is the single source of truth.** Every task, decision and result lives in one file. If it is not in the plan, it did not happen.
2. **Tick it the moment it is done.** Progress is recorded in the plan after every task, in the same change, not later.
3. **The owner decides, Claude does.** Questions only the owner can answer go in a Decisions table with a recommended answer. Everything else Claude does without asking.
4. **Design is approved before it is built.** A still picture first, then motion, then code.
5. **Keep every feature.** A redesign improves the look and feel. It never drops something people could already do.
6. **The app asks, the server decides.** No rule that matters (money, permissions, limits) lives in app code, because anyone can read app code.
7. **Two copies, nothing shared.** A test copy (staging) and a real copy (production), each with its own project in every tool and its own keys.
8. **Small, reversible steps.** Short branches, database changes that only add, releases to 20% first, roll back before fixing.
9. **Evidence before claims.** Every report says what was checked, what was only reasoned out, and what could not be verified.
10. **Spend only when a number says so.** Free plans until a limit warns. A spending stop and a budget alert on every paid tool.

---

## 2. One plan that runs the whole project

**The file.** One Markdown file (`docs/ULTIMATE_PLAN.md`) is the source. A small script (`scripts/build-plan-html.mjs`) turns it into a readable HTML page with folding sections, a progress bar and a "Waiting on you" list. Edit only the `.md`, then rebuild the `.html`, and commit both together. The HTML is never out of date.

**The shape that worked, top to bottom:**

| Section | What it holds |
|---|---|
| The plan on one page | Where we are, what is next, what is waiting on the owner. Rewritten after every big review |
| Start here | How to read a task, and the rules (see below) |
| The playbook | One row per kind of work: the rule in one line and a link to the steps |
| Staging and production | Step by step, with an "at a glance" table of which copy uses what |
| Accounts map | Every tool, both copies side by side, with IDs (never keys) |
| Security | The checks, the holes found (numbered H1, H2 ...) and their status |
| Start now: the slow track | Paperwork that takes weeks (company, bank, lawyer, store, SMS registration). Start it in week 1, beside everything else |
| Steps 1 to 7 | Finish features and freeze, make it hacker-proof, prove it with testers, get ready to market, build production, launch one city, run and grow |
| Gates | A short checklist at the end of each step. The next step does not start until every line is true |
| Future scope | Every good idea that arrives after the freeze. Shown so nothing is lost, never counted in progress |
| Architecture | How the system is built and how it grows (the scaling ladder: what to buy at each step and the number that says when) |
| Decisions | Numbered questions only the owner can answer, each with a recommended answer and a sentence to say |
| Cards | Short how-tos used again and again (release, emergency, design, testing, fits every screen) |
| What it costs, Risks, Tools to study, Skipped on purpose, Words you will see | Plain-language reference |
| Changelog | One dated line per finished piece of work, newest first |

**How a task is written.**

- A number (`2.14`), a short title, who does it (**You**, **Claude**, **Both**, **Later**), and a **Done when** line.
- Inside a task, each line is **CLICK** (the owner does it in a browser or phone), **SAY** (a sentence the owner copies to Claude, in a purple box) or **TELL** (the owner reports what they saw; a screenshot is fine).
- When finished: tick it, add `· Done <date>` to its summary, and say how it was checked. If one part could not be checked, the task stays open and says which part.
- If it waits on the owner, its summary says "waiting for your ___" so it shows under "Waiting on you".

**The rules at the top of the plan** (TaskDrop had twelve). The ones worth copying to any project:

1. Go in order and pass each gate.
2. Never paste a password, key or secret into the chat. Claude never asks for one.
3. If a screen looks different from the steps, stop and send a screenshot.
4. Claude ticks every task it finishes, by itself, in the same pull request.
5. Claude pushes, opens the pull request and merges without asking. It still asks first before: publishing an app update to testers, wiping data, rotating a key, or touching production.
6. After every new feature, check it fits every browser and screen.
7. Secrets live only in the server-side env file and the server stores.
8. A feature freeze has a **date**. After it, only fixes. A fix makes something that exists work, read or fit better; a feature is anything a person could not do before. When unsure, it is a feature.
9. Spend only when a number says so.
10. No new kind of check before launch. A new idea for a check becomes one round of the debug loop.
11. Every screen is laid out by its width, never by the device.

**Reviews that reset the plan.** Every few weeks, run a "CEO review": what is the cheapest safe path to launch? It cut features, set the freeze date, fixed the launch area, and collapsed five summaries into one page. Also run a "best-practice check": list the habits kept and the ones changed, with the reason for each, and check facts online (store rules, prices, laws) with the date checked.

**Learning from courses.** When the owner shares a course or article, Claude reads it line by line, compares it with what the plan already does, adds only what is new (marked **New**), and writes a "what was left out, and why" card. Nothing is copied that breaks a project rule.

---

## 3. Working with Claude

**Ask for a change in five parts.** Which task, which screen, what should happen, what happens to the data next, and a screenshot.

> Change request. Task: ___. Screen: ___. What should happen: ___. What happens to the data next: ___. Screenshot attached.

**Claude ends every piece of work** with what is done, how to test it, what is next, and anything skipped or not checked, in the same message.

**Eight habits:**

1. **Five-part change requests** (above).
2. **A one-page brief before any new outside service.** Claude reads the provider's official docs and writes `docs/integrations/<provider>.md`: what it is for, the calls used, how each side proves who it is (keys, webhook signatures), data stored, limits and prices, errors and retries, test plan. The owner approves it, then it is built. Auto top-up off and a spending alert on.
3. **Scope lock on risky edits.** For money, database changes, row rules, sign-in and production, Claude writes the plan and "why this will work", waits for a yes, then changes only that.
4. **Check every new package.** It exists, has real weekly downloads, is not brand new, is maintained, and works with the framework version. AI tools sometimes invent package names, and attackers register them.
5. **A fresh start after two failed tries.** Write what was learned into the bug ledger, then continue in a clean session from that entry and the plan. Each new phase (build, design, security) also starts clean.
6. **Say what was checked.** Every report separates **Checked** (ran it or read it, and where), **Inferred** (reasoned, not tested), **Not verified**. "Guarantees", "prevents", "fixes" only for something tested. Never claim legal compliance. A price or limit read off a page comes with the page.
7. **Ask until sure, but only when it matters.** Before a feature, a money or sign-in rule or a design change: up to three questions that prevent a redo. For a small change: state the one assumption and carry on.
8. **When the owner does not know:** "Pitch me three options and say which is best." Claude judges each against the design rules, the plan, the freeze, cost and platforms, and waits for the pick. The pick goes in the Decisions table.

**Memory.** Claude keeps one small file per lasting fact (who the owner is, rules they gave, project state, where things live) plus a one-line index. A rule the owner repeats twice becomes a memory with **Why** and **How to apply**. Project rules go in `CLAUDE.md` so every session reads them.

**Reusable prompts.** Big checks are written once as prompt files and run again later: full app review, security audit, secrets audit, navigation audit, hardening, refactor, desktop fit (`docs/*_PROMPT.md`, `docs/prompts/` (removed 21 Dec 2026, in git history)). A review prompt produces a numbered findings report, and the findings become plan lines.

---

## 4. Models, helpers and parallel sessions

**Who does what** (saves tokens and money):

| Model | Work |
|---|---|
| Top model (the main session) | Direction, planning, design calls, tricky bugs, security, money flow, database changes, the final check before merge |
| Mid model as a worker (`sonnet-worker`) | Building from a clear plan, copy and style edits, renames, tests, running checks, reading logs, searching code, docs, pull request housekeeping |
| Top model as a worker (`opus-worker`) | Only a complex piece that must run in parallel |

If in doubt, give it to the cheaper worker; move up only if it fails.

**How to run a big task.** Write a plan as long as it needs, each step tagged `[sonnet]` or `[opus]`. Hand each regular step to a worker with a tight brief (files, what done looks like, checks to run). Do the hard steps yourself. Check each result (diff and checks), then merge.

**Parallel sessions.** For a task with independent parts, start one session per part at the start, each in its own git worktree (`wt-<name>`). Rules that kept this safe:

- Parts that touch the same files stay in **one** session. Two writers on the same files conflict.
- Every brief repeats the owner's standing rules (design first, which browser to use, plan tracking).
- One shared device (a test phone) has a lock file with a `Holder:` line. Only the holder uses it; the holder never waits on another session.
- Delete a session once its work is merged and checked.
- Workers return a short report (what changed, checks result, anything left), never file dumps.

**Saving tokens.** Do not re-read files already read. Cut long output (`| tail -40`, grep for errors). Prefer text checks over screenshots. Keep replies short.

---

## 5. Design

**Order of work.** Static design → motion spec → owner sign-off ("build <row>") → build. Nothing is built from an unapproved design. Each design is a private page (one per screen or row), with real screenshots of what is live today next to the proposal.

**Rules that saved redos:**

- **Copy the live app's sections, labels and order** from the source code before redesigning. Never invent sections.
- **Keep every feature.** Take a feature inventory from the screens and components folders first.
- **Borrow proven patterns, rebuild them in your own components and colours.** Fix in small steps. Remix your own sections. Never hot-link outside media; ship a still image for reduced-motion and slow connections.
- **Colour carries meaning, so it never drifts.** (TaskDrop: Hire is always green, Earn is always blue, guests included.) Guard it with a test.
- **Number every design** (D1, D2 ...) so the plan, the code and the owner can refer to it.
- Use a component gallery for inspiration (21st.dev), but port the idea into your own design system.

**Fits every screen** (run after every new feature):

- 320 to 1920 wide; automatic browser tests at six widths with a check for sideways scrolling.
- Chrome, Edge, Firefox, Safari (latest); phone, tablet, laptop.
- Nothing cut off, every button reachable and tappable, text readable with bigger text and with the keyboard open.
- Laid out by width, never by device. Tablets and foldables at least "never broken".

**Website finish: basics people notice** before launch: clickable logo and contact email, working mobile menu and footer, a custom 404, no placeholder text, clear success and error messages, no sideways scroll, one heading per page, a title, description and share preview that look right on WhatsApp.

---

## 6. Building

**Branches.** Short-lived branch → pull request into the working branch (`redesigned-2.0`) → checks → merge. `main` is a protected, untouched copy. Only two long-lived branches exist.

**Before merging:** the repo's check command passes (types, lint, unit tests, contract tests, database tests), the plan line is ticked and the HTML rebuilt. Claude merges without asking once checks are green.

**Architecture habits worth copying:**

- **One front door.** All app calls go through one server function with grouped endpoints (`/api/<group>/<op>`), so limits, logging and checks live in one place.
- **Row rules in the database** (row-level security). A cross-user test proves user A cannot read or change user B's data.
- **Money moves in one database step**, and every payment message is recorded once (idempotent), with webhook signatures checked on the raw message.
- **Background work through an outbox.** The database writes an event row; one job runner (Inngest) does the slow work. No second automation tool.
- **Every list is paged; no screen asks for "everything".** Each record carries its area and city so one area can be measured and split later.
- **Fewer requests.** Batch reads; accept a short delay for other people's changes where the owner agrees.
- **Database changes only add, and go out before the code that needs them.** New migration = later timestamp + new number. Never rename a recorded one, never `db push`, never put begin/commit in a migration file.
- **Staff roles in the admin** (admin, support, viewer ...), with masked personal data for low roles and an audit row when a record is opened.

**Phone app updates.** Screens and text go out as an over-the-air update (minutes). A new store file is built only when native parts change; say why before building one.

**Test data.** A seed of fake people and tasks on staging (clear ID and phone prefixes so they are easy to find and delete). On staging, sign-in codes can show on screen for any number, so testing never needs a real SIM. Never on production.

**Code graph.** Keep a knowledge graph of the repos (graphify) so questions about structure are answered without reading every file.

---

## 7. Testing

**Layers, each run on every pull request:** unit tests, contract tests for each server endpoint, database tests (row rules, money rules) run inside a rolled-back transaction, end-to-end browser tests (including a two-person test), and a secrets scan.

**Test as every kind of person:** guest, new user, each role (buyer and seller), each staff role in the admin, and someone trying to break in.

**The real-phone ladder.** Every change goes: 1. website at phone size; 2. test app on a phone over USB; 3. the phone alone, on mobile data. After a fix found at step 2 or 3, start again from step 1.

**Only a real phone shows:** vibration and sounds, push notifications opening the right screen, camera and photo picker, status bar readability, the keyboard covering a field, thumb reach, slow data. Every round try: fresh sign-up, airplane mode mid-step, a refused permission, close and reopen (still signed in, draft kept), a reminder 2 minutes ahead, very long text, the narrowest screen, opening in about 3 seconds.

**Permissions only when needed,** each with one plain sentence saying why.

**Testing a branch with real sign-in.** If the server only accepts known web addresses, branch previews fail to sign in. Build the website locally and serve it on `127.0.0.1` instead.

**Every surface, every log.** Keep one table: each surface (website, phone app, admin, database, server functions, files, background jobs, push, payments, uptime), how it is driven, where its errors are read, and what protects it. Every debugging and security round covers all of them.

**Outside testers.** A few free invited testers first, then one small fixed-price paid round on the money paths and sign-in, and a full outside review before growing to a second city.

---

## 8. Debugging

**The debug loop** (start with "start debug round"):

1. **Pin** what is being tested (commit, build).
2. **Collect** every signal: error tracker, hosting logs, database logs, user feedback, tester notes.
3. **Sweep** every check twice.
4. **Explore** one charter (a themed walk: money, guest, admin, phone ...) plus the golden path, on all surfaces.
5. **Log** each bug in one ledger (`docs/debug-loop/LEDGER.md`), numbered B1, B2 ..., with severity.
6. **Fix one at a time, a failing test first.**
7. **Recheck on staging.**
8. **Decide:** another round, or stop because the app has settled (a written stop test). 3 to 8 rounds; if not settled by 8, review the hot spots.

**The dig-deeper ladder** when a bug resists: quick try → evidence pack (is it UI, backend or both?) → restore and re-plan → diagnostic SQL → tagged debug logs → retro. Logs before code; context before fixes. A new error is a new bug, not part of the old one.

**After every fix,** one line on what would have caught it earlier (a new test or check).

**Bug hunts.** Several agents each trace one flow end to end (money, posting, chat, sign-in, support, admin, database rules, background jobs) like a human tester, then a second pass checks their findings before anything is fixed.

---

## 9. Security and secrets

**Secrets, one rule.** Every secret lives only in one git-ignored file on the PC (`.env.all-secrets`, production values named `PROD_...`) and in the server store that needs it (function secrets, vault, sensitive host variables, build secrets). Never in app code, in a public variable name (`EXPO_PUBLIC_`, `NEXT_PUBLIC_`), in git, in the plan, in a pull request or in chat. Never printed; compare names or hashes only. A secrets scanner in CI and a pre-commit guard back it up. Keep an encrypted backup of the file offline.

**The checks, run in order, each once before launch:**

1. A short list of whole-app checks (TaskDrop had 12: row rules, server-side money checks, rate limits, CORS, headers, secrets, dependencies ...).
2. OWASP Top 10 pass, each item mapped to code.
3. A numbered hole list (H1, H2 ...) with status, kept in the plan.
4. A bug-and-security hunt across every flow.
5. A large audit run in rounds, each from a fresh session, until no FAIL is left.
6. A security scanner on the code.

**Habits:**

- Limits on every endpoint and on sign-up, posting and feedback; tighter limits for new accounts.
- Lock-screen notifications show a plain line, not personal detail.
- An age gate and account deletion (self and admin) from day one.
- Private code folders once the budget allows; branch protection on `main`.
- A monthly 10-minute security check (first Monday).
- Keys are replaced only when confirmed leaked.

---

## 10. Two copies: staging and production

- **A new project in every tool** for production (database, cloud, job runner, files, error tracker, analytics, app build service, hosting). Same login is fine; never the same keys. Nothing is copied from staging.
- **The code knows which copy it is** from one switch (app name, package, icon, server, update channel). A build guard refuses a build that mixes the two.
- **A separate test app** on the phone (`com.app.staging`) beside the real one.
- **A switchboard table** lists every value that differs between the copies and where it lives.
- **Prove they are separate** before launch: no data, key, push, update or sign-in crosses.
- **What may cross** from staging to production is written down (code and migrations only).
- Staging is hidden from search engines and shows a "Staging" ribbon.
- Production starts empty, with every test shortcut off.

---

## 11. Releasing a change, and when things go wrong

**One branch, staging by itself, production by one button.** A merge updates staging automatically (database, server, website, admin). Production gets a change only when "Release to production" is run, and it moves as one release in this order: database, server functions, website, admin. Only a commit staging already ran goes out. Phone versions go to 20% first, everyone after a quiet day.

**The urgent-fix lane** (production broken, leaking data or moving money wrongly):

1. **Roll back first** (faster than any fix). A database change is fixed forward, never by deleting.
2. Fix on a short branch with every check.
3. Test the failing steps on staging, then release at once. Only the quiet day is skipped.
4. Write it in the ledger, with what would have caught it.

**The emergency card** (written before launch, for the owner):

- Site down → roll back to the last good deploy (exact clicks written out).
- Money looks wrong → switch on maintenance mode in the admin, do not refund by hand, ask for the money totals check.
- Data broken → restore only damaged data; backups are nightly, outside the main provider, and one restore has been practised.

**Monitoring:** an error tracker on the app, server and admin with money, spike and security alerts; three uptime monitors.

---

## 12. Store, web, email, legal

- **Google Play:** listing, data-safety form checked against a scan of the code, a reviewer login, 12 testers for 14 days (ask 20, because some leave), 20% rollout. Target the current Android level.
- **Found on search and chat apps:** one heading per page, a title and description, a share preview, a sitemap, a canonical link, Search Console and Bing.
- **Moving to the real web address:** change every place that names it in one pass.
- **Email:** prove the sender domain (SPF, DKIM, DMARC), no test links, one test in a real inbox. Show only addresses on your own domain.
- **Legal:** Terms and Privacy drafted from what the code actually does (with an evidence file), a lawyer brief with the open questions, each outside service's data country listed in the Privacy Policy, a consent bar, and the data-law deadlines written in the plan.

---

## 13. Money, costs and launch

- **Choose the money flow that needs the fewest licences.** (TaskDrop: pay per task, the payment company holds the money, the app never holds a balance.) Get the "hold until approved" term in writing from the payment company. Have a fallback (a free pilot) if the answer is no.
- **Test-mode payments on staging; a ₹10 real test** on production before launch.
- **Costs:** free plans until money day, then only what launch cannot happen without. Every tool gets a spending stop and an alert. Upgrade only when a limit warns. Check terms (some free plans are for non-commercial use only) and pick hosting that allows business use for free.
- **Launch small:** one city, 2 or 3 neighbouring areas, supply side first (workers before posters). Help the first 10 of each side yourself.
- **Open the next area by numbers,** not by feel (for example: 6 of 10 tasks get an offer within 30 minutes for 4 weeks, and 3 of 10 posters return within 30 days).
- **Marketing:** warm up community accounts for two weeks before posting, write three versions of every post, no paid ads until a free post has clearly worked.
- **After launch:** 20% of time building, 40% getting attention, 40% talking to customers; one feedback loop every week; a 1 to 10 grade of the app every 30 days; weekly numbers decide whether to change the area or the kind of task, not to add features.

---

## 14. Day 1 for a new app

1. Make the folder, `git init`, two branches: `main` (protected) and one working branch.
2. Copy the starter kit (part 15). Fill `CLAUDE.md` with the project's rules and the model split.
3. Write `docs/PLAN.md` with the section shape from part 2. Put the rules at the top. Add a Decisions table and a Changelog. Build the HTML.
4. Create the one secrets file (git-ignored) and `.env.example` with names only. Add a secrets scanner to CI.
5. Make the **staging** project in each tool. Write the accounts map (IDs only).
6. Start the slow track now: company, bank, payment company, store account, any SMS or sender registration, lawyer.
7. Write the first gates: what must be true to freeze features, to call it secure, to start testers, to launch.
8. Set up checks: types, lint, unit, contract, database, end-to-end, at six screen widths.
9. Set up the error tracker and uptime monitors on staging.
10. Seed fake data on staging, with on-screen sign-in codes for testing.
11. Design first: inventory, still screens, motion, sign-off. Then build.
12. Set a feature-freeze **date** early.

---

## 15. The starter kit: files to copy

| File | What it gives a new project |
|---|---|
| `C:\complete taskdrop\CLAUDE.md` | Model split, how to run a big task, token saving, plan-tracking rule |
| `C:\complete taskdrop\.claude\agents\sonnet-worker.md`, `opus-worker.md` | The two worker agents |
| `scripts/build-plan-html.mjs` | Turns the plan `.md` into the HTML page with progress and "Waiting on you" |
| `docs/ULTIMATE_PLAN.md` | A full example of the plan shape, rules, gates, cards, decisions and changelog |
| `docs/DEBUGGING_PLAN.html`, `docs/debug-loop/` | The debug loop, the ladder, the ledger and bug-prompt templates |
| `docs/FULL_APP_REVIEW_PROMPT.md`, `docs/SECURITY_AUDIT_PROMPT.md`, `docs/SECRETS_AUDIT_PROMPT.md`, `docs/NAVIGATION_AUDIT_PROMPT.md`, `docs/HARDENING_PROMPT.md`, `docs/REFACTOR_PROMPT.md`, `docs/prompts/` (removed 21 Dec 2026, in git history) | Reusable review and audit prompts |
| `docs/SECURITY_OWASP.md`, `docs/SECURITY_ROLES.md`, `docs/KEY_SECURITY_PLAN.md` | Security templates |
| `docs/integrations/` | Examples of the one-page provider brief |
| `docs/RELEASE.md`, `docs/DEPLOY.md`, `docs/RUNBOOK.md` | Release, migration deploy and emergency routines |
| `docs/LEGAL_AUDIT.md`, `docs/LAWYER_BRIEF.md` | Legal drafting from code, and the lawyer question list |
| `docs/TESTER_RECRUITMENT.md`, `docs/PLAY_STORE.md` | Testers and store listing |

Remove TaskDrop names, IDs and addresses when copying. Never copy the secrets file.
