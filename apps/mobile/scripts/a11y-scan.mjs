/**
 * Finds tappable elements a screen reader cannot name (full app review D10). Reads the .tsx source with the
 * TypeScript parser; a11y-scan.test.mjs runs it over src/ in `npm test`.
 *
 * A Pressable (or TouchableOpacity...) must have:
 *   - a role (`accessibilityRole` or `role`), so it is announced as a button, link, tab...;
 *   - a name: `accessibilityLabel`, or words inside it. One that draws only an icon, a picture or nothing needs the label.
 * One that is not a control of its own (a card that only stops a tap reaching the dimmed page behind it) says so
 * with `accessible={false}`. `Pressy` (components/primitives) sets the role itself and takes the name as `label`.
 *
 *   node apps/mobile/scripts/a11y-scan.mjs      lists what is missing
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

const TAPPABLE = new Set(['Pressable', 'Pressy', 'TouchableOpacity', 'TouchableHighlight', 'TouchableWithoutFeedback', 'AnimatedPressable', 'Animated.Pressable']);
const TEXT = new Set(['Text', 'RNText', 'Animated.Text']);
/** Elements that draw no words. Anything else inside a control (a Text, a component of ours) counts as having some. */
const WORDLESS = new Set([
  'View', 'Animated.View', 'Icon', 'Image', 'Animated.Image', 'Svg', 'G', 'Path', 'Circle', 'Rect', 'Line', 'Ellipse', 'Polyline',
  'Drop', 'ActivityIndicator', 'HitArea', 'LinearGradient', 'SlideIn', 'Fragment', 'React.Fragment',
]);

function hasWords(node) {
  // A glyph standing in for an icon (✕, −, +, ★, ›) is not a name.
  if (ts.isJsxText(node)) return /[\p{L}\p{N}]/u.test(node.text);
  if (ts.isJsxElement(node) || ts.isJsxSelfClosingElement(node)) {
    const open = ts.isJsxElement(node) ? node.openingElement : node;
    const tag = open.tagName.getText();
    if (!WORDLESS.has(tag) && !TEXT.has(tag)) return true;
    return ts.isJsxElement(node) && node.children.some(hasWords);
  }
  if (ts.isJsxExpression(node)) {
    const e = node.expression;
    return e ? expressionHasWords(e) : false;
  }
  if (ts.isJsxFragment(node)) return node.children.some(hasWords);
  return false;
}

/** `{open ? <Icon/> : null}` draws no words; `{label}`, `{renderRow()}` and a render function may. */
function expressionHasWords(e) {
  if (ts.isParenthesizedExpression(e)) return expressionHasWords(e.expression);
  if (ts.isConditionalExpression(e)) return expressionHasWords(e.whenTrue) || expressionHasWords(e.whenFalse);
  if (ts.isBinaryExpression(e)) return expressionHasWords(e.right);
  if (e.kind === ts.SyntaxKind.NullKeyword || e.kind === ts.SyntaxKind.FalseKeyword) return false;
  if (ts.isJsxElement(e) || ts.isJsxSelfClosingElement(e) || ts.isJsxFragment(e)) return hasWords(e);
  if (ts.isArrowFunction(e) || ts.isFunctionExpression(e)) {
    const body = e.body;
    if (!ts.isBlock(body)) return expressionHasWords(body);
    return body.statements.some((s) => ts.isReturnStatement(s) && s.expression && expressionHasWords(s.expression));
  }
  return true;
}

/** What is missing in one file's source: [{ line, missing: ['role'|'name'] }]. */
export function scanSource(source, fileName = 'x.tsx') {
  const sf = ts.createSourceFile(fileName, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const found = [];
  const visit = (node) => {
    const open = ts.isJsxElement(node) ? node.openingElement : ts.isJsxSelfClosingElement(node) ? node : null;
    if (open && TAPPABLE.has(open.tagName.getText())) {
      const attrs = new Map();
      for (const a of open.attributes.properties) {
        if (ts.isJsxAttribute(a)) attrs.set(a.name.getText(), a.initializer ? a.initializer.getText() : '{true}');
      }
      if (attrs.get('accessible') !== '{false}') {
        const missing = [];
        const pressy = open.tagName.getText() === 'Pressy';
        if (!pressy && !attrs.has('accessibilityRole') && !attrs.has('role')) missing.push('role');
        const labelled = attrs.has('accessibilityLabel') || attrs.has('aria-label') || (pressy && attrs.has('label'));
        if (!labelled && !(ts.isJsxElement(node) && node.children.some(hasWords))) missing.push('name');
        if (missing.length) found.push({ line: sf.getLineAndCharacterOfPosition(open.getStart()).line + 1, missing });
      }
    }
    // Words that can be tapped need to say what they are.
    if (open && TEXT.has(open.tagName.getText())) {
      const names = new Set(open.attributes.properties.map((a) => (ts.isJsxAttribute(a) ? a.name.getText() : '')));
      if (names.has('onPress') && !names.has('accessibilityRole') && !names.has('role')) {
        found.push({ line: sf.getLineAndCharacterOfPosition(open.getStart()).line + 1, missing: ['role'] });
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return found;
}

/** Every .tsx file under src/, as [{ file: 'screens/X.tsx', line, missing }]. */
export function scanApp(root = fileURLToPath(new URL('../src', import.meta.url))) {
  const out = [];
  const walk = (dir) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) walk(path);
      else if (path.endsWith('.tsx')) {
        const file = relative(root, path).split(sep).join('/');
        for (const f of scanSource(readFileSync(path, 'utf8'), path)) out.push({ file, ...f });
      }
    }
  };
  walk(root);
  return out;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const found = scanApp();
  for (const f of found) console.log(`${f.file}:${f.line}  no ${f.missing.join(', no ')}`);
  console.log(`${found.length} missing`);
}
