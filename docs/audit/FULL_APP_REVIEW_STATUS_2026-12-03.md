# Full app review: status of the unticked findings, 3 December 2026

The 111 findings of `FULL_APP_REVIEW_2026-11-30.md` that had no ticked box in `../APPLICATION_ANALYSIS_AND_IMPROVEMENT.md`, checked against the code on `redesigned-2.0` (app `00650e3f`, admin `c61e648`).

**How it was checked:** by reading the code, with read-only queries on the staging database for the database findings. Nothing was run on a phone or in a browser unless the proof says so, and nothing was changed. The 68 findings already ticked were not checked again.

| Result | Count |
|---|---|
| Fixed | 4 |
| Partly done | 33 |
| Open | 66 |
| No change needed | 6 |
| Cannot tell from code | 2 |

**Later on 3 Dec:** A3 and A15 were built and A2 partly built; their rows and the counts above show that. B5, F5 and I5 were also built that day by another session (PRs 795, 793, 792); their rows and the counts here do not show that.

## A: First run and the Hire path

| ID | Status | Gain | Finding | Proof, and what is left |
|---|---|---|---|---|
| A2 | Partly done | High | Guest hits account wall after all post steps, then birth date, username, name | Done 3 Dec: the guest finish asks only the username, no About you page. Left: the 18+ birth-date step is its own screen (not changed) |
| A3 | Fixed | High | New account still walks through a 6-step setup | Done 3 Dec: Welcome and Done pages removed, referral code moved to About you (apps/mobile/src/screens/OnboardingScreen.tsx) |
| A4 | Open | Medium | How TaskDrop works opens full screen right after account setup | apps/mobile/src/components/WalkthroughHost.tsx:20-63; apps/mobile/src/screens/OnboardingScreen.tsx finish() ~205-225 never marks it seen |
| A5 | Open | Medium | Continue as guest is still the last, quiet outlined door on sign-in | apps/mobile/src/screens/AccessScreen.tsx:852 (primary), :931 (Username door), :945-966 (guest) |
| A11 | Partly done | Medium | Review screen has no Not now link after releasing money | A close X (back) exists on phone, since before the review: apps/mobile/src/screens/ReviewScreen.tsx:274-277. Left: no Not now, submit still go('myTasks') not reset, :147 |
| A12 | Open | Medium | Greyed Continue buttons give no reason | apps/mobile/src/screens/AiPostScreen.tsx:1963,1967; apps/mobile/src/screens/OnboardingScreen.tsx:404 (username step does show inline errors) |
| A13 | Open | Low | Post When step still has a three-sentence explanation | apps/mobile/src/screens/AiPostScreen.tsx:1470 |
| A14 | Open | Low | Nothing is paid now is still repeated before the post button | apps/mobile/src/screens/AiPostScreen.tsx:1536, 1924, 1938 |
| A15 | Fixed | High | No Review and post shortcut from the price step onward | Done 3 Dec: link on Budget, Where and Extras once price and place are set (apps/mobile/src/screens/AiPostScreen.tsx) |
| A16 | No change needed | Low | Home composer opens the post screen; report asked to keep the design | Report: leave design, measure on phone first. Chips already carry text: apps/mobile/src/components/HomeSections.tsx:256,306,383. Phone timing not done |
| A17 | Open | Low | Just posted ticker still sits above the composer on phone Home | apps/mobile/src/components/HomeSections.tsx:492-493 |
| A18 | Open | Low | Username page still says once you set a password, in two places | apps/mobile/src/screens/OnboardingScreen.tsx:301; apps/mobile/src/screens/PickUsernameScreen.tsx:97 |
| A19 | Partly done | Low | Money step verbs differ between walkthrough, buttons and toasts | Done (PR 680): Approve wording apps/mobile/src/screens/ConfirmScreen.tsx:214 = ActiveScreen.tsx:559; toast lib/payStep.ts:64. Left: lib/walkthrough.ts:39 Choose this offer vs CompareScreen.tsx:501 Choose offer vs TaskManageScreen.tsx:1095 Hire and pay |
| A20 | Open | Low | Payment screens still name Razorpay (owner choice); staging banner by design | apps/mobile/src/screens/EscrowScreen.tsx:384, 417, 466 |
| A21 | No change needed | Low | Splash holds 2.6 s on a fresh install; report allowed keeping it | apps/mobile/src/screens/SplashScreen.tsx:93 unchanged; finding says keep as is, or cut (listed as low value) |

## B: Earn path and shared screens

| ID | Status | Gain | Finding | Proof, and what is left |
|---|---|---|---|---|
| B5 | Open | Medium | Opening a notification makes 2-3 calls in a row before showing | apps/mobile/src/lib/openNotification.ts:44-62 (getTask, listMyAssignments, attachPosters) |
| B6 | Open | Medium | Two offer forms still end on different screens | apps/mobile/src/screens/TaskDetailScreen.tsx:562 go('orders') vs :1182-1186 go('myTasks'). Note: myTasks in Earn is My Work, not the poster list (MyTasksScreen.tsx:97) |
| B7 | Partly done | Medium | Work for you duplicates Find work; weak error state | Done (PR 726): server ranks by skills, row label, MyQuotesScreen.tsx:20-22,129. Left: toast-only error :50-51 then shows no-match text, no retry or near-me; Profile row ProfileScreen.tsx:67 |
| B12 | Open | Medium | Alerts cannot be tuned or grouped | apps/mobile/src/screens/NotificationsScreen.tsx:225-226,332 (flat feed, Unread/All); no alert settings. Server already limits message alerts to 1 per task per 10 min (migration 176:74) |
| B13 | Partly done | Medium | Inbox does not update by itself for every new message | Already refetches on notification pings (was true at review too): providers/SyncProvider.tsx:40-51, InboxScreen.tsx:63. Left: follow-up messages within 10 min send no ping (migration 176:74); CrewScreen.tsx:52 still polls |
| B14 | Open | Low | Wallet hero uses raw white hex; tab still called Wallet | apps/mobile/src/screens/MoneyScreen.tsx:207,210,293,631; components/BottomTabBar.tsx:45; app/(tabs)/_layout.tsx:76 |
| B15 | Open | Low | Old withdrawals block still titled just Withdrawals | apps/mobile/src/screens/MoneyScreen.tsx:554-559 (shows only when old rows exist, as before; rename not done) |
| B16 | Open | Low | Profile rows share an icon (Ideas and Promotions) | apps/mobile/src/screens/ProfileScreen.tsx:61,69,77 all/both 'trending'. The repeated rows are per mode, so only one list shows |
| B17 | Partly done | Medium | List screens have thin screen-reader names | Done: MyQuotesScreen.tsx:129 (PR 726). Left: no accessibilityLabel in Inbox, Saved, Crew, Disputes, Ideas screens; no list-wide pass on shared cards |
| B18 | Partly done | Medium | Failed loads only flash a toast on some screens | Done: SavedScreen.tsx:85 (PR 775), DisputesScreen.tsx:80 (PR 777), RegularsScreen.tsx:210 (PR 774). Left: MyQuotesScreen.tsx:50-51; PublicProfileScreen.tsx:80-110 shows not available on failure, no retry |
| B19 | Fixed | Low | Search had no loading or empty state | apps/mobile/src/screens/SearchScreen.tsx:323 (Searching...); components/MapFilterParts.tsx:389-393 (No jobs yet); PR 686 |
| B20 | No change needed | Low | Offer below minimum: message under the box | Finding was wrong: note renders under the amount, apps/mobile/src/screens/TaskDetailScreen.tsx:421-422,1080 (since 16 Nov, PR 391) |
| B21 | Partly done | Low | Help and Support screens overlap | Done (PR 731): one shared article list; Support is the no-account page, SupportScreen.tsx:24-27. Left: in-app links still open Support, HelpScreen.tsx:99, AiPostScreen.tsx:1940 |
| B22 | Open | Low | Sample card / sample task messages still in the code | apps/mobile/src/screens/HomeScreen.tsx:739-742; TaskDetailScreen.tsx:107,124,239 (sample fallback still ships), 528, 538 |

## C: Speed

| ID | Status | Gain | Finding | Proof, and what is left |
|---|---|---|---|---|
| C9 | Partly done | Medium | My Tasks, Messages, Notifications and other long lists are not virtualised | Done: Chat thread is now an inverted FlatList (0ed02fbd, PR 716); Ideas pages 30. Left (all in apps/mobile/src/screens): MyTasksScreen.tsx:553 phone list is shown.map with no paging (Show more is desktop only, :599); InboxScreen.tsx:116/130, NotificationsScreen.tsx:333/339, SavedScreen.tsx:123 are still ScrollView + map. ScreenList is used only by Home and Explore |
| C11 | Open | Medium | Map bottom bar and other animations run on the JS thread every frame | apps/mobile/src/components/MapSheet.tsx:43-44 still animates height with useNativeDriver:false; 14 non-native animations remain (kit.tsx:200, Walkthrough.tsx:105, SwipeScreen.tsx:82, HomeSections.tsx:1280 etc.) |
| C12 | Open | Medium | Sentry session replay and profiling are on for every Android session | apps/mobile/src/lib/monitoring.ts:87 profilesSampleRate 0.5, :93 replaysOnErrorSampleRate 1.0, :97 mobileReplayIntegration; only the 5% session rate can be set by env (:40-44). No phone measurement found in docs |
| C14 | Open | Low | Money animation updates the whole app state 24 times in half a second | apps/mobile/src/providers/AppStateProvider.tsx:112-128 roll() unchanged: 24 setS ticks every 22 ms, interval created inside the setS updater; still called from ConfirmScreen.tsx:144 and WithdrawScreen.tsx:155,174 |
| C15 | Open | Medium | "My" lists load up to 500 rows with no paging | supabase/functions/api/reads.ts:4 MY_LIST_MAX=500, used by listMyTasks/listMyBids/listMyAssignments (:360-382), no page or offset argument; apps/mobile/src/data/api.ts:115-120 passes none. Only the knock-on part is eased: a ping now refetches just the front screen (C6, cbeccb08) |
| C16 | Open | Low | Android release build leaves resource shrinking off | No enableShrinkResourcesInReleaseBuilds or expo-build-properties in apps/, scripts or package.json; android/ is generated and git-ignored (apps/mobile/.gitignore:41), so the default (false) applies. The local build folder outside the repo was not checked |
| C17 | Open | Low | Map face pins use plain React Native Image and re-download on new signed links | apps/mobile/src/components/MapMarkers.tsx:2 imports Image from react-native; :260-261 source={{ uri: photoUri }} (no expo-image / imageSource). JobsMap.tiles.tsx:321 and MapPicker.tiles.tsx:235 are also plain Image (those two are map tiles, not faces) |
| C18 | Partly done | Medium | Realtime channel has no error handling or retry of its own | Done: apps/mobile/src/lib/live.ts:63-69 status callback; on rejoin it clears reused reads and sends 'resync', which the open chat uses to catch up (data/api.ts:548). Left: CHANNEL_ERROR/TIMED_OUT ignored (no reopen, relies on supabase-js), and SyncProvider is not bumped on rejoin (data/extras.ts:121-124 reacts to notification pings only). Not tested on a phone |
| C19 | Fixed | Low | Home cards could fade in again, with a delay, on every reload | apps/mobile/src/screens/HomeScreen.tsx:543-575: a re-read of the same question is 'quiet' (no setLoading, rows stay, so cards are not remounted); commit 544bcaf5 (PR 688). Code check only, not seen on a phone |

## D: Desktop web, public pages, access

| ID | Status | Gain | Finding | Proof, and what is left |
|---|---|---|---|---|
| D7 | Open | Medium | Navigation items are not real links (no open-in-new-tab) | apps/mobile/src/components/SideNav.tsx:66-69 and :178-179 are still Pressable with role=link and no href; the only href= in src is the expo-router Redirect in app/(tabs)/_layout.tsx:23 |
| D10 | Open | Medium | Many tappable rows and icon buttons have no spoken name or role | apps/mobile/src/screens/CreateScreen.tsx:116-118 close X is a Pressable with no label or role; CreateScreen and InboxScreen have 0 accessibilityLabel; kit/primitives labels stay optional; no commit since the review addresses it |
| D13 | Partly done | Low | Wide monitors leave large empty sides beside the feed | 1920 is filled: FEED_MAX=1760 at apps/mobile/src/lib/layout.ts:35 (7b15fb2b, 26 Nov, so that part was already fixed when reviewed). Left: at 2560 about 255 layout px stay empty each side (calculated, not seen) and no third column was built |
| D15 | Partly done | Low | No service worker, installable web app or offline page | Manifest and icons added (42384ef0): apps/mobile/public/manifest.webmanifest, linked at apps/mobile/scripts/web-route-pages.mjs:155-156. Left: manifest.webmanifest:8 has display=browser so Chrome offers no Install; no service worker or offline page |
| D16 | Open | Low-Medium | No cache rule for /map/* and no preload or Early Hints for bundle and fonts | vercel.json:58-70 caches only /_expo/static and hashed /assets; scripts/lib/cloudflare-headers.mjs renderHeadersFile adds no /map rule; no rel=preload or Link header in either build script; worker path at apps/mobile/src/components/GlMap.web.tsx:40 |
| D18 | Open | Low | Landscape phones get the tablet rail with very little height | apps/mobile/src/lib/layout.ts:99 and apps/mobile/src/navigation/ScreenHost.tsx:179 pick the rail by width only; apps/mobile/src/lib/widthClass.ts has no height rule; no short-height size test found in e2e |
| D19 | No change needed | Low | 404 page is good; finding asked for no code change | wrangler.production.jsonc:22 not_found_handling=404-page (also wrangler.staging.jsonc:22); apps/mobile/scripts/web-route-pages.mjs:96 NOT_FOUND_PAGE; both sites also run on Cloudflare per docs/ULTIMATE_PLAN.md:28 |

## E: Admin app

| ID | Status | Gain | Finding | Proof, and what is left |
|---|---|---|---|---|
| E3 | Open | High | Nothing reaches the owner at night unless an admin tab is open | Only a browser Notification from the open page (admin src/components/LiveProvider.tsx:259); no service worker. teamAlert only saves a row (app supabase/functions/inngest/index.ts:167-186; events jobs.ts:114). Sentry emails cover job failures and money mismatch (index.ts:236-243), not disputes, withdrawals or failed payouts. Support desk (2 Dec) added no sending. |
| E8 | Open | Medium | Each payout needs a detail page; the queue has no "pay next" | admin src/components/views/PayoutsView.tsx:155 and 175 rows still link to /payouts/[id]; no confirm on the row; no next-payout link in PayoutDetailView.tsx or payouts/[id]/page.tsx. |
| E9 | Partly done | Medium | No sort on lists; payout history capped at 1,000; capped queues cannot page | Done: CSV of all withdrawals up to 20,000, v2 only (c8c1200, admin PR 102; src/lib/data/payouts.ts getPayoutsForExport, money-export.ts:10); some queues state "Showing N of M" (already so before the review). Left: no sort (users.ts:219, tasks.ts:102); history still 1,000 paged in memory (payouts/page.tsx:48); caps with no next page (alerts.ts:63, support.ts:91 =200, disputes.ts:68, copyright.ts:65). |
| E11 | Partly done | Medium | Leading-wildcard search may crawl without trigram indexes | Only tasks.title has one (app supabase/migrations/20261126170000_223_smart_search.sql:52-53, predates review). None in migrations for profiles.display_name, username or support_tickets.subject, still searched with %term% (admin src/lib/v2/search-data.ts:43,108). Live DB indexes not queried. |
| E12 | Open | Low | All CSS for both designs loads on every page | admin src/app/layout.tsx imports globals.css, v2.css and all wp*.css (lines 6-19); now 146,499 bytes, up from 142,530. |
| E13 | Open | Medium | Old and v2 dashboards both live in one code base | src/components/views: 29 files, 7,508 lines, beside about 11,300 lines in components/v2; 52 files call getV2(); v2 still staging only (lib/v2-gate-server.ts:13). No cleanup done and no "do not edit the old half" note found. |
| E15 | Partly done | Medium | Gaps: no Undo on hide task, mark-all-read, no staff history on the page | Done: mark all read and bulk read have Undo (c8c1200, admin PR 102; AlertsV2.tsx:64); person page has an "Admin actions" tab (PersonPage.tsx:772, existed before the review). Left: hideTask has no Undo (jobs/ModerationCardsV2.tsx:31); no audit strip on task page or payout detail; mark all is still team-wide (AlertsV2.tsx:62). |
| E16 | Open | Medium | Whole app is force-dynamic with one shared loading screen | admin src/app/layout.tsx:31 force-dynamic; only src/app/(dashboard)/loading.tsx; Suspense only around health and devices (page.tsx:70,75). |
| E17 | No change needed | Low | Every page re-runs requireAdmin (cache not checked by the review) | checkAdmin is already wrapped in React cache() (admin src/lib/auth.ts:57, since fb6927f 11 Oct), and so is getV2 (lib/v2-gate-server.ts:13), so repeats cost nothing per request. getV2 was not moved into the first Promise.all (layout.tsx:38); no real gain as the root layout already calls it. |
| E18 | Partly done | Low | Only the "/" shortcut and no hint that it exists | A "/" key badge sits in the v2 search box (search/SearchTypeahead.tsx:182, existed before the review; hidden on phones). Ctrl+Enter sends a support reply (ReplyBoxV2.tsx:94-101, c8c1200, admin PR 102). Left: no g n / g m / g p, j/k or "?" list (V2TopBar.tsx:52 handles only "/"). |
| E19 | Partly done | Medium | Money confirm and long forms on a phone were not checked; Undo toast short | Done: toast with Undo now stays 12 s (v2/Toast.tsx:14, c8c1200, admin PR 102). Left: e2e/v2 renders pages at 375 px (lib/render.ts) but no spec runs dispute decide or refund at phone width; no later run recorded. |
| E20 | Open | Low | Locked buttons explain why only on hover | admin src/components/v2/Confirm.tsx:123,133 and the safety, CRM and settings submit buttons use title={locked} only. Person-page forms show the text (people/Lock.tsx:37) but that predates the review. |
| E21 | Partly done | Low | "Hide test data" is a cookie with lists filtered in memory | Done: held-money totals now filtered in the database (admin app/(dashboard)/page.tsx:47 getEscrowTotals(hideTest), 19b4187, admin PR 106). Left: payout queue and movements still filtered in JS (v2/dashboard/V2Dashboard.tsx:55-56); still off by default (lib/test-data.ts:56). Staging only. |
| E22 | Open | Low | Alerts capped at 100 with no paging; read marks are team-wide | admin src/lib/alerts.ts:63 .limit(100); AlertsV2.tsx:11 CAP=100, no "Load older"; "for the whole team" (AlertsV2.tsx:62). Bulk mark read (c8c1200) clears faster but does not add paging or per-person marks. |

## F: Server code

| ID | Status | Gain | Finding | Proof, and what is left |
|---|---|---|---|---|
| F3 | Partly done | High | Money checkout makes many serial trips and read the admin switches twice | Done (b753c7c6): money/index.ts:116-118 reads plan_b_config + environment together and passes it to guardKey (:72). Left: auth.getUser over HTTP (:93), standing (:98) and rate (:104) still serial, no 30 s plan_b_config cache; razorpay/index.ts:125-144 and razorpayx-payouts/index.ts:53-108 same serial shape |
| F5 | Open | High | Send-code path is serial and finds the user by a slow admin list filter | phone-auth/index.ts:183-185 findAccount still GETs /auth/v1/admin/users?filter=; account lookup, isAdminAccount, auth_codes read (:557), take_sms_send and upsert (:608) still run one after another; no lookup RPC |
| F7 | Open | Medium | Inbox and badge reads loop chunk by chunk and read tasks twice | api/reads.ts:1498 sidesFor awaits each 100-id chunk in a for loop; listThreads (:1335) reads posted tasks, then the same ids again, then chat states (3 waves); countUnreadFor still used (apps/mobile/src/data/extras.ts:80) |
| F8 | Open | Medium | Task detail takes 2 waves; some counts read whole rows | api/reads.ts:501 getTaskDetail still 3 parallel reads then profilesById; getPosterStats (:569-573) selects every task id to count; countNeedsAttention still reads up to 500 rows |
| F9 | Partly done | High | Smart search: serial trips and model run, same words embedded again | Done (5a163cd6): api/search.ts:400 vector cache (300, 10 min), ranked-id cache on (api/index.ts setResultCache(true)). Left: refresh, embed, search_posts still serial on a miss; reads.ts searchTasks re-reads ids and then posters (search_posts does not return rows) |
| F10 | Partly done | High | Place search: no result cache, slow provider chain, two quota trips | Done (5a163cd6): places-search/keep.ts 2.5 s per hop, 7 s total, 1-day memo of OpenStreetMap answers; Google is first for signed-in text search when a key and daily cap allow. Left: getUser (index.ts:78), two quota RPCs (:108, :131); Google answers not cached (terms, by design); memo is per instance |
| F11 | Open | Medium | Legacy razorpay payment link: no timeout, non-repeat-safe reference | razorpay/index.ts:296 fetch(payment_links) has no signal and no try/catch around network failure; :303 reference_id still uses Date.now(). Note: escrow already re-uses an unpaid link for 24 h (task 2.14 B17); top-up and promotion do not |
| F12 | Open | Medium | Checkout and payout set-up can wait 15 s on Razorpay | _shared/money/util.ts:67 AbortSignal.timeout(15_000) for every provider call, person-facing ones included. Note: found no 8 s app-side limit on the money call (apps/mobile/src/data/api.ts callMoney sets none); the 8 s is the server rule in _shared/timeouts.ts |
| F13 | Open | Medium | Webhooks do database and Razorpay work before answering | money-webhook/index.ts:42 readEnvironment before verifyWebhook (:46); runMoves awaited before the reply (:70); plan_b_first_webhook awaited last (:107); no waitUntil; razorpay-webhook still writes in sequence before replying |
| F14 | Cannot tell from code | Medium | Cold api instance waits for a Vault read before building its client | Code unchanged: api/index.ts:245 still awaits gatewayHeaders() inline, not started at module load. secrets.ts lets a function secret win; whether API_GATEWAY_SECRET is set as one cannot be seen in the repo. Decide with: supabase secrets list (names only) on staging and production |
| F15 | Open | Medium | Refusals use raw database codes; money functions use another error shape | api/core.ts:118 toOpError still passes the SQLSTATE as code; money/index.ts answers { error: text, code? } while api answers { ok:false, error:{message,code,details} } (api/index.ts:119); no shared refuse helper |
| F16 | Partly done | Low | Inserts return every column of the new row | Done for chat (0ed02fbd): api/chat.ts insertChatMessage selects MESSAGE_SELECT. Left: bare .select() in api/writes.ts createTask (:536), updateListing (:568), placeBid (:591), updateBid (:611), submitProof (:647) |
| F17 | Open | Medium | Saved and My lists have no paging; up to 500 full rows | api/reads.ts:785-803 listSavedTaskIds/listSavedTasks have no limit or cursor; MY_LIST_MAX = 500 (:4) still used for My Tasks, assignments and messages (listMessages has only the older 'after' cursor) |
| F18 | Open | Low | Rate limiter writes a logged database row for every request | api/ops.ts:111 api_rate_spend per request; migration 084:12 'create table private.api_rate' (logged); no UNLOGGED or in-instance counting in any later migration or code |
| F19 | Open | Low | app-config has no ETag or shared-cache header | app-config/index.ts:94 only 'public, max-age=60'; no ETag, If-None-Match, s-maxage or stale-while-revalidate anywhere in app-config |

## G: Database

| ID | Status | Gain | Finding | Proof, and what is left |
|---|---|---|---|---|
| G3 | Open | Medium | Rate limiter costs an extra database trip on app calls | supabase/functions/api/index.ts ~line 307 still calls spendRate, a separate api_rate_spend RPC (ops.ts:111); no in-memory allowance or folded RPC. Reads overlap it and batches count once (both older than the review); writes still wait. Staging pg_stat: api_rate_spend 235,511 calls, 6.2 ms mean |
| G5 | Open | Medium | First reads (guest posts, my stats, promoted, ad auction) are slow | No migration since the review redefines guest_open_posts, my_stats, promoted_live or ad_auction. Staging pg_stat (cumulative since 7 Sep): guest_open_posts 55 ms, my_stats 73 ms (max 7.8 s), promoted_live 95 ms, ad_auction 35 ms |
| G6 | Partly done | Medium | Admin is the heaviest database user per call, and it polls | Done: polling pauses in hidden tabs (admin 2dc34fc, PR 107; admin src/components/LiveProvider.tsx:387 useVisibleInterval); money check adds up the ledger once (migration 273, eaa3e55c, applied on staging). Left: poll still RESYNC_MS 60 s (LiveProvider.tsx:106); no new alert or audit indexes; admin_catalog_list and other slow reads not tuned |
| G7 | No change needed | Medium | Chat and notifications said to use row-change realtime, not Broadcast | App already used private Broadcast at review time (a4116a22^ apps/mobile/src/lib/live.ts:36; realtime.send since migration 083); no postgres_changes in app or admin. Leftover publication entries are gone too: migration 312, staging supabase_realtime has 0 tables; change-poll calls still 231,671, same as in the report |
| G8 | Open | Medium | Search indexes have never been used | Staging performance advisor 3 Dec: tasks_search_fts_idx and task_embeddings_hnsw_idx still unused; 23 unused indexes in total; 8 foreign keys without an index (report had 4) |
| G9 | Open | Low | Wallet-era job settle-cleared-often still runs every 5 minutes | Staging cron.job: '*/5 * * * *' active=true, 2,016 runs in 7 days, while settings money_flow='plan_b'; private.cron_dispatch still calls public.settle_cleared_earnings() with no money_flow gate |
| G10 | Open | Medium | Timed-job runs fail in clusters | Worse. Staging cron.job_run_details 'job startup timeout' since 27 Nov: job-watchdog 59, settle-cleared-often 59, outbox-watchdog 31, overdue-tasks 27, public-snapshots 25, auto-complete-due 20, plus others; big cluster 2 Dec 23:30 to 3 Dec 04:10 UTC. These never start, so private.job_runs shows no 'failed' rows |
| G11 | Open | High | Production database is on the free plan | docs/ULTIMATE_PLAN.md:104 'taskdrop-production, free now, Pro at 6.1'; decision 58 (27 Nov) defers Pro to the day real money starts. Planned, not done. Live production tier not read (production off limits). No direct Postgres connection string found in supabase/functions |

## H: Tools, delivery, running costs

| ID | Status | Gain | Finding | Proof, and what is left |
|---|---|---|---|---|
| H4 | Open | High | Staging has two homes: taskdrop.in on Vercel, the new copy on Cloudflare | HEAD https://taskdrop.in on 3 Dec answers 'Server: Vercel'; vercel.json and scripts/vercel-build.mjs still in the repo; admin repo still has vercel.json; plan 5.12 step 10 not done |
| H5 | Partly done | Medium | No Playwright/Expo cache; e2e rebuilds the web app and hit its time cap | Done: e2e.yml timeout-minutes raised from 20 to 60 (7565b101). Left: every workflow only has 'cache: npm' (no browser or web-export cache), playwright.config.ts:22 workers: 1, no shards or nightly split; latest runs take about 26 min of tests |
| H6 | Open | Medium | Pull requests run no browser test and no admin browser test | e2e.yml triggers: workflow_dispatch and push to redesigned-2.0 only; ci.yml has no Playwright job; admin .github/workflows has ci, secret-scan, semgrep, weekly-audit only (e2e/smoke.spec.ts never runs) |
| H8 | Open | Medium | Bad phone-update rollback written down but never rehearsed | docs/RELEASE.md rehearsal log still says 'Not rehearsed: Phone update rollback (eas update:rollback), Play halt rollout'; rollout steps are documented (lines 29, 82) only |
| H9 | Open | High | Production Supabase free plan; the nightly dump was never restore-tested | docs/RELEASE.md section 7 now gives restore steps but section 8 log has no restore; 'practised before launch (task 6.5, H16)' still pending. Pro switch stays planned for real-money day |
| H10 | Partly done | Medium | Inngest free 50,000 runs could run out mid-month | Done (dfbbcfe8): one run per push, people ledger moved to the database; docs/INNGEST.md budget updated (about 16,000 a month timers). Left: no monthly run count in any report and no 70% alert found in code or workflows |
| H11 | Partly done | High | Money paths: thin cover of webhook and dispute-then-release in the browser | 'Deno tests not run' was wrong: they are node:test files run by npm test (scripts/run-unit-tests.mjs ROOTS includes supabase/functions), incl. webhook signature test. e2e/planB.spec.ts covers pay to release (passed). Left: dispute test (f) did not run in run 47015091598 because test d fails; no webhook handler test |
| H12 | Partly done | Medium | Many orphan wt-* folders and old remote branches | Count 3 Dec: 223 wt-* folders (was 151), 105 not a registered worktree of either repo (was  |
| H13 | Open | Low | Two TypeScript major versions in one workspace | apps/mobile/package.json typescript  |
| H14 | Partly done | Low | npm audit exceptions lapse soon; Dependabot noise | audit-exceptions.json now 3 entries (glob gone), reviewBy 13 Dec (2) and 16 Dec (1); dependabot.yml already weekly and grouped; plan mentions the 13 Dec review (lines 919, 2604). Left: not in the plan's 'Waiting' list; review itself still due |
| H15 | Partly done | Medium | No uptime or alert checks on api and money functions | Plan 5.11: 29 Nov UptimeRobot watches production website, admin and /storage/v1/status, email only. Left: no api health, money-webhook or auth monitor, no phone push (checked from plan text, not the UptimeRobot dashboard) |
| H16 | Open | Medium | Play Store upload and identity steps still wait on the owner | Plan: AAB built (r23 vc5, production vc6) but not uploaded, 'Play Console has no app yet (task 3.1)'; 2 Dec owner said skip Play for now. eas.json staging-store still sets replay rate 1 (production profile uses the 5% default) |
| H17 | Open | Low | Large documents and fixtures committed to git | Still tracked: desktop-web-api.json 1.87 MB, ULTIMATE_PLAN.html 1.36 MB, november_snapshotof_ultimeplan.html 1.25 MB, TaskDrop_Build_Plan.pdf 1.23 MB, fake_world.sql 1.10 MB; pack 108 MiB |
| H18 | Open | Medium | No single weekly list of usage limits with purchase triggers | No limits dashboard or weekly usage report in code, workflows or admin; plan 7.5 still lists only signals (database busy, paid tasks, speed, a plan warning) |
| H19 | Open | High | No load test has ever been run | scripts/rush-test.mjs exists (3 Nov, 3b227728) but docs/LOAD_TEST.md, where its result must go, does not exist; SCALE_READINESS.md still says 'Not run'; only the small 3.6 speed script ran |
| H20 | Open | Low | Admin CI has no browser check and no audit exception list | wt-review-admin/.github/workflows/ci.yml still 'npm audit --audit-level=moderate', no audit-exceptions.json or audit gate, no Playwright step or nightly smoke |

## I: Attraction and growth

| ID | Status | Gain | Finding | Proof, and what is left |
|---|---|---|---|---|
| I2 | Open | High | Sign-in page shows no real numbers or proof that people are there | apps/mobile/src/components/DesktopAuthFrame.tsx:22-100 has headline, art, 3 steps and lock line only; no pulse or count in screens/AccessScreen.tsx or components/landing/* |
| I5 | Open | High | Play screenshots have no shot list or captions | docs/PLAY_STORE.md:119 still says Phone screenshots: Yours, needs the app running; no shot list or captions elsewhere in docs; docs/store holds only icon and feature graphic |
| I7 | Open | Medium | No share prompt after approval, no Share my profile or Invite a friend | ShareSheet is used only in TaskDetailScreen.tsx:1205, TaskManageScreen.tsx:1085 and components/KeepTaskSheet.tsx:71; none in ReviewScreen, PublicProfileScreen or ProfileScreen (a referral code Share invite on Wallet is separate) |
| I11 | Partly done | Medium | Fees shown late and under several different names | Done: apps/mobile/src/screens/AiPostScreen.tsx:1920-1936 shows fee and nothing-paid-now before posting; offer sheet shows take-home (3e4537bf). Left: TaskDrop fee (ActiveScreen.tsx:723, AiPostScreen.tsx:1920), Service fee (ActiveScreen.tsx:735), TaskDrop share (WalletScreen.tsx:601), hiring fee (lib/helpArticles.ts:57, legal/disputePolicy.ts:40), commission |
| I12 | Partly done | High | Coming-back loops (rebook, streaks, regulars, saved) sit deep in Profile | Done: one-tap Send to my regulars on a task (apps/mobile/src/screens/TaskManageScreen.tsx:487, 0a00a2b4); finished tasks offer Notify (MyTasksScreen.tsx cardProps, predates review). Left: no rebook card after approval or review (ReviewScreen.tsx:147 just goes to My tasks), no Home streak line, Streaks still ProfileScreen.tsx:68 |
| I13 | Open | High | No alert tells a helper about a new job near them | apps/mobile/src/lib/emptyFeed.ts:3-4 says there is no new-job-near-you notification yet; docs/ULTIMATE_PLAN.md task 4.5 (line 4691) says design drafted, nothing built |
| I15 | Partly done | High | First open is a story and then six setup steps | Done: walkthrough ends or skips into guest Home or post, Create my account is a small link (apps/mobile/src/screens/IntroScreen.tsx:45-86). Left: apps/mobile/src/screens/OnboardingScreen.tsx:33 still has 6 STEPS (plan C3 not built) ; 3 Dec: 6 steps are now 4 |
| I16 | Partly done | Medium | Support is only email, no reply promise or help at the money step | Done (d55dcd6b, PRs 731/733): reply in 24 h at apps/mobile/src/lib/supportTicket.ts:117, in-app tickets, Report a problem and Get help on release screen (ConfirmScreen.tsx:228-258). Left: hire/pay dialog has no report or help line (TaskManageScreen.tsx:1086-1095); no WhatsApp support number |
| I17 | Open | Medium | Same people and things are called by different words | apps/mobile/src/screens/ActiveScreen.tsx:447 says customer, legal/disputePolicy.ts:40 says worker and poster, ChatScreen.tsx:669 says helper, AiPostScreen.tsx:1703 offers/counteroffers; no naming glossary in AGENTS.md and no wording test found |
| I18 | Open | Medium | Home hero example is local only and tagline repeats under the question | apps/mobile/src/components/HomeSections.tsx:303 still repeats the tagline; :326 placeholder is still only clean my kitchen, no rotation and no free-to-post line |

## J: Live look

| ID | Status | Gain | Finding | Proof, and what is left |
|---|---|---|---|---|
| J3 | Open | Medium | Floating buttons cover content on phones | apps/mobile/src/components/CreateFab.tsx:44-46 absolute drop button, shown at navigation/ScreenHost.tsx:188 and TabRoute.tsx:53; docs/ULTIMATE_PLAN.md R.1 item 5 says waiting for owner design choice. Source of the small right-edge round button not identified in code |
| J6 | Cannot tell from code | Medium | A task card stayed faded for about 4 s on My tasks (seen once) | Skeleton exists (apps/mobile/src/screens/MyTasksScreen.tsx:548-549); card fade is still 340 ms plus up to 360 ms delay (components/myTasks/PosterCard.tsx:171), not capped at 200 ms. Code does not explain 4 s: open My tasks on the phone and a visible tab to decide |
| J7 | Open | Medium | Desktop Home first paints with dashes and an empty map box | apps/mobile/src/components/HomeSections.tsx:166 pulse starts null and nothing is saved on the device; components/HomeLive.tsx:379,383 draw a dash until it arrives (cbeccb08 made Home load in fewer calls, but keeps no last values). Not re-checked live (needs sign-in) |
