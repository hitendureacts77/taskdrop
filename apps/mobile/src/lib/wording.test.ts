// One word per thing on screen (full app review I17): task, offer, worker, customer. See AGENTS.md, "Words on
// screen". Reads every string, template and JSX text in the app; code names (types, enum values, keys) are left alone.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

const src = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const BANNED = /\b(jobs?|helpers?|posters?|quotes?|taskers?|hirers?)\b/i;
// "request" and "order" are fine as verbs (Request changes), not as another name for a task.
const TASK_BY_ANOTHER_NAME = /\b(a|your|my|this|that|own|another|emergency) (request|order)\b|\brequests posted\b|\bpost(ed)? requests?\b|\b(your|my) (requests|orders)\b/i;

/** Not the thing the word was replaced for. */
const ALLOWED: RegExp[] = [
  /^(jobs|helpers):/, // cache keys
  /^home-jobs-chip-/, // test id
  /Job referral|Job search help|Government jobs|job applications|Apply to jobs for me|gig or side job/, // employment
  /Poster, flyer or banner/,
  /^quotes? bids?\b/, // words people type into Help search
  /\(\?:someone\|somebody/, // the pattern that reads what people typed
  /Find a helper for a few hours a day/, // a household helper, in the words someone would post
  /server refused a request/, // a log line about a web request
  /^Matched to your skills and the jobs you.ve finished\.$|^Jobs near me$/, // owner-approved Find work > For you words (design Find-Work-For-You)
  /^How big is the job\?$|^\(add to the quote\)$/, // the old words, kept to read a half-made post (lib/postWizard.ts)
];

const walk = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(join(dir, e.name)) : [join(dir, e.name)]));

/** The words a person could read in one file. */
function strings(file: string): { line: number; text: string }[] {
  const sf = ts.createSourceFile(file, readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true);
  const found: { line: number; text: string }[] = [];
  const visit = (n: ts.Node) => {
    let parts: string[] | null = null;
    if (ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n) || ts.isJsxText(n)) parts = [n.text];
    else if (ts.isTemplateExpression(n)) parts = [n.head.text, ...n.templateSpans.map((s) => s.literal.text)];
    if (parts) {
      const p = n.parent;
      const text = parts.join('${}').trim().replace(/\s+/g, ' ');
      // A lone lower-case word is a code name ('jobs' is a map layer), except when it is a plural being picked
      // (n === 1 ? 'task' : 'tasks') or a count's words ({ one, many }): those are read on screen.
      const countWord =
        (ts.isConditionalExpression(p) && /===? ?1\b/.test(p.condition.getText())) ||
        (ts.isPropertyAssignment(p) && /^(one|many)$/.test(p.name.getText()));
      const code =
        ts.isImportDeclaration(p) || ts.isExportDeclaration(p) || ts.isLiteralTypeNode(p) || ts.isCaseClause(p) ||
        (ts.isBinaryExpression(p) && /[=!]==?/.test(p.operatorToken.getText())) ||
        (!countWord && /^[a-z0-9_.:/\-?=&]+$/.test(text)) || /^[a-zA-Z]+([A-Z][a-z]+)+$/.test(text) || /\bselect\b|!inner|_id\b|\(\*\)/.test(text);
      if (!code) found.push({ line: sf.getLineAndCharacterOfPosition(n.getStart()).line + 1, text });
    }
    ts.forEachChild(n, visit);
  };
  visit(sf);
  return found;
}

test('on-screen words: task, offer, worker, customer', () => {
  const wrong: string[] = [];
  for (const file of walk(src)) {
    const rel = relative(src, file).split(sep).join('/');
    // The legal pages keep their own defined terms (they change only with the lawyer).
    if (!/\.tsx?$/.test(file) || /\.test\./.test(file) || rel.startsWith('legal/')) continue;
    for (const s of strings(file)) {
      if ((BANNED.test(s.text) || TASK_BY_ANOTHER_NAME.test(s.text)) && !ALLOWED.some((re) => re.test(s.text))) wrong.push(`${rel}:${s.line}  ${s.text.slice(0, 100)}`);
    }
  }
  assert.deepEqual(wrong, []);
});
