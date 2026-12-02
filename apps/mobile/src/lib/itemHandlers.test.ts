import test from 'node:test';
import assert from 'node:assert/strict';
import { itemHandlers } from './itemHandlers.ts';

type Row = { id: string; price: number };

test('the same item keeps the same functions, and they act on its newest copy with the newest action', () => {
  const seen: string[] = [];
  let actions = { open: (r: Row) => seen.push(`old ${r.id} ${r.price}`) };
  const of = itemHandlers<Row, 'open'>((r) => r.id, () => actions);
  const first = of({ id: 'a', price: 1 });
  actions = { open: (r: Row) => seen.push(`new ${r.id} ${r.price}`) };
  const again = of({ id: 'a', price: 2 });
  assert.equal(again.open, first.open);
  first.open();
  assert.deepEqual(seen, ['new a 2']);
});

test('different items get their own', () => {
  const seen: string[] = [];
  const of = itemHandlers<Row, 'open'>((r) => r.id, () => ({ open: (r: Row) => seen.push(r.id) }));
  const a = of({ id: 'a', price: 1 });
  const b = of({ id: 'b', price: 1 });
  assert.notEqual(a.open, b.open);
  b.open();
  a.open();
  assert.deepEqual(seen, ['b', 'a']);
});
