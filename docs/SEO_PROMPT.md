# SEO prompt: finish search optimisation for TaskDrop

Written 21 Dec 2026 from a live check of production, not from a generic checklist. Paste it into a session started in
`C:\complete taskdrop`. Steps marked `[opus]` are done by the main session, `[sonnet]` by `sonnet-worker`.

## Goal

A person in India who searches for a kind of help ("tap repair", "maths tutor", "logo design") can find a TaskDrop page
that answers them, and Google can reach, read and title every public page correctly. Everything is true: no invented
prices, reviews, numbers, cities served or promises.

## What is already right (do not rebuild)

Unique titles and descriptions, canonical links, share tags, `robots.txt`, `sitemap.xml`, real 404s, noindex on app
screens and on staging, and eight static public pages (task 4.3). Fees come from `packages/rules`.

## What is wrong (found 21 Dec)

| # | Finding | Why it matters |
|---|---|---|
| F1 | Google renders Home and sees the title **"Sign in · TaskDrop"**: the app replaces the good title | Home is the strongest page and shows up as a sign-in screen |
| F2 | Home links to the legal pages but not to How it works, Earn, Categories, Safety or Help | Google finds those pages only through the sitemap and treats them as unimportant |
| F3 | All 14 categories share one page with one line each | Nothing can rank for what people really search for |
| F4 | No page says where nearby tasks start (Hyderabad, decision 38) | Local searches have nothing to match |
| F5 | No place to put the Google and Bing ownership codes | Blocks task 6.4 |
| F6 | Business data for Google is only a name and a logo; `/get` has two main headings; Home's description says "Helpers" | Small, cheap fixes |
| F7 | `taskdrop-production.vercel.app` still serves an old copy, open to Google | Duplicate site. **Owner's decision, not code** |

## Rules

1. Words: task, offer, worker, customer. Never job, quote, helper, poster, wallet, withdraw, insured, guaranteed.
2. Never local-only: every page that says "nearby" also says "online" where that is true.
3. No rupee amounts, response times, worker counts, ratings, reviews or "best/No. 1" claims. Percentages only from `FEES`.
4. No doorway pages: no city-times-category pages, no area pages, no page whose text is another page with one word changed.
5. Staging stays hidden: noindex, no canonical, no sitemap, no structured data. Never add a `taskdrop-production` host rule
   for `X-Robots-Tag` to `vercel.json`: `cloudflare-headers.mjs` copies that host's rules onto the real production site.
6. No new inline script (the site's CSP names scripts by hash). No new dependency. No new design: the category and city
   pages use the approved template of task 4.3.
7. Left out on purpose: `llms.txt` and `keywords` tags (Google does not use them), `lastmod` (a build date on every page is
   not a real change date), star ratings in search data (there are no real reviews yet), indexing people's tasks or profiles (privacy).

## Steps

**1. `[opus]` Home's title and links (F1, F2, part of F6).** On the web, the first screen at `/` keeps `SITE_TITLE`; the
same screen anywhere else keeps "Sign in". The website footer of that screen links to every main public page with real
`<a href>` links; the phone apps are unchanged. `/get` has one main heading.

**2. `[sonnet]` Category pages and the Hyderabad page (F3, F4).** `/categories/<slug>` for each category except "Other",
plus `/hyderabad`. Each has its own: title (45 to 65 characters), description (120 to 160), one h1, lead, what you can ask
for, what to write in your post, what changes the price (reasons, never amounts), how to pick an offer, 3 questions with
answers, 3 related categories. At least 300 words that appear on no other category page. `/categories` links to all of
them; they are not in the top menu. Breadcrumb: Home / Categories / this page.

**3. `[sonnet]` Head and search data (F5, rest of F6).** Ownership codes from `GOOGLE_SITE_VERIFICATION` and
`BING_SITE_VERIFICATION` (production Home only, format checked, absent when unset). Richer Organization and WebSite data
using only public facts. `<noscript>` links to the public pages. "Workers send offers".

**4. `[opus]` Review.** Read every new sentence against the rules, check overlap between pages by measurement, look at the
pages at phone and desktop width, run the security review.

**5. `[sonnet]` Plan.** Update `ULTIMATE_PLAN.md` (4.3 and 6.4, changelog) and rebuild the HTML.

**6. `[opus]` Ship.** `npm run check`, PR into `redesigned-2.0`, merge, check staging. Production goes with the next
release, which is the owner's Approve.

## Done when

- A production build, opened as Googlebot, shows Home titled "TaskDrop · Ask for anything..." with links to all main public pages.
- The sitemap lists every public page, each answers 200 with one h1, its own title, description and canonical link.
- No two category pages share more than a third of their main text.
- Staging still says noindex everywhere. All checks pass.

## Only the owner can do

- Approve the production release.
- Decide on F7 (switch the old Vercel copy off).
- Move `taskdrop.in` to production at launch (5.10). **Google ranking work really starts then**: a `workers.dev` address is
  temporary, so do task 6.4 (Search Console, Bing) after the move, not before.
- Google Business Profile (4.4).
