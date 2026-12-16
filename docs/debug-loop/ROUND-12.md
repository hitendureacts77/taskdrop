# Debug and security round 12 (16 Dec 2026)

Plan tasks 2.14, 2.15, 2.19, 2.20, 2.24 and 2.25. Staging only. Production was not changed. Both repos are public, so open holes are named briefly, with no steps.

## What was merged (live on staging, not on production)

| PR | What | Closes |
|---|---|---|
| 1049 | Sentry budget: own hourly and daily limits for security events, errors and money errors. One admin alert a day (`monitoring_down`) when Sentry stops taking errors. Held-back events go to the function log | Sentry going quiet with nobody told |
| 1050 | Sign-in codes stored as keyed hashes | H48. Not yet tried with a real phone sign-in |
| 1051 | Dropped connections logged as 499 info, not as server errors. Migrations 403, 404, 405 | H45, H64, H65, L2-5 |
| 1052 | The weekly secret scan's 4 finds were false alarms, now listed. New check that the tests' public key is accepted | Gap 1 in `NOTION_GUIDE_CHECK.md`; the guest 401 flood |
| 1053 | The website no longer allows inline scripts or `eval` | Script half of H81 |
| Admin 154 | Made-up names cannot lock staff out | 2.25 F6; gap 6 |

Already fixed before today, now recorded: H69, H70, B30, B32.

## Facts worth keeping

- **Guest 401 flood.** A GitHub variable still held the old public key, so test builds sent a key the server did not know. A helper set the variable to the current public key. The last such 401 in the staging log was 02:59 UTC on 16 Dec.
- **H81 (script half).** Checked signed in on Home, Messages, Explore and Account: nothing was blocked. The sign-in and payment pages were not tried yet. The session itself is still in browser storage, so H81 stays open.
- **Sentry.** The US account stopped taking errors about 5 December (last alert fired 5 Dec). Its allowance returns about 22 December. All four alerts now exist in the EU account. Staging's switch to the EU account (2.24) is in progress in another helper's PR. Production is not changed.
- **Phone log.** Exit history shows no crashes or freezes. The start-up log has only system warnings. The screen-by-screen walk waits for you to unlock the phone.
- **ChatGPT's round** finished 16 Dec 08:34 IST. Its PR 1048 is merged.

## In PR, waiting for checks

| PR | What |
|---|---|
| 1055 | Browser tests run under the real security rule |
| 1056 | Migration 406: posting a task survives slow alert matching (found in the staging database log, 03:54 UTC) |
| 1045 | setup-node update |
| Admin 152 | Package update |

Closed for now: 1046 and 1047 (native packages need a new APK, and `@types/react` 19.3.3 breaks types). Do them by hand with the next APK build.

## Open, waiting for you

| Item | State |
|---|---|
| H55 | Recommend accept |
| B18 | Recommend accept |
| B21 | A hire waiting for the worker's UPI never ends (3 on staging since 9 Dec). Recommended: remind after 24 hours, reopen after 3 days. Your choice |
| H68 | Decided 11 Nov, not built |
| Suspended customer | Signed-in people can still see a suspended customer's open posts and send offers. Open |
| H27 | Make both repos private |
| Dependabot alerts | Off in both repos. Turn on |
| Admin repo | Required checks not set |
| Phone | Unlock it for the screen-by-screen walk |
| 2.25 | Yes or no to the Claude Security scan of the user repo (the only part left there) |

## Counts

New bugs this round: none that are new numbers. Holes closed or recorded: H45, H48, H64, H65, H69, H70, B30, B32, L2-5, plus the script half of H81 and 2.25 F6. In PR: 4. Closed for now: 2.

## Not verified

H48 with a real phone sign-in. The sign-in and payment pages under the new script rule. Staging's Sentry EU switch (not mine). Production: nothing was run there.
