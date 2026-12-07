import test from 'node:test';
import assert from 'node:assert/strict';
import { DEMO_TINTS, DEMO_VIDEOS, SEEK_SETTLE_MS, STAGE, STAGE_SPOTS, chapterIndexAt, continueTarget, demoQueue, demoUrl, endGate, staleAfterSeek, stageRect, type DemoKey } from './demoVideos.ts';

const KEYS: DemoKey[] = ['hire', 'earn', 'map'];

test('the videos stream through the app-media function of the project the app talks to', () => {
  assert.equal(
    demoUrl('hire', 'https://wjxvingpfbfvkfqhrguj.supabase.co/'),
    'https://wjxvingpfbfvkfqhrguj.supabase.co/functions/v1/app-media/onboarding/demo-hire-v3.mp4',
  );
  assert.equal(demoUrl('map', ''), null);
  assert.equal(demoUrl('earn', undefined), null);
});

test('each video has its parts in order, starting at 0, and its start card after the last part', () => {
  for (const k of KEYS) {
    const v = DEMO_VIDEOS[k];
    assert.equal(v.chapters[0].start, 0, k);
    for (let i = 1; i < v.chapters.length; i++) assert.ok(v.chapters[i].start > v.chapters[i - 1].start, `${k} part ${i}`);
    assert.ok(v.end > v.chapters[v.chapters.length - 1].start && v.end < v.total, k);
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
    for (const hex of [...t.edge.map((e) => e[1]), t.button]) assert.ok(1.05 / (lum(hex) + 0.05) >= 7, hex);
  }
});

test('Continue jumps to the next part, and from the last part to what comes after the video', () => {
  assert.equal(chapterIndexAt('earn', 0), 0);
  assert.equal(chapterIndexAt('earn', 14.12), 1); // a hair before the start still counts as the new part
  assert.equal(continueTarget('earn', 3), 14.15);
  assert.equal(continueTarget('earn', 14.15), 35.42);
  assert.equal(continueTarget('earn', 70), 'end');
});

test('all three videos play: your own side, the other side, then the map', () => {
  assert.deepEqual(demoQueue('hire'), ['hire', 'earn', 'map']);
  assert.deepEqual(demoQueue('earn'), ['earn', 'hire', 'map']);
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

test('the phone, the text and Continue fit the space under the bars, centred', () => {
  for (const [w, h] of [[360, 560], [360, 770], [411, 760], [400, 900]]) {
    const r = stageRect(w, h);
    assert.ok(r.x >= -0.01 && r.x + r.w <= w + 0.01, `${w}x${h} width`);
    assert.ok(r.y + STAGE.top * r.s >= -0.01 && r.y + r.h <= h + 0.01, `${w}x${h} height`);
    assert.ok(Math.abs(r.x - (w - r.w) / 2) < 0.01);
  }
  assert.ok(STAGE_SPOTS.lab.y >= STAGE.top && STAGE_SPOTS.cont.y + STAGE_SPOTS.cont.h <= STAGE.h);
});
