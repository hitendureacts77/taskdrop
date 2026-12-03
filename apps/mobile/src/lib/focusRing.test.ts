import test from 'node:test';
import assert from 'node:assert/strict';
import { focusRingCss, KEYBOARD_ATTR, watchKeyboard } from './focusRing.ts';

test('controls get a visible ring from the keyboard; fields get it while moving with Tab', () => {
  const css = focusRingCss('#0E8F72', '#FFFFFF');
  assert.match(css, /html :focus-visible:not\(input, textarea, select, \[contenteditable\]\) \{ outline: 2.5px solid #0E8F72 !important/);
  assert.match(css, /html\[data-kbd\] :is\(input, textarea, select, \[contenteditable\]\):focus \{ outline: 2.5px solid #0E8F72 !important/);
  assert.match(css, /box-shadow: 0 0 0 2px #FFFFFF/);
  assert.ok(focusRingCss('#2F5BEA', '#FFFFFF', 'html:root').includes('html:root[data-kbd]'));
});

test('D7: Enter presses a link that is not a real <a>, once', () => {
  const on = new Map<string, (e: unknown) => void>();
  const doc = {
    documentElement: { setAttribute: () => {}, removeAttribute: () => {} },
    addEventListener: (n: string, f: (e: unknown) => void) => on.set(n, f),
    removeEventListener: () => {},
  } as unknown as Document;
  watchKeyboard(doc);
  let clicks = 0;
  const el = (matches: boolean) => ({ matches: (s: string) => s === '[role="link"]:not(a[href])' && matches, click: () => clicks++ });
  on.get('keydown')!({ key: 'Enter', target: el(true) });
  on.get('keydown')!({ key: 'Enter', repeat: true, target: el(true) });
  on.get('keydown')!({ key: 'Enter', target: el(false) });
  on.get('keydown')!({ key: ' ', target: el(true) });
  assert.equal(clicks, 1);
});

test('Tab marks the page, a click takes the mark off, and the undo stops listening', () => {
  const on = new Map<string, (e: unknown) => void>();
  const attrs = new Set<string>();
  const doc = {
    documentElement: { setAttribute: (n: string) => attrs.add(n), removeAttribute: (n: string) => attrs.delete(n) },
    addEventListener: (n: string, f: (e: unknown) => void) => on.set(n, f),
    removeEventListener: (n: string) => on.delete(n),
  } as unknown as Document;
  const stop = watchKeyboard(doc);
  on.get('keydown')!({ key: 'a' });
  assert.equal(attrs.has(KEYBOARD_ATTR), false);
  on.get('keydown')!({ key: 'Tab' });
  assert.equal(attrs.has(KEYBOARD_ATTR), true);
  on.get('pointerdown')!({});
  assert.equal(attrs.has(KEYBOARD_ATTR), false);
  stop();
  assert.equal(on.size, 0);
});
