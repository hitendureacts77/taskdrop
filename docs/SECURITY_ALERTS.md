# Security alerts: what tells the owner, and how fast (plan task 2.10)

| Alarm | Where it is set | What triggers it | How it reaches you |
|---|---|---|---|
| **Security spike** | Sentry, project `taskdrop` (staging: organisation `taskdrop-eu` since 16 Dec 2026), Monitors, Alerts, "Security spike (refused logins, App Check, bad signatures, SMS limits)" (created 1 Nov 2026) | An issue tagged `security_event` (kinds: `refused_login`, `app_check_failed`, `bad_signature`, `sms_budget_hit`) that has happened at least 10 times. At most one email an hour per issue | Email to the Sentry members |
| **Sign-in codes sent, few used** | Database (migration 132) and the `sms-pumping-watch` Inngest job, every 15 minutes | 20 or more codes sent today and fewer than one in five used | Admin **Alerts** page and the team bell |
| **Daily code limit** | `hit_sms_daily_cap` (migration 132) | 80% of today's limit used, and the limit reached | Admin **Alerts** page and the team bell |
| **Self-dealing** | Migration 133 | A poster and the chosen worker share a UPI id, a bank account or an app install | Admin **Alerts** page and the team bell |
| **Money mismatch** | `nightly-reconcile` Inngest job | The 02:30 money check finds a difference | Admin Alerts page, plus a fatal Sentry issue ("Money check found N difference(s)") that the Sentry rule for fatal issues emails |
| **Sentry not taking errors** | `tellTeamOnce` in `_shared/sentryBudget.ts` (16 Dec 2026) | Sentry answers that the monthly allowance is used up, or refuses our address | Admin **Alerts** page (kind `monitoring_down`), once a day |
| **Decoy key used** | Canarytokens ("AWS keys" token, note "TaskDrop decoy file"), file `C:\complete taskdrop\.env.production-old` | Anyone uses the fake key in that file | Email to hitendureacts@gmail.com |
| **Leaked key on GitHub** | GitHub secret scanning and gitleaks (`.github/workflows/secret-scan.yml`) | A key-shaped value in a commit | GitHub email, failed check |

What the server sends to Sentry (`captureSecurityEvent`, `supabase/functions/_shared/monitoring.ts`): counts only, never a phone number, name, address or token; at most 12 events per kind and function an hour, inside a daily total, counted over all server copies with the same counter the speed limits use (`_shared/sentryBudget.ts`). The same server error goes out at most 10 times a day, or 3 times for the same payment or task. Security events, ordinary errors and money errors have separate daily totals (35, 50 and 35 on production; 12, 16 and 12 on staging). Together that fits a month of Sentry's free 5,000, but the app and the website send their own errors into the same allowance, and `fatal` errors are always sent, so it can still run out: then the alert above says so. Whatever is held back is still in the function logs. A session that simply ran out, or the public key on its own, is refused but not counted as an attack. `sms_code_sent` is sent under its own tag (`sms_event`) and is judged by the database watch above, not by the spike alert.

**Proven 1 Nov:** 15 wrong codes sent to a seed account on staging produced the Sentry issue TASKDROP-S, and the "Security spike" email reached hitendureacts@gmail.com.

**Still to do by hand (needs your decision):** a second Sentry rule for `fatal` issues if one is not already set.
