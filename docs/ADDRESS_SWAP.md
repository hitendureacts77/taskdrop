# Web address swap: every address, the switch order, the way back

Prepared 10 Dec 2026 (launch day, lane 6, Phase 8 prep). **Nothing here has been switched.** Switch only when the owner's answer 2 allows it and the owner says "swap now" (LAUNCH_DAY_PROMPT sections 2 and 5, Phase 8). Values below are addresses and secret NAMES only; no secret value is written here.

## Target

| Name | Today | After the swap |
|---|---|---|
| `taskdrop.in` and `www.taskdrop.in` | Staging user website, served by Vercel project `taskdrop` (A 216.198.79.1, www CNAME to vercel-dns-017.com, DNS only) | Production: Cloudflare Worker `taskdrop-production` |
| `staging.taskdrop.in` | Does not exist (no DNS record) | Staging: Cloudflare Worker `taskdrop-staging` |
| `admin.taskdrop.in` | Staging admin: Vercel project `taskdrop-admin` | Production admin: Vercel project `taskdrop-admin-production` |
| `admin.staging.taskdrop.in` | Does not exist | Staging admin: Vercel project `taskdrop-admin` |

**Correction to the brief:** only TWO Cloudflare Workers exist (`taskdrop-production`, `taskdrop-staging`; checked 10 Dec through the Cloudflare API). `taskdrop-admin-production` and `taskdrop-admin-staging` Workers do not exist, which is why those workers.dev addresses answer 404. By the plan (5.12, decision 56) both admins stay on Vercel Hobby until money day. So the two admin names bind to Vercel projects, not Workers. The zone `taskdrop.in` is already ACTIVE on Cloudflare DNS (since 29 Nov).

## Facts that decide the order

- The Cloudflare token on this PC (`CLOUDFLARE_PLAN_API_TOKEN`) can read Workers and the zone but NOT DNS records (error 10000). DNS and Worker custom domains therefore need the owner's Cloudflare dashboard (or a token with DNS edit). Saved records from 28 Nov: `C:\complete taskdrop\dns-cloudflare-zone-2026-11-28.txt` (pre-swap state, still matches what resolves today).
- The build guard (`apps/mobile/variant.cjs`) lists `taskdrop.in`, `www.taskdrop.in`, `admin.taskdrop.in` as STAGING hosts. A production build with `EXPO_PUBLIC_APP_URL=https://taskdrop.in` is refused today. The code change below must merge first.
- The staging Android app has no built-in address and falls back to the constant `STAGING_SITE = https://taskdrop.in` (`apps/mobile/src/lib/taskShare.ts`, used by `links.ts` for share links and the payment return address). Left alone, after the swap staging phones would make links to PRODUCTION. Fix by an over-the-air update on the `staging` channel (JS only, allowed without asking) BEFORE the swap.
- Production's function secret `ALLOWED_ORIGINS` is set (today: the two `vercel.app` production addresses and the production workers.dev address). Staging has NO `ALLOWED_ORIGINS`, so staging falls back to `STAGING_ORIGINS` in `supabase/functions/_shared/cors.ts`, which lists `taskdrop.in`. After the swap that list would let the production website call the staging backend, so it must change.

## (a) Every place an address lives

### 1. Code (one pull request into `redesigned-2.0`, merged and checked BEFORE the swap) `[sonnet builds, opus checks]`

| File (repo `taskdrop`) | Current | Target |
|---|---|---|
| `apps/mobile/variant.cjs` `STAGING_HOSTS` | `taskdrop.in`, `www.taskdrop.in`, `admin.taskdrop.in`, `taskdrop-five.vercel.app`, `taskdrop-staging.hitendureacts.workers.dev` | `staging.taskdrop.in`, `admin.staging.taskdrop.in`, `taskdrop-five.vercel.app`, `taskdrop-staging.hitendureacts.workers.dev` (remove the three production names). Update `variant.test.cjs` |
| `apps/mobile/src/lib/taskShare.ts` `STAGING_SITE` | `https://taskdrop.in` | `https://staging.taskdrop.in` (also check `taskShare.test.ts`, `links.ts` comments) |
| `apps/mobile/src/lib/environment.ts`, `web-env-guard.mjs` `DEFAULT_ORIGIN` | `https://taskdrop.in` ("unset means staging") | `https://staging.taskdrop.in`; production still names its own origin from `EXPO_PUBLIC_APP_URL` |
| `supabase/functions/_shared/cors.ts` `STAGING_ORIGINS` | `taskdrop.in`, `www.taskdrop.in`, `taskdrop-five.vercel.app`, vercel git preview, `taskdrop-staging.hitendureacts.workers.dev` | add `https://staging.taskdrop.in`; remove `taskdrop.in` and `www.taskdrop.in`. Update `corsOrigins.test.ts` |
| `supabase/config.toml` (redirect list, line ~87) | `taskdrop.in`, `www.taskdrop.in`, workers.dev staging, admin vercel | add `staging.taskdrop.in`, `admin.staging.taskdrop.in/auth/callback`; drop the production names |
| `scripts/lib/two-person.mjs` `PRODUCTION_HOSTS` and the `endsWith('.taskdrop.in')` rule | treats every `*.taskdrop.in` as production, so it would refuse to test `staging.taskdrop.in` | production = `taskdrop.in`, `www`, `admin.taskdrop.in`; allow `staging.taskdrop.in`, `admin.staging.taskdrop.in`. Update the tests |
| `scripts/check-exposed-files.mjs` list (lines ~16-20) | `taskdrop.in`, `www.taskdrop.in`, taskdrop-five, git preview, staging workers.dev | add `staging.taskdrop.in`; `taskdrop.in`/`www` move to the production group (must answer WITHOUT noindex) |
| `scripts/test-logins.mjs` `ADMIN_URL` | staging `https://admin.taskdrop.in`, production `https://taskdrop-admin-production.vercel.app` | staging `https://admin.staging.taskdrop.in`, production `https://admin.taskdrop.in` |
| `vercel.json` host rules (lines 32-57) | `X-Robots-Tag: noindex` for host `taskdrop.in`, `www.taskdrop.in`, taskdrop-five, previews | rename the two host rules to `staging.taskdrop.in` (only matters while Vercel still serves staging); the Worker target is handled by `web-env-guard` per build |
| `.github/workflows/release-production.yml` | `ADMIN_URL: https://taskdrop-admin-production.vercel.app`; `WEB_URL: ${{ vars.PRODUCTION_WEB_URL \|\| 'https://taskdrop-production.vercel.app' }}` | `ADMIN_URL: https://admin.taskdrop.in`; set repo variable `PRODUCTION_WEB_URL=https://taskdrop.in` (also today: the fallback is a stale `vercel.app` address, set the variable to the workers.dev address now) |
| `wrangler.production.jsonc`, `wrangler.staging.jsonc` | no `routes` | add `routes` with `custom_domain: true` for `taskdrop.in` + `www.taskdrop.in` (production) and `staging.taskdrop.in` (staging), OR add them in the dashboard (Workers, Settings, Domains). Dashboard-only is fine and avoids a deploy |
| Docs: `AGENTS.md`, `CLAUDE.md` (both repos), `README.md` (admin), plan 5.10 option B, `docs/ULTIMATE_PLAN.md` accounts map | say "staging is `taskdrop.in`" | update after the swap, rebuild the plan HTML |
| Admin repo `taskdrop-admin` source | no host-coded address (checked: only docs and one e2e string). The admin is always `noindex` (`next.config.mjs`), not by host | nothing to change |

### 2. Cloudflare (owner dashboard, or a token with DNS edit)

| Item | Current | Target |
|---|---|---|
| DNS `taskdrop.in` A | `216.198.79.1` (Vercel), DNS only | removed; Worker custom domain `taskdrop.in` on `taskdrop-production` (Cloudflare makes a proxied record) |
| DNS `www` CNAME | `10023d03410c0f46.vercel-dns-017.com` (DNS only) | Worker custom domain `www.taskdrop.in` on `taskdrop-production` (or a redirect to the apex; choose one, keep `www` working either way) |
| DNS `admin` CNAME | `4403c77db35f4d7c.vercel-dns-017.com` (project `taskdrop-admin`) | CNAME value that Vercel shows for project `taskdrop-admin-production` once the domain is added there (read it with the Vercel domain config; do not guess) |
| DNS `staging` | none | Worker custom domain `staging.taskdrop.in` on `taskdrop-staging` |
| DNS `admin.staging` | none | CNAME to the value Vercel shows for project `taskdrop-admin` |
| Keep unchanged | MX `mx1/mx2.efwd.spaceship.net`, TXT SPF `include:spf.efwd.spaceship.net`, `_dmarc` TXT, 11 CAA records (cover Cloudflare's certificate CAs) | same; do not touch (the old `admin@taskdrop.in` forwarding used them; the public address is now `taskdropsupport@gmail.com`, so leave them as they are) |
| Worker workers.dev addresses | `taskdrop-production.hitendureacts.workers.dev`, `taskdrop-staging...` (both enabled, HTTP 200) | leave enabled as a fallback for 7 quiet days |
| Worker variables (names only) | both Workers hold `EXPO_PUBLIC_SUPABASE_URL`, `EXPO_PUBLIC_SUPABASE_ANON_KEY` (checked: production holds the production project, staging the staging project) | no change |
| Admin Workers | do not exist | not needed until money day |

### 3. Vercel (team `hitenduteam`)

| Project | Domains today | Target |
|---|---|---|
| `taskdrop` (staging user web, `prj_4j5lBW5qhmpl1egxznEyAQK2RzkE`) | `taskdrop.in`, `www.taskdrop.in`, `taskdrop-five.vercel.app` | remove `taskdrop.in` and `www.taskdrop.in` (it is retired at 5.12 step 10 anyway); keep `taskdrop-five.vercel.app` until 7 quiet days pass |
| `taskdrop-admin` (staging admin, `prj_AWdsUdG8vre4LLPYP1VEhsdldJqq`) | `admin.taskdrop.in`, `taskdrop-admin.vercel.app` | remove `admin.taskdrop.in`; add `admin.staging.taskdrop.in` |
| `taskdrop-admin-production` (`prj_va3GsWXgXimId660hSkdMdHgOUxf`) | `taskdrop-admin-production.vercel.app` only | add `admin.taskdrop.in` |
| `taskdrop-production` (old Vercel user web) | `taskdrop-production.vercel.app`, still answers 200 | not used for production any more (Worker is); retire at 5.12 step 10 |
| Admin env names | production admin: `ADMIN_EMAIL`, `ADMIN_SESSION_SECRET`, `API_GATEWAY_SECRET`, `SUPABASE_SERVICE_ROLE_KEY`, `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `SUPABASE_PROJECT_ID`, `NEXT_PUBLIC_SENTRY_*`, `SENTRY_*`, `IMAGEKIT_*`, `INNGEST_DASHBOARD_URL`. None holds a website address | no change. (`NEXT_PUBLIC_ADMIN_V2` is correctly absent from production; owner decided "v2 look in production" on release day: set it then, not for the swap) |

### 4. Supabase (both projects)

| Item | Staging `wjxvingpfbfvkfqhrguj` today | Production `dyzskuzqcqbexssyrrxc` today | Target |
|---|---|---|---|
| Site URL | `http://localhost:3000` | `https://taskdrop-production.vercel.app` (stale: the user website now runs on the Worker) | staging `https://staging.taskdrop.in`; production `https://taskdrop.in` (until the swap set it to the production workers.dev address) |
| Redirect list | `exp://**`, `taskdrop://**`, localhost, `taskdrop-five.vercel.app/**`, `taskdrop.in/**`, `www.taskdrop.in/**`, `admin.taskdrop.in/auth/callback`, `taskdrop-staging://**`, staging workers.dev (+ `/**`), vercel admin callbacks | `taskdrop-production.vercel.app/**`, `taskdrop-admin-production.vercel.app/auth/callback`, `taskdrop://**`, production workers.dev (+ `/**`) | staging: ADD `staging.taskdrop.in/**` and `admin.staging.taskdrop.in/auth/callback` first; REMOVE `taskdrop.in`, `www`, `admin.taskdrop.in` only after the swap is proven. Production: ADD `taskdrop.in/**`, `www.taskdrop.in/**`, `admin.taskdrop.in/auth/callback`; keep the old entries 7 days |
| Function secret `ALLOWED_ORIGINS` | not set (code default list, see section 1) | set (names the two vercel.app production addresses and the production workers.dev address) | production: add `https://taskdrop.in`, `https://www.taskdrop.in`, `https://admin.taskdrop.in`; it comes from the GitHub environment `production-database` secret `PROD_ALLOWED_ORIGINS` and `.env.all-secrets` line `PROD_ALLOWED_ORIGINS`; update both, then release (never set it by hand) |
| Google provider | enabled | enabled; its own client (differs from staging's, checked by the authorize redirect) | no change; the Google redirect is `<ref>.supabase.co/auth/v1/callback` and does not move |

### 5. Google (owner sign-in needed; no CLI is logged in on this PC)

| Item | Target |
|---|---|
| Google Cloud OAuth web client, production project `taskdrop-production`: Authorised JavaScript origins and the consent screen's authorised domain / home page / privacy / terms links | add `https://taskdrop.in`, `https://www.taskdrop.in`; consent screen domain `taskdrop.in`; legal links on `taskdrop.in` |
| Same, staging client | add `https://staging.taskdrop.in`; remove `taskdrop.in` after the swap |
| Firebase Authentication, Authorized domains (both projects) | production add `taskdrop.in`, `www.taskdrop.in`; staging add `staging.taskdrop.in` |
| reCAPTCHA Enterprise site key domain list (production key `PROD_RECAPTCHA_ENTERPRISE_SITE_KEY`; staging key `EXPO_PUBLIC_RECAPTCHA_SITE_KEY`) | production: add `taskdrop.in`, `www.taskdrop.in`; staging: add `staging.taskdrop.in`, remove `taskdrop.in` after the swap |
| Firebase browser key and Maps web key HTTP referrer limits (both projects) | same pattern: production adds `https://taskdrop.in/*`, `https://www.taskdrop.in/*`; staging adds `https://staging.taskdrop.in/*` |
| Firebase App Check (web, reCAPTCHA provider) | follows the reCAPTCHA domain list; nothing separate |

### 6. GitHub environments and the secrets file (names only)

| Where | Name | Current meaning | Target |
|---|---|---|---|
| environment `web-staging` | `EXPO_PUBLIC_APP_URL` | `https://taskdrop.in` (staging) | `https://staging.taskdrop.in` |
| environment `web-production` | `EXPO_PUBLIC_APP_URL` | production workers.dev address (the production sitemap and security.txt show it) | `https://taskdrop.in` |
| environment `production-database` | `PROD_ALLOWED_ORIGINS` | see section 4 | add the three production names |
| repo variable | `PRODUCTION_WEB_URL` | not set (workflow falls back to a vercel.app address) | `https://taskdrop-production.hitendureacts.workers.dev` now; `https://taskdrop.in` at the swap |
| `.env.all-secrets` | `EXPO_PUBLIC_APP_URL` (staging, line 113), `PROD_ALLOWED_ORIGINS` (line 485) and any production `EXPO_PUBLIC_APP_URL` | as above | same values as the GitHub secrets (one-file rule) |
| Android production build | `EXPO_PUBLIC_APP_URL` (required by the build guard) | production Android build is not made yet | `https://taskdrop.in` |
| Android staging build | none built in (falls back to `STAGING_SITE`) | `https://taskdrop.in` through the fallback | `https://staging.taskdrop.in` through the code change plus a `staging`-channel update |

### 7. Outside tools and public surfaces (owner sign-in, or checks after the switch)

| Item | Target |
|---|---|
| Razorpay live website field (activation / settings) | `https://taskdrop.in` (the payment webhook address is the Supabase function and does not change) |
| Google Play listing: privacy policy, website, account-deletion addresses | production names on `taskdrop.in` (3.1 wrote `taskdrop.in` while it was staging; 6.6 sets them again) |
| Android links: `taskdrop://` and `taskdrop-staging://` schemes only, no web app-link intent filters; `/.well-known/assetlinks.json` is 404 on the production Worker | nothing breaks. If web app links are wanted later, add the file and an `autoVerify` filter (not for launch day: feature freeze) |
| `security.txt`, `robots.txt`, `sitemap.xml`, canonical links | generated from `EXPO_PUBLIC_APP_URL` at build time: rebuild and release production after the secret changes, then check `https://taskdrop.in/sitemap.xml`, `/robots.txt`, `/.well-known/security.txt` show `taskdrop.in`. Staging must keep `Disallow: /` and the `noindex` header/tag at `staging.taskdrop.in` |
| Share links and emails | built from `EXPO_PUBLIC_APP_URL`; public contact is `taskdropsupport@gmail.com` (the apex MX is untouched) |
| Uptime Robot (owner sign-in) | "production website" to `https://taskdrop.in`; "production admin" to `https://admin.taskdrop.in`; "production server" unchanged (Supabase `app-config` URL); "staging website" to `https://staging.taskdrop.in`; "staging admin" to `https://admin.staging.taskdrop.in` |
| GitHub `uptime-check.yml` | watches the staging Supabase URL only: no change |
| `production-alarm.yml`, `production-backup.yml`, `production-restore-test.yml` | address-free: no change |
| Google Search Console | new Domain property `taskdrop.in` (the zone is on Cloudflare, so DNS TXT works), submit `sitemap.xml`; none for staging |
| Sentry, PostHog, ImageKit | PostHog "authorized URLs" and ImageKit "allowed origins" if set: add `taskdrop.in` (owner check). Sentry needs no address |
| Wording on screen | staging ribbon text and `STAGING_REPORT_EMAIL` stay (`taskdropsupport@gmail.com`) |

## (b) The exact switch order

Pre-flight (all before "swap now", none changes what people see):

1. Merge the code pull request of section 1 (staging deploys itself on merge). Run `node apps/mobile/scripts/build-guard.mjs --variant=production` with `EXPO_PUBLIC_APP_URL=https://taskdrop.in` and the production server address: it must say "all clear". Run the same with the staging server address: it must STOP (the guard must still refuse a mix).
2. Publish the staging-channel over-the-air update (new `STAGING_SITE`). Confirm on the staging phone that a shared link starts with `staging.taskdrop.in`.
3. Save a fresh export of the Cloudflare zone records (owner, dashboard: DNS, Export) next to `dns-cloudflare-zone-2026-11-28.txt`. Write down the current Vercel domain list of the three projects (section 3 above).
4. Owner adds the staging names: Worker custom domain `staging.taskdrop.in` on `taskdrop-staging`; Vercel `admin.staging.taskdrop.in` on `taskdrop-admin` plus its DNS CNAME. Supabase staging: add the two new redirect entries. Wait for certificates. Check: staging site opens with the ribbon and `noindex`, Google sign-in works on both staging names, a staging task flow works.
5. Production lists, additive only: Supabase production Site URL stays, ADD redirect entries for `taskdrop.in/**`, `www.taskdrop.in/**`, `admin.taskdrop.in/auth/callback`; Google OAuth origins, Firebase authorized domains, reCAPTCHA domains, key referrer limits (section 5); `PROD_ALLOWED_ORIGINS` updated in GitHub environment and `.env.all-secrets`.
6. Set `web-production` secret `EXPO_PUBLIC_APP_URL=https://taskdrop.in` and repo variable `PRODUCTION_WEB_URL=https://taskdrop.in`; run "Release to production" so the production Worker is rebuilt with the new address and `ALLOWED_ORIGINS` is pushed (this release uses the normal Approve link). Check on the production workers.dev address: sitemap and security.txt name `taskdrop.in`, sign-in still works.

The swap itself (owner says "swap now"), about 20 minutes, in this order so staging always has a home before production takes the name:

7. Cloudflare Workers: add custom domains `taskdrop.in` and `www.taskdrop.in` to `taskdrop-production` (remove the old A and `www` CNAME records first if Cloudflare asks). From here the production site answers on the real name. Production admin first needs step 8.
8. Vercel: remove `taskdrop.in` and `www.taskdrop.in` from project `taskdrop`; remove `admin.taskdrop.in` from `taskdrop-admin`; add `admin.taskdrop.in` to `taskdrop-admin-production`; update the `admin` CNAME to the value Vercel shows. Wait for the certificate.
9. Supabase production: set Site URL to `https://taskdrop.in`. Supabase staging: set Site URL to `https://staging.taskdrop.in`; remove the three production names from the staging redirect list.
10. Remove `taskdrop.in` and `www.taskdrop.in` from the staging Google client, reCAPTCHA list, Firebase domains and key limits (staging side only). Update the Uptime Robot monitors and the Razorpay website field. Add the Search Console property and submit the sitemap.
11. Prove it (Phase 8 point 4): sign in with Google on all four names; one full flow on `taskdrop.in`; the staging Android app still reaches staging; `taskdrop.in` has NO `noindex` and answers `Allow: /`; `staging.taskdrop.in` has `noindex` and `Disallow: /`; certificates valid on all four; `http://` and the old `*.vercel.app` / `workers.dev` addresses still load; `node scripts/check-exposed-files.mjs` passes for both groups.
12. Update the plan (5.10 option B, accounts map), rebuild `docs/ULTIMATE_PLAN.html`, commit. After 7 quiet days: drop the leftover entries (old `vercel.app` redirect entries, `taskdrop-five.vercel.app`) and retire the Vercel user-web projects (5.12 step 10).

## (c) The way back

Rollback is safe at any point up to step 12 because the old entries stay in every list for 7 days.

1. Cloudflare: delete the custom domains `taskdrop.in` and `www.taskdrop.in` from `taskdrop-production`; re-create `A taskdrop.in 216.198.79.1` and `CNAME www 10023d03410c0f46.vercel-dns-017.com`, both DNS only (values from the saved export of 28 Nov and the fresh export of step 3). The `admin` CNAME back to `4403c77db35f4d7c.vercel-dns-017.com`.
2. Vercel: add `taskdrop.in` and `www.taskdrop.in` back to project `taskdrop`; move `admin.taskdrop.in` back from `taskdrop-admin-production` to `taskdrop-admin`; remove `admin.staging.taskdrop.in` if needed.
3. Supabase staging: Site URL back to its earlier value (`http://localhost:3000`) and the three removed redirect entries back. Supabase production: Site URL back to the production workers.dev address (the old `vercel.app` value is stale; do not restore it).
4. Reverse the secrets: `web-production` `EXPO_PUBLIC_APP_URL` to the workers.dev address, `PRODUCTION_WEB_URL` likewise, `PROD_ALLOWED_ORIGINS` without the new names, then "Release to production" once to rebuild.
5. Code: revert the pull request of section 1 (it is one commit), or leave it: the new code also works with the old names as long as the staging lists still contain them. Staging phones keep `staging.taskdrop.in` links, which still resolve while step 4 of pre-flight stays in place.
6. Restore the monitors and the Razorpay website field to the old addresses.
7. Throughout, the fallback addresses `taskdrop-production.hitendureacts.workers.dev`, `taskdrop-staging.hitendureacts.workers.dev`, `taskdrop-admin-production.vercel.app`, `taskdrop-admin.vercel.app` and `taskdrop-five.vercel.app` keep working and are on the lists, so a failed swap never leaves anyone without a working address.
