#!/usr/bin/env node
/**
 * Keeps the website's first download small (speed review J1, C2, D5). Reads the finished web build, adds up
 * the scripts index.html loads before anything can show, and fails when they grow past the budget below.
 * Screens opened later are their own files (apps/mobile/src/navigation/registry.web.tsx) and do not count.
 *
 *   node scripts/check-web-size.mjs [distFolder]     (default apps/mobile/dist; run after `npm run web:export`)
 *
 * Raising the budget is allowed, on purpose and in the same pull request that needs it, with a reason in
 * the pull request. Measured 1 Dec 2026: 5,306,039 B raw / 1,381,073 B gzip before the split, 4,367,458 / 1,147,642 after; Sentry loaded after first paint: 2,598,382 / 734,159. Raised to 2,760,000 raw on 6 Dec (task 1.34, PR 920): the shared task card ships with the up-front task page. Raised to 2,770,000 raw on 6 Dec (task 1.33, PR 921): the splash and intro decide whether a new phone install sees the demo (the videos themselves load on demand). Raised to 2,785,000 raw on 7 Dec (task 1.40, PR 942): the alert words and the Offer results tab ship with the up-front task page and My tasks (the "You won the offer!" popup loads on demand). Lowered to 2,730,000 raw / 775,000 gzip on 11 Dec (task 2.29): the offer sheet, the Emergency sheet, the app QR code and the phone-only device reader no longer ship in the first script (2,765,626 -> 2,705,081 raw, 786,644 -> 764,014 gzip).
 */
import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';

/** Bytes, for the scripts loaded at start together. */
export const BUDGET = { raw: 2_730_000, gzip: 775_000 };

/** The local script files index.html loads (src="/..."), in order. */
export function startScripts(indexHtml) {
  return [...indexHtml.matchAll(/<script\b[^>]*\bsrc="(\/[^"]+\.js)"/gi)].map((m) => m[1]);
}

export function measure(dist) {
  const indexFile = join(dist, 'index.html');
  if (!existsSync(indexFile)) throw new Error(`${indexFile} not found; run npm run web:export first`);
  const files = startScripts(readFileSync(indexFile, 'utf8'));
  if (files.length === 0) throw new Error('index.html loads no script; is this a web build?');
  let raw = 0;
  let gzip = 0;
  for (const f of files) {
    const buf = readFileSync(join(dist, f));
    raw += buf.length;
    gzip += gzipSync(buf, { level: 9 }).length;
  }
  return { files, raw, gzip };
}

const kb = (n) => `${(n / 1024).toFixed(0)} KB`;

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const dist = resolve(process.argv[2] ?? 'apps/mobile/dist');
  const { files, raw, gzip } = measure(dist);
  console.log(`[web-size] start scripts: ${files.length}, ${kb(raw)} raw, ${kb(gzip)} gzip (budget ${kb(BUDGET.raw)} / ${kb(BUDGET.gzip)})`);
  const over = [raw > BUDGET.raw && `raw ${kb(raw)} > ${kb(BUDGET.raw)}`, gzip > BUDGET.gzip && `gzip ${kb(gzip)} > ${kb(BUDGET.gzip)}`].filter(Boolean);
  if (over.length) {
    console.error(`::error::The website's first script grew past its budget (${over.join(', ')}). Load the new code on demand (navigation/registry.web.tsx, import()), or raise BUDGET in scripts/check-web-size.mjs with a reason in the pull request.`);
    process.exit(1);
  }
}
