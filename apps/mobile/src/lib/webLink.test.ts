import test from 'node:test';
import assert from 'node:assert/strict';
import { linkTo, opensElsewhere } from './webLink.ts';

const g = globalThis as { document?: unknown };

test('D7: on a phone there is no href and the press just runs', () => {
  delete g.document;
  let went = 0;
  const p = linkTo('/wallet', () => went++);
  assert.equal(p.href, undefined);
  p.onPress();
  assert.equal(went, 1);
});

test('D7: on the website a plain click stays in the app, a new-tab click is left to the browser', () => {
  g.document = {};
  try {
    let went = 0;
    let stopped = 0;
    const p = linkTo('/wallet', () => went++);
    assert.equal(p.href, '/wallet');
    p.onPress({ button: 0, preventDefault: () => stopped++ });
    assert.deepEqual([went, stopped], [1, 1]);
    for (const e of [{ ctrlKey: true }, { metaKey: true }, { shiftKey: true }, { button: 1 }]) {
      p.onPress({ ...e, preventDefault: () => stopped++ });
    }
    assert.deepEqual([went, stopped], [1, 1]);
    // A screen with no address stays a button.
    assert.equal(linkTo(null, () => {}).href, undefined);
    assert.equal(opensElsewhere(undefined), false);
  } finally {
    delete g.document;
  }
});
