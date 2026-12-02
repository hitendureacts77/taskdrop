import test from 'node:test';
import assert from 'node:assert/strict';
import { aiJobTerms, aiWritePost, looksLikeSentence, resetAiHelper, withAllDetails } from './aiHelper.ts';

const input = { prompt: 'Fix my leaking tap', answers: [{ question: 'Where?', answer: 'Kitchen' }], style: 'professional' as const };
const good = { ai: true, title: 'Fix a leaking tap', description: 'A tap in the kitchen drips.', left: 2 };

function setup(reply: unknown | (() => Promise<unknown>), over: Record<string, unknown> = {}) {
  const calls: Record<string, unknown>[] = [];
  let clock = 1000;
  resetAiHelper({
    userId: async () => 'u1',
    invoke: async (body) => {
      calls.push(body);
      return typeof reply === 'function' ? (reply as () => Promise<unknown>)() : reply;
    },
    now: () => clock,
    timeoutMs: 50,
    ...over,
  });
  return { calls, tick: (ms: number) => (clock += ms) };
}

test('looksLikeSentence: words and non-Latin letters', () => {
  assert.equal(looksLikeSentence(''), false);
  assert.equal(looksLikeSentence('plumber'), false);
  assert.equal(looksLikeSentence('plumber near me'), true);
  assert.equal(looksLikeSentence('  two words '), false);
  assert.equal(looksLikeSentence('ప్లంబర్'), true);
  assert.equal(looksLikeSentence('नल ठीक'), true);
  assert.equal(looksLikeSentence('12 34'), false);
});

test('a good answer comes back trimmed', async () => {
  const { calls } = setup(good);
  const r = await aiWritePost(input);
  assert.deepEqual(r, { title: good.title, description: good.description, left: 2 });
  assert.equal(calls[0]!.kind, 'post');
});

test('input is trimmed before sending', async () => {
  const { calls } = setup(good);
  await aiWritePost({
    prompt: 'x'.repeat(900),
    answers: Array.from({ length: 12 }, () => ({ question: 'q'.repeat(300), answer: 'a'.repeat(300) })),
    style: 'short',
  });
  const b = calls[0] as { prompt: string; answers: { question: string; answer: string }[] };
  assert.equal(b.prompt.length, 600);
  assert.equal(b.answers.length, 8);
  assert.equal(b.answers[0]!.answer.length, 200);
});

test('guests never call the server', async () => {
  const { calls } = setup(good, { userId: async () => null });
  assert.deepEqual(await aiWritePost(input), { no: 'sign_in' });
  assert.deepEqual(await aiJobTerms('a b c'), { no: 'sign_in' });
  assert.equal(calls.length, 0);
});

test('odd answers, errors and slow answers are busy', async () => {
  for (const bad of [
    null,
    'x',
    { ai: true, title: 5, description: 'd', left: 1 },
    { ai: true, title: 't'.repeat(81), description: 'd', left: 1 },
    { ai: true, title: 't', description: 'd'.repeat(1501), left: 1 },
    { ai: true, title: 't', description: 'd' },
  ]) {
    setup(bad);
    assert.deepEqual(await aiWritePost(input), { no: 'busy' });
  }
  setup(async () => {
    throw new Error('boom');
  });
  assert.deepEqual(await aiWritePost(input), { no: 'busy' });
  setup(() => new Promise(() => {}));
  assert.deepEqual(await aiWritePost(input), { no: 'busy' });
});

test('a "no" is remembered for 10 minutes, busy and unsafe are not', async () => {
  const s = setup({ ai: false, reason: 'off' });
  assert.deepEqual(await aiWritePost(input), { no: 'off' });
  await aiWritePost(input);
  assert.equal(s.calls.length, 1);
  s.tick(10 * 60 * 1000 + 1);
  await aiWritePost(input);
  assert.equal(s.calls.length, 2);

  const u = setup({ ai: false, reason: 'unsafe' });
  await aiWritePost(input);
  await aiWritePost(input);
  assert.equal(u.calls.length, 2);
  const b = setup({ ai: false, reason: 'busy' });
  await aiWritePost(input);
  await aiWritePost(input);
  assert.equal(b.calls.length, 2);
});

test('limit_you keeps its left count and is remembered', async () => {
  const s = setup({ ai: false, reason: 'limit_you', left: 0 });
  assert.deepEqual(await aiWritePost(input), { no: 'limit_you', left: 0 });
  await aiJobTerms('one two three');
  assert.equal(s.calls.length, 1);
});

test('job terms are validated and cached per normalised text', async () => {
  const s = setup({ ai: true, terms: ['plumber', 'tap repair'], left: 4 });
  const a = await aiJobTerms('Fix  my TAP');
  assert.deepEqual(a, { terms: ['plumber', 'tap repair'], left: 4 });
  await aiJobTerms('fix my tap');
  assert.equal(s.calls.length, 1);
  assert.equal(s.calls[0]!.kind, 'jobs');

  for (const bad of [
    { ai: true, terms: [], left: 1 },
    { ai: true, terms: ['a', 'b', 'c', 'd', 'e'], left: 1 },
    { ai: true, terms: ['x'.repeat(31)], left: 1 },
    { ai: true, terms: [1], left: 1 },
  ]) {
    setup(bad);
    assert.deepEqual(await aiJobTerms('some words here'), { no: 'busy' });
  }
});

test('the term cache holds at most 50 entries', async () => {
  const s = setup({ ai: true, terms: ['a'], left: 1 });
  for (let i = 0; i < 51; i++) await aiJobTerms(`word ${i} here`);
  assert.equal(s.calls.length, 51);
  await aiJobTerms('word 0 here');
  assert.equal(s.calls.length, 52);
  await aiJobTerms('word 50 here');
  assert.equal(s.calls.length, 52);
});

test('job terms without left are fine', async () => {
  setup({ ai: true, terms: ['plumber'] });
  assert.deepEqual(await aiJobTerms('fix my tap'), { terms: ['plumber'] });
});

test('a draft is sent in the body and clipped; no draft key when none is given', async () => {
  const { calls } = setup(good);
  await aiWritePost({ ...input, draft: { title: ` ${'t'.repeat(100)} `, description: 'd'.repeat(2000) } });
  const draft = calls[0]!.draft as { title: string; description: string };
  assert.equal(draft.title.length, 80);
  assert.equal(draft.description.length, 1500);
  await aiWritePost(input);
  assert.equal('draft' in calls[1]!, false);
});

test('the post call has its own, longer timeout', async () => {
  setup(() => new Promise((r) => setTimeout(() => r(good), 120)), { postTimeoutMs: 400 });
  assert.equal((await aiWritePost(input) as { left?: number }).left, 2);
  setup(() => new Promise((r) => setTimeout(() => r(good), 120)), { postTimeoutMs: 30 });
  assert.deepEqual(await aiWritePost(input), { no: 'busy' });
});

test('withAllDetails adds only the missing answers, ignoring case and spacing, without the trailing ?', () => {
  const answers = [
    { question: 'Where?', answer: 'Kitchen' },
    { question: 'What time?', answer: '5  PM' },
    { question: 'Anything else?', answer: '   ' },
  ];
  assert.equal(withAllDetails('Fix a tap', 'The tap in the KITCHEN drips.', answers), 'The tap in the KITCHEN drips.\n• What time: 5  PM');
  assert.equal(withAllDetails('Fix a tap', 'Kitchen tap, come at 5 pm.', answers), 'Kitchen tap, come at 5 pm.');
  assert.equal(withAllDetails('Fix a kitchen tap', 'Drips.', [{ question: 'Where?', answer: 'kitchen' }]), 'Drips.');
});

test('withAllDetails treats a hyphen as the same as an en dash, and plain quotes as curly ones', () => {
  const answers = [
    { question: 'Which level?', answer: 'Classes 6–10' },
    { question: 'Whose?', answer: 'My son’s' },
  ];
  assert.equal(withAllDetails('Math tutor', "• Level: Classes 6-10\nFor my son's homework.", answers), "• Level: Classes 6-10\nFor my son's homework.");
});

test('withAllDetails returns null when the result is over 1500 characters', () => {
  assert.equal(withAllDetails('t', 'x'.repeat(1490), [{ question: 'Q?', answer: 'long answer here' }]), null);
});
