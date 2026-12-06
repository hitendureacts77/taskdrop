import test from 'node:test';
import assert from 'node:assert/strict';
import { DEMO_VIDEOS, STAGE, STAGE_SPOTS, chapterIndexAt, continueTarget, demoQueue, demoUrl, endGate, stageRect, type DemoKey } from './demoVideos.ts';

const KEYS: DemoKey[] = ['hire', 'earn', 'map'];

test('the videos stream through the app-media function of the project the app talks to', () => {
  assert.equal(
    demoUrl('hire', 'https://wjxvingpfbfvkfqhrguj.supabase.co/'),
    'https://wjxvingpfbfvkfqhrguj.supabase.co/functions/v1/app-media/onboarding/demo-hire-v2.mp4',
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

test('Hire is jade, Earn is royal blue, and the map ends on the Hire map in jade', () => {
  assert.ok(DEMO_VIDEOS.hire.chapters.every((c) => c.tint === 'h'));
  assert.ok(DEMO_VIDEOS.earn.chapters.every((c) => c.tint === 'e'));
  const map = DEMO_VIDEOS.map.chapters;
  assert.equal(map[map.length - 1].tint, 'h');
});

test('Continue jumps to the next part, and from the last part to what comes after the video', () => {
  assert.equal(chapterIndexAt('earn', 0), 0);
  assert.equal(chapterIndexAt('earn', 14.12), 1); // a hair before the start still counts as the new part
  assert.equal(continueTarget('earn', 3), 14.15);
  assert.equal(continueTarget('earn', 14.15), 35.42);
  assert.equal(continueTarget('earn', 70), 'end');
});

test('each side plays its own video, then the map', () => {
  assert.deepEqual(demoQueue('hire'), ['hire', 'map']);
  assert.deepEqual(demoQueue('earn'), ['earn', 'map']);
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

test('the video fits inside the screen, centred, with the buttons over the drawn ones', () => {
  // A 20:9 phone (360x800) is the stage itself.
  assert.deepEqual(stageRect(360, 800), { x: 0, y: 0, w: 360, h: 800, s: 1 });
  // A wider screen (16:9) gets bands at the sides; a taller one at the top and bottom.
  const wide = stageRect(400, 711);
  assert.ok(wide.x > 0 && wide.y === 0 && Math.abs(wide.h - 711) < 0.01);
  const tall = stageRect(360, 900);
  assert.ok(tall.y > 0 && tall.x === 0);
  // The spots stay inside the stage.
  for (const q of [STAGE_SPOTS.skip, STAGE_SPOTS.cont]) {
    assert.ok(q.x >= 0 && q.y >= 0 && q.x + q.w <= STAGE.w && q.y + q.h <= STAGE.h);
  }
});
