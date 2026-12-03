// Full app review D10: every tappable element has a role and a spoken name.
import test from 'node:test';
import assert from 'node:assert/strict';
import { scanApp, scanSource } from './a11y-scan.mjs';

const missing = (jsx) => scanSource(`const x = (${jsx});`).flatMap((f) => f.missing);

test('the scan finds an icon-only button with no label, and passes a named one', () => {
  assert.deepEqual(missing('<Pressable onPress={f} accessibilityRole="button"><Icon name="close" /></Pressable>'), ['name']);
  assert.deepEqual(missing('<Pressable onPress={f}><View><Icon name="close" /></View></Pressable>'), ['role', 'name']);
  assert.deepEqual(missing('<Pressable onPress={f} accessibilityRole="button" />'), ['name']);
  assert.deepEqual(missing('<Pressable accessibilityRole="button"><RNText>✕</RNText></Pressable>'), ['name']);
  assert.deepEqual(missing('<Pressy onPress={f}><Icon name="close" /></Pressy>'), ['name']);
  assert.deepEqual(missing('<RNText onPress={f}>Change</RNText>'), ['role']);
  for (const ok of [
    '<Pressable accessibilityRole="button" accessibilityLabel="Close"><Icon name="close" /></Pressable>',
    '<Pressable accessibilityRole="button"><RNText>Save</RNText></Pressable>',
    '<Pressable accessibilityRole="button">{({ pressed }) => <RNText>{label}</RNText>}</Pressable>',
    '<Pressy label="Close"><Icon name="close" /></Pressy>',
    '<Pressy><RNText>Save</RNText></Pressy>',
    '<Pressable accessible={false} />',
  ]) assert.deepEqual(missing(ok), [], ok);
});

test('no screen or component has a tappable element without a role and a name', () => {
  const found = scanApp().map((f) => `${f.file}:${f.line} no ${f.missing.join(', no ')}`);
  assert.deepEqual(found, [], 'add accessibilityRole and accessibilityLabel (or words) to these; see scripts/a11y-scan.mjs');
});
