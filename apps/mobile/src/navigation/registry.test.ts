import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

// Reads the two files as text so it runs in Node without React Native.
const here = (f: string) => new URL(f, import.meta.url);
const types = readFileSync(here('../providers/navTypes.ts'), 'utf8');
const registry = readFileSync(here('./registry.tsx'), 'utf8');

test('every screen name has a screen, so nobody lands on the placeholder', () => {
  const union = types.match(/export type ScreenName\s*=([\s\S]*?);/)?.[1] ?? '';
  const names = [...union.matchAll(/'([A-Za-z]+)'/g)].map((m) => m[1]!);
  assert.ok(names.length > 30, 'found the screen names');
  const registered = new Set([...registry.matchAll(/^\s+get ([a-zA-Z]+)\(\)/gm)].map((m) => m[1]!));
  assert.deepEqual(names.filter((n) => !registered.has(n)), []);
});

test('every screen is a getter, so its file loads only when it is opened', () => {
  const list = registry.slice(registry.indexOf('export const REGISTRY'));
  assert.deepEqual([...list.matchAll(/^\s+([a-zA-Z]+):\s/gm)].map((m) => m[1]), []);
});

test('the website list (registry.web.tsx) has the same screens, and Home stays in the first script', () => {
  const web = readFileSync(here('./registry.web.tsx'), 'utf8');
  const list = (src: string, re: RegExp) => new Set([...src.slice(src.indexOf('export const REGISTRY')).matchAll(re)].map((m) => m[1]!));
  const native = list(registry, /^\s+get ([a-zA-Z]+)\(\)/gm);
  const site = list(web, /^\s+([a-zA-Z]+):\s/gm);
  assert.deepEqual([...site].sort(), [...native].sort());
  // Landing screens are imported, not fetched later.
  for (const s of ['SplashScreen', 'HomeScreen', 'AccessScreen', 'TaskDetailScreen']) {
    assert.match(web, new RegExp(`^import \\{ ${s} \\} from`, 'm'), s);
  }
  // The heavy and rarely used ones are fetched on demand.
  for (const s of ['NearMapScreen', 'AiPostScreen', 'WalletScreen', 'AnalyticsScreen', 'BigDayScreen', 'PromoteScreen', 'CrewScreen', 'StreaksScreen', 'TermsScreen', 'HelpScreen']) {
    assert.match(web, new RegExp(`^const ${s} = lazyScreen\\(`, 'm'), s);
  }
});
