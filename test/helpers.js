// Shared test helpers: throwaway git repos, a private plugin-data folder, and waiting.

import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// Every test run gets its own plugin-data folder, so room files never touch a real session's.
export const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'coco-test-data-'));
process.env.COCO_DATA_DIR = dataDir;

export function run(dir, ...args) {
  return execFileSync('git', args, { cwd: dir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
}

// A new repo with one committed file, api.js. Its real path, so it matches what git reports.
export function makeRepo(name) {
  const dir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), `coco-${name}-`)));
  run(dir, 'init', '-q');
  run(dir, 'config', 'user.name', name);
  run(dir, 'config', 'user.email', `${name}@example.com`);
  run(dir, 'config', 'core.autocrlf', 'false');
  fs.writeFileSync(path.join(dir, 'api.js'), 'export const version = 1;\n');
  run(dir, 'add', '.');
  run(dir, 'commit', '-q', '-m', 'first');
  return dir;
}

// Waits until `check()` is true, or fails after `ms`.
export async function waitFor(check, ms = 5000) {
  const deadline = Date.now() + ms;
  while (!check()) {
    if (Date.now() > deadline) {
      throw new Error('timed out waiting');
    }
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
}
