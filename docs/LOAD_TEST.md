# Load test: staging, 3 December 2026

The first load test ever run on TaskDrop (review H19). It is **small on purpose**: staging is on free plans, other work
was using it, and the timed-job service has a monthly run limit.

**Tool:** `scripts/rush-test.mjs` from a laptop in India against the staging project (Mumbai). Three fake-world test
accounts (`RUSH_PHONES`), so the browser tests' accounts were left alone. No real text messages, no money.

## Rush: many people using the app at once

A "person" here does one ordinary screen load every 4 to 6 seconds. Each step lasts 20 seconds. Times are the full
round trip from the laptop.

| People | Calls | Typical (p50) | Slowest 5% start at (p95) | Errors |
|---|---|---|---|---|
| **Run A, 09:28 UTC** | | | | |
| 10 | 40 | 329 ms | 2.2 s | 0 |
| 20 | 60 | 260 ms | 6.6 s | 0 |
| 40 | 157 | 201 ms | 1.6 s | 0 |
| 60 | 200 | 376 ms | 3.5 s | 0 |
| **Run B, 09:30 UTC** | | | | |
| 10 | 40 | 195 ms | 0.7 s | 0 |
| 20 | 71 | 254 ms | 4.1 s | 0 |
| 40 | 160 | 197 ms | 0.9 s | 0 |
| 60 | 234 | 196 ms | 1.1 s | 0 |

**Read it as:** 962 calls, none failed, and the typical answer stayed near 0.2 to 0.4 s up to 60 people. The slow
spells are real but **their cause is not known**: another merge was deploying to staging during part of each run
(09:28:45 to 09:29:29 in A, until 09:31:18 in B), which covers both slow 20-person steps. Run B's 40 and 60 person
steps ran mostly after that deploy ended.

**What it does not tell you:** the highest number the system can take. 60 people on three accounts is a floor, not a
ceiling.

## Limits: one person hammering

| Limit | Allowed | Started refusing at | Server errors |
|---|---|---|---|
| Reading (`getWallet`) | 300 a minute | call 301 | 0 |
| Writing (`touchPresence`) | 60 a minute | call 61 | 0 |
| Uploads (`createUpload`) | 20 a minute | call 21 | 0 |
| Withdrawals (`razorpayx-payouts`) | 20 a minute | call 21 | 0 |
| Payments (`razorpay`) | 30 a minute | call 30 | 0 |
| Sign-in codes for one number | 1 a minute | call 2 | 0 |
| Password guesses | | 7 of 15 refused | 0 |

While one account was being refused, another person's calls were all answered (232 of 232).

## Two faults found in the test itself, now fixed

1. The rush called `platformStats`, which only admins may use, so about 1 call in 10 "failed" and the run stopped at
   20 people. It now calls the public `platformHighlights`.
2. The sign-in code check asked to *sign in* with a number that has no account. The server answers "no account" before
   the cooldown, so the check reported that the limit did not hold. It now asks as a sign-up; the cooldown held.

Neither was a fault in the app.

## Run it again

Set the two public staging values (`EXPO_PUBLIC_SUPABASE_URL`, `EXPO_PUBLIC_SUPABASE_ANON_KEY`), then:

```
node scripts/rush-test.mjs
```

Run it when nothing is merging, and not more often than needed.
