// Review H17: large documents and fixtures went into git unnoticed. A new file over the limit now fails the check:
// keep it out of git (or shrink it), and only if it really must be tracked, name it in ALLOWED with the reason.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';

const LIMIT_BYTES = 2 * 1024 * 1024;
const ALLOWED = new Set([]);

test('no tracked file is larger than 2 MB', () => {
  const root = fileURLToPath(new URL('..', import.meta.url));
  const files = execFileSync('git', ['ls-files', '-z'], { cwd: root, encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 }).split('\0').filter(Boolean);
  const big = files.filter((f) => {
    if (ALLOWED.has(f)) return false;
    try {
      return statSync(join(root, f)).size > LIMIT_BYTES;
    } catch {
      return false; // deleted in the working copy
    }
  });
  assert.deepEqual(big, []);
});
