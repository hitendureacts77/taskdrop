# Professional UI pass: desktop web, mobile web, APK

Reusable prompt. Written 4 Dec 2026 from the owner's voice note. Paste it into a fresh session (or say "start professional UI pass") to run it.

---

## The ask, in the owner's words, made exact

TaskDrop works, but on Chrome desktop it does not look like a professional product. Components are sized at random (some tiny, some oversized), buttons are not framed well, placement feels amateur. The owner wants the standard of a top consumer web product. Desktop is the main problem. Mobile web and the APK must be checked too.

Five outcomes, in priority order:

1. **Location is asked on arrival.** Anyone who opens the app — a guest choosing "Look around first" or a person who has just signed in — gets the location permission prompt straight away: the browser's own prompt on web (Chrome desktop and mobile), the OS prompt on Android. Today it is not asked. Find why (for example: a default place already set for guests, the ask waiting on a data read, the ask living only on Home and not on the screen a guest lands on) and fix it so it fires once per device, then falls back to the existing "Set your area" card if refused.
2. **The map is the hero on desktop.** The map is the Home hero component. On desktop it must lead the page: large, first above the fold, framed and styled as the centrepiece, with the rest of Home arranged around it. Not a small box among cards.
3. **Onboarding and sign-in look finished on desktop.** Every onboarding, sign-in, age-gate, walkthrough and setup screen in Chrome desktop: proper widths, a balanced layout, consistent buttons and inputs, nothing stretched or lost in empty space.
4. **Every desktop screen meets one professional standard** (the checklist below), not only Home and onboarding.
5. **Chrome mobile view = the APK.** At phone width, the web app must look the same as the APK: same layout, sizes, spacing, header, tab bar, sheets and colours. Any place where web differs from the APK is a bug.

## What "professional" means here (the checklist every screen is scored against)

- **One type scale.** A small fixed set of sizes (for example 12/14/16/20/24/32/40) and weights. No one-off sizes. Body text 15-16 px on desktop. Headings clearly stepped.
- **One spacing grid.** Multiples of 4/8. Even gaps between cards, sections and form rows. Sections breathe; nothing cramped, nothing floating in a void.
- **Content width.** Reading and form content capped (around 480 px for forms, 720-1200 px for content); no full-width text lines or buttons on a 1920 px screen. The map is the one thing allowed to go wide.
- **Buttons.** One primary style, one secondary, one tertiary/link. Same height per size (for example 40 and 48 px), same radius, same padding, label centred, icon spacing even. One primary button per view. No buttons that hug their text at 28 px next to others at 56 px.
- **Inputs.** Same height as the matching button size, visible label, clear focus ring, aligned in a column.
- **Cards and surfaces.** One radius set, one shadow/border style, consistent inner padding. Grids align to a column system with equal card heights in a row.
- **Alignment.** Everything sits on a shared left edge and column grid. Icons optically centred. No half-pixel drift between header, content and footer.
- **Hierarchy.** Each screen answers "what is this and what do I do" in one glance: one clear title, one main action.
- **States.** Hover, focus, pressed, disabled, loading and empty states on every interactive part (desktop needs hover and keyboard focus that phones skip).
- **Motion.** Short and purposeful (150-250 ms), consistent easing; nothing janky.
- **Breakpoints.** Checked at 1280, 1440 and 1920 wide desktop, 768 tablet, 390 phone. No layout breaks in between.
- **Polish.** No clipped text, no overflow, no scrollbars where none are needed, no placeholder or debug text, images sharp, favicon and page titles right.

## Rules that do not change (from the owner's standing decisions)

- Keep every feature. Improve look, layout and motion only; nothing is removed or hidden.
- Two palettes: Earn is always royal blue, Hire is always jade, guests too.
- Each fact appears once per screen; no repeated info.
- Home section order and content follow the live app source; never invent sections.
- Design sign-off before building: show the static design (and motion notes) for the key screens, get the owner's yes, then build.
- Big work is split into parallel sub-sessions, one worktree each, no two touching the same files.
- After each piece: update `docs/ULTIMATE_PLAN.md`, run `node scripts/build-plan-html.mjs`, commit both.
- Phone updates go out as OTA (Expo CI minutes are used up until 1 Jan 2027: build the APK locally if one is needed).
- Use the project's own tokens (`src/theme.ts`) and components; take structure from 21st.dev references, not their colours.

## How to run it

1. **Audit (no code).** Sign in on taskdrop.in (staging) in Chrome — as a guest and as a signed-in customer and worker (dev OTP is on for any number). Screenshot every main screen at 1440 and 1920 desktop and at 390 phone width. Do the same on the Android phone (APK + latest OTA). For each screen record: checklist items it fails, with the exact component and file. Also record every web-vs-APK difference at phone width. Test the location prompt on a fresh browser profile and a fresh app install.
2. **Report + design proposal.** One page (published artifact) with: the scored list worst-first, the location root cause, and a static design for desktop Home (map hero), sign-in/onboarding, and the shared component standard (type scale, spacing, buttons, inputs, cards). Wait for the owner's sign-off.
3. **Build in parallel sessions** after sign-off, split by area, for example: (a) location-on-arrival fix, (b) shared tokens + Button/Input/Card standard, (c) desktop Home with map hero, (d) onboarding + sign-in desktop, (e) remaining desktop screens, (f) phone-width web = APK parity fixes. (b) lands first because the others use it.
4. **Verify.** Re-screenshot every screen at every width, before/after side by side; fresh-profile location test on Chrome desktop, Chrome mobile and Android; existing checks and e2e green.
5. **Ship.** Merge to redesigned-2.0 (taskdrop.in), send the OTA, update the plan, tell the owner what changed with before/after shots.

## Done means

- A first-time visitor on Chrome desktop, Chrome mobile or the APK is asked for location on arrival.
- Desktop Home opens with the map as the clear, large hero.
- Every desktop screen passes the checklist at 1280/1440/1920; onboarding and sign-in look like a finished product.
- At phone width the web app and the APK are visually the same.
- No feature lost; plan updated; before/after shots shared.
