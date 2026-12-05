# Lighthouse: staging website, 3 December 2026

**Page:** `https://taskdrop-staging.hitendureacts.workers.dev/` (the signed-out front door, on Cloudflare).
**Tool:** Lighthouse 13.7.0, headless Chrome, 3 runs each, the **median** below. Run from a Windows laptop in India.

## Scores (out of 100)

| | Mobile (simulated mid phone, slow 4G) | Desktop |
|---|---|---|
| Performance | **41** (41, 46, 41) | **62** (61, 62, 71) |
| Accessibility | 100 | 98 |
| Best practices | 100 | 100 |
| SEO | 63 | 63 |

SEO is low only because staging tells search engines to stay out (`noindex`), which is meant. It says nothing about
production.

## First paint and speed (median)

| Measure | Mobile | Good is | Desktop | Good is |
|---|---|---|---|---|
| First paint (First Contentful Paint) | **2.2 s** | under 1.8 s | **0.35 s** | under 0.9 s |
| Largest paint (LCP) | **7.1 s** | under 2.5 s | **1.5 s** | under 1.2 s |
| Speed Index | 6.2 s | under 3.4 s | 2.1 s | under 1.3 s |
| Blocked main thread (TBT) | 1.6 s | under 0.2 s | 0.85 s | under 0.15 s |
| Usable (Time to Interactive) | 7.4 s | | 1.8 s | |
| Layout shift (CLS) | 0 | under 0.1 | 0.05 | under 0.1 |
| Server answer | 66 ms | | 64 ms | |
| Downloaded | 0.97 MB | | 0.97 MB | |

## What it points at

1. **One script is most of the weight:** `index-*.js`, 646 KB compressed, of which Lighthouse counts about 480 KB as
   not used on this page. Parsing and running it is what blocks the phone.
2. **The largest paint is a line of text** that waits for that script: the server answers in 0.36 s, then 2.3 s pass
   before the text is drawn (measured, before the slow-network simulation).
3. **Fonts:** several weights at about 45 KB each.
4. Small ones: the front door has no `main` landmark, and one control's spoken name differs from its words.

## Read with care

- The laptop was slow and doing other work (Lighthouse benchmark index 1,070 to 1,625), so blocked-thread time and
  the performance score read worse than on a quiet machine. Paint times moved less between runs.
- These are lab numbers for the front door only. Signed-in screens were not measured.
- Run again: `npx lighthouse https://taskdrop-staging.hitendureacts.workers.dev/` (add `--preset=desktop` for desktop).
