import test from 'node:test';
import assert from 'node:assert/strict';
import { HELP_ARTICLES, HELP_TOPICS, POPULAR_IDS, articleById, forMoneyFlow, popularArticles, scoreArticle, searchArticles, suggestArticles } from './helpArticles.ts';

test('about 25 articles, every topic used, ids unique, popular ids exist', () => {
  assert.ok(HELP_ARTICLES.length >= 24 && HELP_ARTICLES.length <= 30);
  assert.equal(new Set(HELP_ARTICLES.map((a) => a.id)).size, HELP_ARTICLES.length);
  for (const t of HELP_TOPICS) assert.ok(HELP_ARTICLES.some((a) => a.topic === t.key), t.key);
  assert.equal(POPULAR_IDS.length, 5);
  assert.equal(popularArticles().length, 5);
});

test('search: title beats text, plurals match, nonsense and empty find nothing', () => {
  assert.equal(searchArticles('refunds')[0]?.id, 'refund');
  assert.equal(searchArticles('sign-in code')[0]?.id, 'no-code');
  assert.equal(searchArticles('delete my account')[0]?.id, 'delete-account');
  assert.deepEqual(searchArticles('zzzxqv'), []);
  assert.deepEqual(searchArticles('   '), []);
  assert.deepEqual(searchArticles('the of how'), []);
});

test('search: limit and a keyword hit outranks a body-only hit', () => {
  assert.ok(searchArticles('payment', 3).length <= 3);
  const a = articleById('refund')!;
  assert.ok(scoreArticle(a, 'refund') > scoreArticle(a, 'workers'));
});

test('suggestions need a real match and give at most 3', () => {
  assert.deepEqual(suggestArticles('hello'), []);
  const s = suggestArticles('I did not get my sign-in code by text');
  assert.ok(s.length >= 1 && s.length <= 3);
  assert.equal(s[0]?.id, 'no-code');
});

test('old wallet wording only for those on the old wallet', () => {
  const a = articleById('get-paid')!;
  assert.equal(forMoneyFlow(a, false).title, a.title);
  assert.equal(forMoneyFlow(a, true).title, 'How do I withdraw money?');
  const b = articleById('fees')!;
  assert.equal(forMoneyFlow(b, true), b);
});
