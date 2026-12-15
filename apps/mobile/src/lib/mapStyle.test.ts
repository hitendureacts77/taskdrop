import assert from 'node:assert/strict';
import test from 'node:test';
import { featureFilter } from '@maplibre/maplibre-gl-style-spec';
import { guardLabelNumbers } from './mapStyle.ts';

test('OpenFreeMap skips missing label numbers without warnings and keeps numeric cutoffs', (t) => {
  const warnings = t.mock.method(console, 'warn', () => {});
  for (const [name, op, limit, outside] of [['ref_length', '<=', 6, 7], ['rank', '>=', 2, 1]] as const) {
    const filter = ['all', [op, ['get', name], limit], ['==', ['get', 'class'], 'road']];
    const style = { version: 8, sources: {}, layers: [{ id: 'label', type: 'symbol', source: 'base', filter }] };
    const guarded = guardLabelNumbers(style);
    const compiled = featureFilter(guarded.layers[0].filter, 'layers[0].filter');
    const matches = (properties: Record<string, unknown>) =>
      compiled.filter({ zoom: 10 }, { type: 2, properties: { class: 'road', ...properties } });
    assert.equal(matches({}), false);
    assert.equal(matches({ [name]: String(limit) }), false);
    assert.equal(matches({ [name]: limit }), true);
    assert.equal(matches({ [name]: outside }), false);
    assert.equal(matches({ [name]: limit, class: 'water' }), false);
    assert.deepEqual(guardLabelNumbers(guarded), guarded);
  }
  assert.equal(warnings.mock.callCount(), 0);
});

test('leave unrelated layers and optional branches intact', () => {
  const comparison = ['<=', ['get', 'rank'], 3];
  const layers = [
    { type: 'symbol', filter: ['any', comparison, ['has', 'name']] },
    { type: 'symbol', filter: ['all', ['>=', ['get', 'height'], 5]] },
    { type: 'line', filter: ['all', comparison] },
    { type: 'background' },
  ];
  assert.deepEqual(guardLabelNumbers({ version: 8, sources: {}, layers }).layers, layers);
});

test('dark woodland retains its colour and opacity when the texture is missing', () => {
  const fallback = { 'fill-color': 'rgb(32,32,32)', 'fill-opacity': ['interpolate', ['linear'], ['zoom'], 8, 0, 10, 0.8] };
  const wood = { id: 'landcover_wood', type: 'fill', paint: { ...fallback, 'fill-pattern': 'wood-pattern' } };
  const other = { ...wood, id: 'other' };
  const changed = { ...wood, paint: { ...fallback, 'fill-pattern': 'new-pattern' } };
  const result = guardLabelNumbers({ version: 8, sources: {}, layers: [wood, other, changed] });
  assert.deepEqual(result.layers, [{ ...wood, paint: fallback }, other, changed]);
  assert.equal(wood.paint['fill-pattern'], 'wood-pattern');
});
