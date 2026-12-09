# Usage limits: what runs out, and when to pay

Review H18. One list, looked at **every Monday** (the `Weekly package audit` workflow prints it in its run summary).
Task 7.5 stays the rule: pay only when a number says so.

## Spend caps and alerts (checked 9 Dec 2026)

Why: a security audit found that only Google Cloud and Places have a spend alert. This section covers every provider that can send a bill.
Staging and production are separate. Production is not launched, so today only staging bills anything (and today that is $0).

**The rule, in 3 lines:**
1. Free plan = already a hard stop. Nothing to set.
2. Paid plan = the spend cap must be ON before the first paid day.
3. No cap possible = a spend alert at a stated amount (small, so a mistake shows up fast).

"Checked" below means a read-only call on 9 Dec 2026 (API or connector, nothing was changed). "Not checked" means the tool in this setup could not read it.

| Provider | Plan today | Can it bill more than the plan price? | Hard cap available? | Alert available? | State today | What to do | Who |
|---|---|---|---|---|---|---|---|
| Supabase, staging | Free (checked: organization plan "free") | No, it stops (limits are enforced, then restricted) | Not needed on Free | Quota emails only | Not needed. Staging stalls near limits instead of billing | Nothing | Claude |
| Supabase, production | Free by the plan; add-ons: none (checked); organization plan not readable with the production token | No while Free. After Pro: compute is NOT covered by the cap | Pro: spend cap, on by default, covers storage, egress, Edge calls and active users. Not compute | Quota emails only. No dollar alert | Not set yet (still Free). Org plan: not checked, the token has no organization read permission | On launch day: upgrade to Pro, keep **Spend Cap ON**, add no compute add-on without a note here. Dashboard, Organization, Billing, Spend Cap | Owner |
| Vercel (admin, old projects) | Hobby (team plan not readable here; no charges found for Nov to 9 Dec) | No, Hobby pauses at its limit | Pro only (Spend Management, pause projects) | Pro only | Not needed on Hobby. Hobby is non-commercial (decision 52); Vercel retires on money day (decision 56) | Nothing now. Do NOT upgrade to Pro (decision 56). If it ever is: Team, Settings, Billing, Spend Management, budget $20, turn on "Pause production deployment" | Owner |
| Cloudflare Workers (user sites, admin) and DNS | Free for the Workers and the taskdrop.in zone (checked: zone plan "Free Website"). Workers Paid planned from money day | No on Free (stops with error 1027). On Paid: yes, pay per use | Yes: Spend Management limit (opt in). It blocks the Worker with error 1103 | Yes: budget alerts (email, informational) | Not needed on Free. Account billing page not readable with the token | On the day Workers Paid is bought: Billing, Billable Usage, add a budget alert at $10; then Spend Management, set a limit of $15 for Workers and add a notification email (not set by default) | Owner |
| Inngest, staging | Hobby (plan doc, not readable here) | Not sure on the free plan (Inngest's own page does not say what happens at 50,000 runs; staging ran out on 16 Nov, so it stops or throttles) | No dashboard cap seen | Team alert at 70% pace (plan doc) | Set, per the plan doc. Not checked: no Inngest token | Nothing | Claude |
| Inngest, production | Free organization (plan 5.4) | Same as above | Same | Same | Not checked: no token | On launch day: keep Hobby, add the 70% alert on the new organization (Billing, Usage) | Owner |
| Expo / EAS | Free (checked: account plan "Free") | No: Free accounts cannot get overage charges; builds stop until next month | Free = stops | 80% and 100% emails (paid plans) | Not needed on Free. APK builds are done locally anyway | Nothing. Before any Starter plan: Billing, Usage-based pricing, set a monthly limit | Claude |
| Sentry | Developer (free). Not checked: token has no organization read permission | No: events are dropped past the quota | "Maximum spend" is Team plan and up only | Spend notifications are Team plan and up only | Not needed on Free | Nothing now. If upgraded to Team: Settings, Subscription, On-demand budget = $0 to start | Owner |
| Google Cloud: Maps and Places | Free monthly allowance; billing account attached | Yes, if usage passes the free allowance | Places: daily request cap of 2,000 (quota, plan 5.3). Google has no dollar hard stop | Yes: budget alert (₹1,000, plan 2.2) | Set per the plan doc. Not checked: no Google sign-in here | Nothing. Optional: add a second alert at 50% so the first warning comes earlier | Owner |
| Google Cloud: sign-in, Firebase push, App Check, reCAPTCHA | Free tiers | reCAPTCHA Enterprise can bill past its free monthly assessments (not checked, confirm on Google's page) | No | Same ₹1,000 budget alert covers the whole project | Production project has its own alert (plan 5.3). Staging project: not checked | Open Billing, Budgets and alerts, make sure BOTH projects sit under an alert; add a reCAPTCHA quota alert | Owner |
| Meta WhatsApp (sign-in codes, S.6) | Not live. Each code is charged | Yes: per message, once live | Yes if paid by **prepaid credits**: sending stops at zero balance. A card or credit line has no hard stop (account spending limit applies to ads and marketing messages only) | Check in Business Suite billing | Not set: S.6 not live on production. Not checked: no billing access | Before switching on: use prepaid credits, load a small amount (suggest ₹1,000), and watch the daily code limit (`hit_sms_daily_cap`) | Owner |
| AI helper (`ai-helper`): Google Gemini via an OpenAI-style endpoint, models `gemini-3.1-flash-lite` and `gemini-3.5-flash-lite` (checked in code and server settings) | Free-tier key with no billing account behind it (code comment, `ai-helper/index.ts`) | No while no billing is attached: the free tier just refuses (it answered 503 once). Paid tier would bill | Yes: AI Studio, Spend tab, monthly spend cap per project (about a 10 minute delay) | Billing alerts on the Google billing account | Not needed on the free key. Production key: not checked (the function is not on production yet) | Keep the key free. If a paid key is ever used: AI Studio, Spend, set Monthly spend cap $5 first | Owner |
| ImageKit | Free (20 GB a month), staging account and a separate production account | No: the feature stops when the free amount is used | Free = stops | Plan doc says alerts were set on staging; ImageKit's docs show no warning email | Staging: alerts set per plan 2.2. Production: not checked, no login | Dashboard, Usage, turn on usage emails for the production account (plan 5.5) | Owner |
| Razorpay (fees only) | Test mode on staging, live mode later | Not a plan: a fee of 2% + GST per payment, and Route 0.25% per transfer, taken from the money moved | Not applicable (no bill, fees come out of payments) | Dashboard payment notifications (plan 2.2) | Not applicable. Test mode has no cost | Nothing. Only watch the settlement report | Claude |
| Loops (email sequences, task 4.10) | Not live yet. Free plan: 1,000 contacts, with sends restricted past it (their docs and pricing page differ) | No on Free: sending is restricted | Free = stops | Billing page | Not needed until 4.10 is built | Before upgrading: Billing, check the contact limit first; no card until a number says so | Owner |
| GitHub Actions | Free: both repositories are public (checked) | No: public repository minutes are free | Not needed | Billing budgets (default $0) | Not needed. Cache use is 10.5 GB of 10 GB (checked, old caches are evicted; no cost) | Nothing. If a repository ever turns private: Billing, Budgets, keep the Actions budget at $0 | Claude |
| Domain: Spaceship (taskdrop.in) | Paid yearly. Name servers now at Cloudflare | Yes, only the yearly renewal | No | Renewal emails | Not checked: no Spaceship access | Turn on auto-renew and set a calendar reminder 30 days before the renewal date. Same visit as the transfer lock and two-step sign-in (plan 2.23 step 3) | Owner |
| PostHog (production only) | Free (1 million events) | No: stops at the limit | Free = stops | Optional | Not needed | Nothing | Claude |
| Uptime Robot | Free | No | Free = stops | Not applicable | Not needed | Nothing | Claude |
| MSG91 (SMS) | Not used (WhatsApp only, S.6) | Prepaid credits only | Prepaid = stops at zero | Not applicable | Not needed | Do not load credits unless SMS comes back | Claude |

**Found while checking:** nothing is billing today. Closest to a limit: the GitHub cache (10.5 GB, public repository, no cost), Vercel deployments per day (see the table below), Inngest on staging (ran out on 16 Nov).
**Not checked (no read access in this setup):** Sentry plan, Inngest plan and usage, Cloudflare account billing, Vercel plan name, the Supabase production organization plan, everything inside Google Cloud and Meta, ImageKit, Spaceship.

### Owner steps, in click order (all amounts are suggestions: change them to fit)

1. Google Cloud console, Billing, Budgets and alerts: confirm both projects are covered by the ₹1,000 alert; add a second alert at ₹500.
2. Google AI Studio, Spend tab: keep the AI helper key on the free tier (no billing). If it ever moves to paid, set Monthly spend cap to $5 first.
3. Spaceship: turn on auto-renew, put a reminder in your calendar 30 days before renewal.
4. ImageKit (production account), Dashboard, Usage: turn on usage emails.
5. Meta Business Suite, billing, before WhatsApp codes go live: choose prepaid credits and load about ₹1,000.
6. Sentry (only if upgraded to Team): Settings, Subscription, On-demand budget, start at $0.
7. Launch day only: see the next list.

### Redo on launch day (when production goes to paid plans)

- **Supabase production:** upgrade to Pro, then Organization, Billing, confirm **Spend Cap is ON**. Compute is outside the cap, so do not add a compute add-on without writing it here.
- **Cloudflare:** when Workers Paid starts, add a budget alert ($10 suggested) and a Spend Management limit ($15 suggested, with a notification email).
- **Meta WhatsApp:** prepaid credits loaded and the daily code limit set.
- **Inngest and Sentry:** stay on their free plans; if either goes paid, set its cap or alert the same day.
- **Google Cloud:** the production project stays under the budget alert; add a quota alert for reCAPTCHA.
- **Razorpay:** switch to live mode only with payment notifications on.

### Sources (one per row)

Supabase: https://supabase.com/docs/guides/platform/spend-cap
Vercel: https://vercel.com/docs/spend-management
Cloudflare: https://developers.cloudflare.com/billing/manage/spend-management/ and https://developers.cloudflare.com/billing/manage/budget-alerts/
Inngest: https://www.inngest.com/pricing
Expo: https://docs.expo.dev/billing/plans/
Sentry: https://sentry.io/pricing/
Google Cloud budgets: https://cloud.google.com/billing/docs/how-to/budgets
Meta WhatsApp: https://developers.facebook.com/documentation/business-messaging/whatsapp/pricing/prepaid-billing/
Gemini API: https://ai.google.dev/gemini-api/docs/billing
ImageKit: https://imagekit.io/docs/how-pricing-works
Razorpay: plan decision 59 (fees); https://razorpay.com/pricing/
Loops: https://loops.so/docs/account/free-plan
GitHub: https://docs.github.com/en/billing/managing-billing-for-your-products/managing-billing-for-github-actions
Spaceship: https://www.spaceship.com (renewal settings in the domain's page; no public doc read)
PostHog, Uptime Robot, MSG91: their pricing pages (free or prepaid, no bill possible)

## The older limits table

Limits were read from each provider's own page on **3 Dec 2026**. "Used" is what could be read that day.

| Service (plan) | Free limit | Used on 3 Dec | Where to look | Upgrade when | What you buy |
|---|---|---|---|---|---|
| Supabase (Free), database | 500 MB per project | staging 62 MB (12%) | Dashboard, Reports | 350 MB (70%), **or the day real money starts** (decisions 56 to 60) | Pro, from $25 a month: 8 GB, daily backups, no pausing |
| Supabase, file storage | 1 GB | staging 24 MB, 21 files | Dashboard, Storage | 700 MB | Pro: 100 GB |
| Supabase, downloads (egress) | 5 GB a month | not readable here | Dashboard, Usage | 3.5 GB in a month | Pro: 250 GB |
| Supabase, monthly active users | 50,000 | staging 274 signed in over 30 days (test accounts) | Dashboard, Usage | 35,000 | Pro: 100,000 |
| Supabase, Edge Function calls | 500,000 a month | not readable here | Dashboard, Usage | 350,000 | Pro: 2 million |
| Supabase, live connections (Realtime) | 200 at once | not readable here | Dashboard, Reports | 150 at once | Pro: 500 |
| Supabase, database compute | smallest size, 60 connections | 26 open on staging; **staging stalled for hours after about 5,000 requests in 15 minutes (2 to 3 Dec)** | Dashboard, Reports | before real users; later, busy more than 70% for an hour a day | Compute add-on: Small $15, Medium $60 a month |
| Vercel (Hobby) | 100 deployments a day | **91 in the 24 hours to 3 Dec 08:50 UTC** (45 of them skipped builds) | Vercel, Deployments | already close: batch merges, or finish task 5.12 (staging off Vercel). Hobby is also not for commercial use (decision 52) | Pro: 6,000 a day, about $20 a month |
| Cloudflare Workers (Free) | 100,000 requests a day, 10 ms CPU each | not readable here | Cloudflare, Workers, Metrics | 70,000 in a day, or errors 1027; Workers Paid is planned for money day | Workers Paid, about $5 a month |
| Inngest (Hobby, each account) | 50,000 runs a month, 5 at once | about 16,000 a month from timers (`docs/INNGEST.md`) | Inngest, Billing, Usage; a team alert fires at 70% pace | the 70% alert in two months running | Pro, from $99 a month: 1 million runs. Try moving timers to pg_cron first |
| Expo / EAS (Free) | 15 Android and 15 iOS builds, 1,000 update users a month | not readable here | expo.dev, Usage | 12 builds or 700 update users in a month | Starter, $19 a month plus usage: 3,000 update users |
| Sentry (Developer) | 5,000 errors, 50 replays a month | not readable here | Sentry, Stats | 3,500 errors in a month **after** fixing the noisiest one | Team, $29 a month: 50,000 errors |
| GitHub Actions (public repository) | minutes free; 10 GB of caches | **caches 13.6 GB** (older ones are being thrown away) | the weekly run summary | nothing to buy: slower runs only. Delete old caches if installs get slow | not needed |
| WhatsApp sign-in codes (Meta) | no free amount: each code is charged | not live yet (plan S.6) | Meta Business, Billing | set a spending limit before switching it on | per message, price on Meta's page |
| MSG91 (SMS) | not used (WhatsApp only, plan S.6) | 0 | | only if SMS sign-in is brought back | prepaid credits |

Not in this table because they are far from any limit or have no hard one: Firebase push (free), PostHog,
ImageKit, Loops and Google Maps. Their budgets and alerts are in their own dashboards.

## When you look

1. Read the weekly run summary.
2. Open the dashboards for the rows marked "not readable here" once a month.
3. If a row passed its "Upgrade when", say so to Claude: the plan task is 7.5.
4. Update "Used" when you look.
