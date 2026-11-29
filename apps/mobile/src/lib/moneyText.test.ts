import test from 'node:test';
import assert from 'node:assert/strict';
import { withdrawalLine } from './moneyText.ts';

const day = (iso: string) => iso.slice(0, 10);
const base = {
  reference: null,
  failure_note: null,
  created_at: '2026-11-20T10:00:00Z',
  updated_at: '2026-11-22T10:00:00Z',
  sent_at: null,
};

test('withdrawalLine: waiting while requested or processing', () => {
  for (const status of ['requested', 'processing'] as const) {
    const w = withdrawalLine({ ...base, status }, day);
    assert.equal(w.tone, 'waiting');
    assert.equal(w.label, 'Waiting');
    assert.match(w.detail, /2026-11-20/);
  }
});

test('withdrawalLine: paid shows the day and the reference the admin typed', () => {
  const w = withdrawalLine({ ...base, status: 'paid', reference: 'UPI · 624100112233' }, day);
  assert.equal(w.label, 'Paid');
  assert.equal(w.detail, 'Sent 2026-11-22 · UPI · 624100112233');
  const bare = withdrawalLine({ ...base, status: 'paid', reference: '624100112233', sent_at: '2026-11-21T09:00:00Z' }, day);
  assert.equal(bare.detail, 'Sent 2026-11-21 · UTR 624100112233');
  assert.equal(withdrawalLine({ ...base, status: 'paid' }, day).detail, 'Sent 2026-11-22');
});

test('withdrawalLine: failed reads as Returned with the reason', () => {
  const w = withdrawalLine({ ...base, status: 'failed', failure_note: 'UPI id closed' }, day);
  assert.equal(w.tone, 'returned');
  assert.equal(w.label, 'Returned');
  assert.equal(w.detail, 'Given back 2026-11-22 · UPI id closed');
  assert.equal(withdrawalLine({ ...base, status: 'failed' }, day).detail, 'Given back 2026-11-22');
});

test('withdrawalLine: cancelled', () => {
  assert.equal(withdrawalLine({ ...base, status: 'cancelled' }, day).label, 'Cancelled');
});
