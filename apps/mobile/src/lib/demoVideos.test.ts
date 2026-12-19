import test from 'node:test';
import { existsSync } from 'node:fs';
import assert from 'node:assert/strict';
import { DEMO_QUEUE, DEMO_TINTS, DEMO_VIDEOS, SEEK_SETTLE_MS, chapterIndexAt, continueTarget, demoUrl, endGate, staleAfterSeek, stageRect, type DemoKey } from './demoVideos.ts';

const KEYS: DemoKey[] = ['hire', 'earn', 'map'];

test('the videos stream through the app-media function of the project the app talks to', () => {
  assert.equal(
    demoUrl('hire', 'https://wjxvingpfbfvkfqhrguj.supabase.co/'),
    'https://wjxvingpfbfvkfqhrguj.supabase.co/functions/v1/app-media/onboarding/demo-hire-v4.mp4',
  );
  assert.equal(demoUrl('map', ''), null);
  assert.equal(demoUrl('earn', undefined), null);
});

test('each film opens on its first chapter and plays all the way to its end', () => {
  for (const k of KEYS) {
    const v = DEMO_VIDEOS[k];
    assert.equal(v.chapters[0].start, 0, k);
    for (let i = 1; i < v.chapters.length; i++) assert.ok(v.chapters[i].start > v.chapters[i - 1].start, `${k} part ${i}`);
    assert.ok(v.total > v.chapters[v.chapters.length - 1].start, k);
    assert.equal(continueTarget(k, v.total - 0.1), 'end');
  }
  assert.deepEqual(KEYS.map((k) => DEMO_VIDEOS[k].total), [40, 34, 30]);
  for (const [k, count] of [['hire', 7], ['earn', 6], ['map', 5]] as const) {
    assert.equal(DEMO_VIDEOS[k].chapters.length, count);
    for (let i = 1; i <= count; i++) {
      assert.ok(existsSync(new URL(`../../assets/demo/${k}-${i}.jpg`, import.meta.url)), `${k} chapter ${i} still`);
    }
  }
});

test('each video has its own name and colour: Hire jade, Earn royal blue, the map ink', () => {
  assert.deepEqual(KEYS.map((k) => [DEMO_VIDEOS[k].name, DEMO_VIDEOS[k].tint]), [['Hire', 'h'], ['Earn', 'e'], ['Map', 'm']]);
});

test('white text reads on every part of every background, and the button ink reads on white (7:1)', () => {
  const lum = (hex: string) => {
    const c = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
    return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
  };
  for (const t of Object.values(DEMO_TINTS)) {
    for (const [, hex] of t.edge) assert.ok((lum(t.label) + 0.05) / (lum(hex) + 0.05) >= 4.5, hex);
    for (const hex of [...t.edge.map((e) => e[1]), t.button]) assert.ok(1.05 / (lum(hex) + 0.05) >= 7, hex);
  }
});

test('Continue jumps to the next part, and from the last part to what comes after the video', () => {
  assert.equal(chapterIndexAt('earn', 0), 0);
  assert.equal(chapterIndexAt('earn', 5.97), 1); // a hair before the start still counts as the new part
  assert.equal(continueTarget('earn', 3), 6);
  assert.equal(continueTarget('earn', 6), 13);
  assert.equal(continueTarget('earn', 31), 'end');
});

test('all three videos play, always Hire, then Earn, then the map', () => {
  assert.deepEqual(DEMO_QUEUE, ['hire', 'earn', 'map']);
});

test('after Continue, the old time the player still reports is ignored until it has arrived', () => {
  const seek = { to: 24.52, at: 1000 };
  assert.equal(staleAfterSeek(seek, 12, 1200), true);
  assert.equal(staleAfterSeek(seek, 24.5, 1200), false);
  assert.equal(staleAfterSeek(seek, 12, 1000 + SEEK_SETTLE_MS), false); // never stuck
  assert.equal(staleAfterSeek(null, 12, 1200), false);
});

test('an empty player that says "played to end" does not end the demo', () => {
  const g = endGate(88.82);
  assert.equal(g.ended(), false); // Android, before the video is in the player
  assert.equal(g.time(0), false);
  assert.equal(g.ended(), false);
  assert.equal(g.time(0.2), false);
  assert.equal(g.time(88.8), true);
  assert.equal(g.ended(), true);
});

test('a video started again does not end on the old time it first reports', () => {
  const g = endGate(88.82);
  assert.equal(g.time(88.9), false);
  assert.equal(g.time(0.2), false);
  assert.equal(g.time(88.9), true);
});

test('the frame shows only the 4:5 picture with room for live captions and Continue', () => {
  for (const [w, h] of [[320, 456], [360, 560], [360, 770], [411, 760], [1440, 805]]) {
    const r = stageRect(w, h);
    assert.ok(r.width <= Math.min(440, w - 32));
    assert.ok(r.frame <= r.width);
    assert.ok(Math.abs(r.frame / r.height - 4 / 5) < 0.001);
    assert.ok(Math.abs(r.height / r.videoHeight - 900 / 1160) < 0.001);
    assert.ok(r.height + (r.width < 350 ? 124 : 102) + 24 + 12 + 14 + 52 <= h);
  }
});
