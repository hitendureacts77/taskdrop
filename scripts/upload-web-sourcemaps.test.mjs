import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

for (const scenario of ['success', 'rejected', 'missing CLI', 'missing token', 'empty export']) {
  test(`web source maps: ${scenario}`, (t) => {
    const root = mkdtempSync(join(tmpdir(), 'web maps '));
    t.after(() => rmSync(root, { recursive: true, force: true }));
    mkdirSync(join(root, 'scripts/lib'), { recursive: true });
    for (const file of ['upload-web-sourcemaps.mjs', 'lib/sentry-target.mjs']) {
      copyFileSync(new URL(file, import.meta.url), join(root, 'scripts', file));
    }
    const dist = join(root, 'dist with spaces');
    mkdirSync(join(dist, 'nested'), { recursive: true });
    const map = join(dist, 'nested/app.js.map');
    const js = join(dist, 'nested/app.js');
    if (scenario !== 'empty export') writeFileSync(map, '{}');
    writeFileSync(js, 'app');
    const bin = join(root, 'apps/mobile/node_modules/@sentry/cli/bin');
    mkdirSync(bin, { recursive: true });
    if (scenario !== 'missing CLI') {
      writeFileSync(join(bin, 'sentry-cli'), `
        const assert = require('node:assert/strict');
        assert.equal(process.env.SENTRY_AUTH_TOKEN, 'test-eu');
        assert.deepEqual(process.argv.slice(2), ['sourcemaps','upload','--org','taskdrop-eu',
          '--project','taskdrop','--ignore','sw.js','--strict','--wait-for','120',process.env.TEST_DIST]);
        assert.ok(require('node:fs').existsSync(process.env.TEST_MAP));
        console.log('mock upload');
        process.exitCode = Number(process.env.TEST_EXIT);
      `);
    }
    const result = spawnSync(process.execPath, ['scripts/upload-web-sourcemaps.mjs', dist], {
      cwd: root, encoding: 'utf8',
      env: {
        EXPO_PUBLIC_SENTRY_DSN: 'https://abc@o1.ingest.de.sentry.io/2',
        SENTRY_AUTH_TOKEN_TASKDROP_EU: scenario === 'missing token' ? '' : 'test-eu',
        SENTRY_AUTH_TOKEN: 'wrong-region',
        TEST_DIST: dist, TEST_MAP: map, TEST_EXIT: scenario === 'rejected' ? '1' : '0',
      },
    });
    assert.equal(result.status, scenario === 'success' ? 0 : 1, result.stderr);
    assert.equal(result.stdout.includes('mock upload'), ['success', 'rejected'].includes(scenario));
    assert.equal(existsSync(map), false);
    assert.equal(existsSync(js), true);
    assert.doesNotMatch(result.stdout + result.stderr, /test-eu|wrong-region/);
  });
}
