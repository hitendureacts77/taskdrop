import test from 'node:test';
import assert from 'node:assert/strict';
import { countsAlongside, noteOpen, openGuess } from './offerCountsAlongside.ts';
import { forgetEverything } from './freshness.ts';

const counter = (bids: Record<string, number>) => {
  const calls: string[][] = [];
  const count = async (ids: string[]) => {
    calls.push(ids);
    return new Map(ids.filter((id) => bids[id] !== undefined).map((id) => [id, bids[id]]));
  };
  return { calls, count };
};

test('the early ask goes out before the lists answer (same tick, so the same batch)', async () => {
  const { calls, count } = counter({ a: 2 });
  let release!: (ids: string[]) => void;
  const lists = new Promise<string[]>((r) => (release = r));
  const p = countsAlongside(['a', 'b'], lists, count);
  assert.deepEqual(calls, [['a', 'b']]);
  release(['a', 'b']);
  assert.deepEqual(await p, new Map([['a', 2]]));
  assert.equal(calls.length, 1);
});

test('a right guess costs one ask; a new open task costs one more, for that task only', async () => {
  const { calls, count } = counter({ a: 1, c: 4 });
  const got = await countsAlongside(['a', 'b'], Promise.resolve(['a', 'c']), count);
  assert.deepEqual(calls, [['a', 'b'], ['c']]);
  assert.deepEqual(got, new Map([['a', 1], ['c', 4]]));
});

test('same answer as one plain ask: tasks no longer open are dropped', async () => {
  const bids = { a: 3, b: 5, c: 1 };
  const { count } = counter(bids);
  const plain = await counter(bids).count(['a', 'c']);
  assert.deepEqual(await countsAlongside(['a', 'b'], Promise.resolve(['a', 'c']), count), plain);
});

test('a failed ask fails the read, like before', async () => {
  const count = async () => {
    throw new Error('down');
  };
  await assert.rejects(countsAlongside(['a'], Promise.resolve(['a']), count), /down/);
});

test('ids are kept per person and emptied with every other memory', () => {
  noteOpen('u1', ['a']);
  noteOpen('u2', ['b']);
  assert.deepEqual(openGuess('u1'), ['a']);
  assert.deepEqual(openGuess('u2'), ['b']);
  forgetEverything();
  assert.deepEqual(openGuess('u1'), []);
});
