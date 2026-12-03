// node --experimental-strip-types --test apps/mobile/src/lib/tapCrumbs.test.ts
import assert from 'node:assert/strict';
import test from 'node:test';
import { cleanTapCrumb } from './tapCrumbs.ts';

const SAID = 'Fix my tap. Come to flat 12, Rose Towers. 2 min';

test('phone tap lines keep the components and lose what they said', () => {
  const out = cleanTapCrumb({
    category: 'touch',
    message: `Touch event within element: ${SAID}`,
    data: { path: [{ name: 'View', label: SAID }, { name: 'InboxScreen', file: 'InboxScreen.tsx' }] },
  });
  assert.ok(!JSON.stringify(out).includes('Rose'));
  assert.deepEqual(out.data?.path, [{ name: 'View' }, { name: 'InboxScreen', file: 'InboxScreen.tsx' }]);
});

test('repeated taps lose it too', () => {
  const out = cleanTapCrumb({
    category: 'ui.multiClick',
    message: SAID,
    data: { clickCount: 3, node: { attributes: { 'sentry-label': SAID } }, path: [{ name: 'View', label: SAID }] },
  });
  assert.ok(!JSON.stringify(out).includes('Rose'));
  assert.equal(out.data?.clickCount, 3);
});

test('a web click line is cut where it starts to quote the page', () => {
  const out = cleanTapCrumb({ category: 'ui.click', message: `div.css-1 > div[aria-label="${SAID}"]` });
  assert.equal(out.message, 'div.css-1 > div');
});

test('other breadcrumbs are left alone', () => {
  const crumb = { category: 'fetch', message: 'GET /rest/v1/tasks', data: { status_code: 200 } };
  assert.equal(cleanTapCrumb(crumb), crumb);
});
