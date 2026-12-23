# SEO context: read this before any SEO work

Written 23 Dec 2026 (plan task 4.12). It holds what an agent must know to do good SEO for TaskDrop: who it is for, what
people search, which page answers what, and the weekly loop. Rules for the words are in [SEO_PROMPT.md](SEO_PROMPT.md).

**Tools.** The 52 RomeoSEO skills are installed on this PC (`~/.claude/skills`, from github.com/RomeoSEO/seo-skills,
commit d02c9dd, MIT, read before installing). To install them again: clone that repository and run `bash install.sh`.
The method follows the video "My App Makes $12K/Month: This Is My SEO Playbook" (Starter Story Build, 18 Dec 2026).

## Customers

| Who | What they want | What they type |
|---|---|---|
| Busy people and families in Hyderabad | One odd task done without calling five people | "urban company alternative in hyderabad", "furniture assembly service hyderabad" |
| People new to a city, or moving flats | A flat checked, cleaned, set up | "house shifting checklist india", "house shifting within hyderabad" |
| Small businesses, anywhere | A logo, typing, a website fix | "logo design cost in india", "data entry work" |
| Students and people earning part time, 18+ | Work with no joining fee, paid safely | "part time jobs in hyderabad daily payment", "how to earn money in hyderabad without investment" |

They are not developers and not companies buying task-management software. Other products named TaskDrop are to-do and team
tools, so our pages say plainly what this TaskDrop is (`/about`).

## Which page answers what

The searches are from Google's own suggestions for India, read on 23 Dec 2026. Suggestions show that people type the words;
they do not show how many. Real numbers come from Search Console once it is connected.

| Search | Page |
|---|---|
| taskrabbit india, taskrabbit equivalent in india, is taskrabbit available in india | `/guides/taskrabbit-alternative-india` |
| urban company alternative (in hyderabad) | `/guides/urban-company-alternative-hyderabad` |
| how to earn money in hyderabad without investment, part time | `/guides/earn-money-hyderabad-without-investment` |
| task scam, online task fraud, is online task work real | `/guides/online-task-scam` |
| hire or pay someone to stand in queue, to do errands | `/guides/pay-someone-to-stand-in-queue` |
| house shifting checklist india | `/guides/house-shifting-checklist` |
| home cleaning, tap repair, maths tutor, data entry and so on | the 14 pages under `/categories/` |
| taskdrop, what is taskdrop | Home and `/about` |

## The weekly loop: research, write, check, improve

1. **Check (automatic, Mondays).** `scripts/seo-check.mjs` reads the live site like a search engine and turns red when a
   page is blocked, broken, untitled, duplicated or linked from nowhere (`.github/workflows/weekly-audit.yml`).
2. **Read the numbers.** Search Console, last 28 days against the 28 before: pages at position 5 to 20, and pages seen often
   but clicked rarely. Skills: `seo-performance-audit`, `title-meta-ctr`.
3. **Improve before writing.** Rework the page closest to page one. Change `updated` in `guide-pages.mjs` only when the words
   really changed. Skills: `on-page-seo-review`, `search-intent-match`.
4. **Write at most one new guide a week,** only for a question no page answers. Skills: `seo-opportunity-research`,
   `seo-content-brief`, `seo-blog-writer`, `seo-content-qa`.
5. **Count sign-ups and posted tasks, not only clicks.**

Allow three to six months. Steps 2 to 5 need Search Console, which needs the real site on `taskdrop.in` (5.10, then 6.4).

## Next guides, in order

1. Furniture assembly in Hyderabad: what affects the cost.
2. Logo design in India: what changes the price and what to put in a brief.
3. How to check a flat before renting it, when you cannot visit.
4. Home tutor in Hyderabad: how to choose one.

## Not now, and why

- **City-times-category pages, thousands of generated pages:** doorway pages; Google removes them.
- **Buying links, planted Reddit posts:** against Google's and Reddit's rules. Real listings (Product Hunt, app stores,
  start-up directories) come with launch, by the owner's account.
- **Star ratings in search data:** only after there are real reviews.
- **DataForSEO:** paid, 50 US dollars at least. Google's suggestions and Search Console are enough for the first months.

## The one thing that blocks all of this

`taskdrop.in` is the test site and is hidden from Google on purpose. No page above can be found under that name until the real
site moves there ([ADDRESS_SWAP.md](ADDRESS_SWAP.md)).
