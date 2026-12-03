# Usage limits: what runs out, and when to pay

Review H18. One list, looked at **every Monday** (the `Weekly package audit` workflow prints it in its run summary).
Task 7.5 stays the rule: pay only when a number says so.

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
