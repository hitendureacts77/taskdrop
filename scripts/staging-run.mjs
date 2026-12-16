// Coordinate a local admin suite or a one-off Node walk with the app tests.
// From the user repo:
//   node scripts/staging-run.mjs --admin "../Taskdrop administrator" e2e/smoke.spec.ts
//   node scripts/staging-run.mjs ./my-staging-walk.cjs
// Use the usual npm run test:e2e for the app. It acquires its own slot.
import { spawn } from 'node:child_process';
import { resolve } from 'node:path';
import { takeStagingSlot } from './lib/staging-slot.mjs';

const args = process.argv.slice(2);
const admin = args[0] === '--admin';
if (admin) args.shift();
const target = args.shift();
if (!target) throw new Error('Supply a Node walk script, or --admin followed by the admin checkout path.');
const cwd = admin ? resolve(target) : process.cwd();
const entry = admin ? resolve(cwd, 'node_modules/@playwright/test/cli.js') : resolve(target);
if (admin) args.unshift('test');

const release = await takeStagingSlot();
try {
  const child = spawn(process.execPath, [entry, ...args], { cwd, stdio: 'inherit' });
  process.exitCode = await new Promise((done, fail) => {
    child.once('error', fail);
    child.once('exit', (code) => done(code ?? 1));
  });
} finally {
  release();
}
