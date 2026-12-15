# Debug TaskDrop on staging

Use this prompt with the [TaskDrop bug template](BUG_PROMPT.md) and the debugging guidance in [Vibe Coder OS](https://vibecode.notion.site/Vibe-Coder-OS-The-Builders-Survival-Kit-2073ce60f9248078a08ef89be17c0485). Apply the privacy rules below to all evidence.

## Prompt

Debug TaskDrop on staging web and the USB-connected Android phone. Reproduce each issue, explain the cause, fix it in an isolated branch and verify the result. Start with the reported flow. If none was specified, check cold launch, resume, guest browsing, sign-in form focus, Home, Find work and Back where available.

1. **Confirm the environment.** Record the commit, time zone, browser and viewport, Android version, app version, build type and guest or signed-in state. Verify the target against the staging configuration in `apps/mobile/variant.cjs`. Use `com.taskdrop.app.staging` for the installed app. Stop any path with an unverified backend. Keep production out of scope.
2. **Reproduce safely.** Write the steps, expected result, actual result and frequency for each platform. Use read-only navigation. Keep the existing session intact. Do not submit forms, trigger OTPs, send messages, move money, change data, clear storage or probe endpoints.
3. **Watch the run.** On web, observe all console levels, uncaught errors and the Network panel. On Android, filter logcat to the staging app process and refresh the filter after restart. Check for crashes, hangs and request failures. A release APK may hide JavaScript logs and request details. If needed, repeat in a staging-configured development build or Expo Go with Metro and React Native DevTools. Label that run separately. Never bypass transport protections.
4. **Keep only safe evidence.** Summarize relevant events by timestamp, screen, level, error category, HTTP method, route template, status or failure, duration and retry count. Strip identifiers, query strings and fragments. Never save raw logs, HAR files, screenshots, headers, bodies, credentials, personal data or environment values. Use synthetic markers for privacy regressions.
5. **Trace the cause before editing.** Follow the failing step through the source and recent changes. When available, correlate permitted staging Sentry, Edge Function or database events by time and safe request ID. Separate confirmed causes from hypotheses and unrelated device noise.
6. **Fix and verify.** Add a focused regression check, make the smallest change that addresses the cause, then repeat the same steps and an adjacent flow. Run `npm run check`. Report before and after evidence, files changed, check results and remaining gaps. Distinguish the installed build, deployed staging and locally tested code. Never count unavailable diagnostics as a pass.
