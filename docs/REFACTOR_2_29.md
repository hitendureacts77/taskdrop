# Task 2.29: tidy and speed up the code (done 11 Dec 2026)

Your rule: optimise and refactor the code first, then security. Nothing users see changed: same screens, same look, same features. 13 pull requests, all merged into `redesigned-2.0`, each green on CI before merge.

## Before and after

| Measure | Before | After |
|---|---|---|
| User app: source files over 700 lines | 26 | 12 (11 without tests) |
| User app: copied code (jscpd) | 0.55% | 0.49% |
| User app: unused files (knip) | 6 | 1 |
| User app: unit tests | 1,824 pass | 1,824 pass, 0 fail |
| Website: first page JavaScript (gzip) | 787 KB | 765 KB |
| Admin: JavaScript on every dashboard page (gzip) | 291-295 KB | 229-232 KB |
| Admin: unit tests | 392 pass | 392 pass, 0 fail |
| Staging DB: `my_task_money`, 50 tasks | 3.1 ms | 1.6 ms |
| Staging DB: `promoted_live` | 4.8-5.1 ms | 2.4-3.5 ms |

## The 13 pull requests

| Area | PR | What changed |
|---|---|---|
| Server `api` reads and writes | user 1005 | `reads.ts` 1,560 and `writes.ts` 1,001 lines split into 21 group files; money and sign-in code moved character for character |
| Staging database speed | user 1006 | Migration 384 (staging only): four functions reuse their query plan; results proven identical by hashing before and after |
| Task screens | user 1007 | Task detail, Manage task, My tasks, Active split (1,100-1,600 lines each down to 28-303) |
| Map and UI kit | user 1008 | Shared kit into 22 small files, Explore 1,445 to 281, location sheet into 5 parts |
| Task brief, My tasks board, data calls | user 1009 | 1,822 / 835 / 1,327 lines down to thin entry files; all exported names identical |
| Home | user 1010 | Home sections 1,901 to 14, desktop Home 846 to 11, Home screen 1,118 to 740; Home order unchanged |
| Dead app code | user 1012 | 4 unused components removed (about 1,000 lines) |
| AI post screen | user 1013 | 2,544 to 242 lines, one file per posting step |
| Promise slips | user 1014 | Every unawaited or misused promise in the app fixed (14 files); 4 safe hook dependency fixes |
| Website first page | user 1015 | Offer and Emergency sheets and the QR library load just after the first draw; web size budget tightened |
| Dead admin code | admin 146 | 4 unused money files and the `qrcode` package removed; 5 promise slips fixed |
| Admin long files | admin 147 | 8 files over 420 lines split; the 99 server actions are the same before and after, each keeps its own sign-in check |
| Admin page weight | admin 148 | The live-updates library loads after the page is up (about 240 KB less per page) |

## End-to-end check on the merged code

- **User app** (staging, 386 tests): 262 passed, 55 failed, 63 skipped. Every failure also fails on the commit before this work or passed when run again. None is caused by 2.29.
  - Money flows (flows131, flows132, planB): staging runs `money_provider = taskdrop_account` and the test webhook secret `STAGING_RAZORPAY_WEBHOOK_SECRET` is not set (already on your list, H11).
  - Desktop "Apply for" (5), phone-same screenshots (28), Money tab on web-phone: fail the same way before 2.29.
  - keepTask, two map tests and the map pull-up bar: flaky, passed on a second run.
- **Admin** (staging): 5 passed, 1 failed, 4 skipped. The failure is the admin password sign-in smoke test (no answer from `/api/auth/password`), the same before 2.29. Four roles skip because only the admin test login exists.

## Left for later (not done in 2.29, on purpose)

1. **Components still long because they are one big piece:** NearMap (1,119), FindWork (865), EarnTop (776), Home screen (740), PostTop (561), plus AccessScreen, MoneyScreen, ChatScreen, Hunt, ProfileScreen, AuthProvider and `phone-auth` (not touched: sign-in). Splitting them needs real sub-components, not moves.
2. **Mechanical splits to tidy:** the task screens and AI post screen pass one large bundle of values between their parts. A later pass can turn them into named sub-components.
3. **17 hook dependency warnings** left alone because adding the dependency would re-run a fetch or effect (listed in PR 1014).
4. **Sentry** is the biggest piece of every admin page (about 380 KB); loading it later would miss early errors. Your call.
5. **Website `__common` chunk** (60 KB gzip) loads on the first page; shrinking it needs a build setting change.
6. **Staging stalls:** every slow DB call also has maximums near 8 seconds, even a single read. That is waiting (likely the small staging instance or locks), not the queries.
7. **70 "unused" indexes** on staging were not dropped: staging traffic is too low to trust that.
8. **Admin server-action boilerplate** (sign-in and rate-limit lines repeated in each action file) stays, because the endpoint security check requires each file to have them.

## What this unblocks

The security work on the code may now start: the Claude Security scan (2.25), the six holes (2.18), the audit prompt (2.20) and the AI attacker (2.16).
