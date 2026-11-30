// Two real sessions on this machine, talking over the encrypted WebSocket: the whole flow from
// the room board's walkthrough, including what the hooks see.

import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { readRoom } from '../src/member-state/room-file.js';
import { Room } from '../src/member-state/room.js';
import { dataDir, makeRepo, waitFor } from './helpers.js';

const CLI = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'src', 'cli.js');

// Runs one hook in `project` the way Claude Code would, and returns its parsed output (or null).
function hook(project, event, input) {
  const result = spawnSync(process.execPath, [CLI, 'hook', event], {
    input: JSON.stringify({ hook_event_name: event === 'pre' ? 'PreToolUse' : 'PostToolUse', ...input }),
    env: { ...process.env, CLAUDE_PROJECT_DIR: project, COCO_DATA_DIR: dataDir },
    encoding: 'utf8',
  });
  return result.stdout === '' ? null : JSON.parse(result.stdout).hookSpecificOutput;
}

test('ana hosts, ben joins: tasks, notes, edit blocks and news flow between them', async () => {
  const anaRepo = makeRepo('ana');
  const benRepo = makeRepo('ben');
  const ana = new Room(anaRepo);
  const ben = new Room(benRepo);

  // A wrong code never gets in.
  const { code, port } = await ana.pair('ana');
  await assert.rejects(ben.join(`127.0.0.1:${port}`, 'AAAA-AAAA-AAAA', 'ben'), /Wrong code/);

  await ben.join(`127.0.0.1:${port}`, code, 'ben');
  await waitFor(() => ana.status().teammates.length === 1);
  assert.equal(ben.status().teammates[0].name, 'ana');

  // Ana announces and shares a contract; Ben finds it by searching.
  ana.announce('password reset: backend');
  ana.shareNote('password reset API', 'POST /api/password-reset {email} -> 202 always', ['api.js']);
  await waitFor(() => ben.ask('password reset endpoint').length === 1);
  const [hit] = ben.ask('password reset endpoint');
  assert.equal(hit.item.topic, 'password reset API');
  assert.deepEqual(hit.stale, [], "ben's api.js is the same as when the note was written");

  // Ana changes api.js: Ben's edits to it are blocked, edits elsewhere aren't.
  fs.writeFileSync(path.join(anaRepo, 'api.js'), 'export const version = 2;\n');
  ana.checkFiles();
  await waitFor(() => readRoom(benRepo)?.teammates[0]?.changing.includes('api.js'));
  const blocked = hook(benRepo, 'pre', { tool_input: { file_path: path.join(benRepo, 'api.js') } });
  assert.equal(blocked.permissionDecision, 'deny');
  assert.match(blocked.permissionDecisionReason, /ana has changes in api\.js/);
  assert.equal(hook(benRepo, 'pre', { tool_input: { file_path: path.join(benRepo, 'other.js') } }), null);

  // The same block for Codex, whose apply_patch names files relative to the session's folder.
  const patch = (file) => `*** Begin Patch\n*** Add File: notes.md\n+hi\n*** Update File: ${file}\n@@\n-a\n+b\n*** End Patch`;
  const codexEdit = (file) => hook(benRepo, 'pre', { tool_name: 'apply_patch', cwd: benRepo, tool_input: { command: patch(file) } });
  assert.equal(codexEdit('api.js').permissionDecision, 'deny');
  assert.equal(codexEdit('other.js'), null);

  // A note written after the change is stale for Ben until he pulls.
  ana.shareNote('api version', 'version is 2 now', ['api.js']);
  await waitFor(() => ben.ask('api version').some((result) => result.item.topic === 'api version'));
  const fresh = ben.ask('api version').find((result) => result.item.topic === 'api version');
  assert.deepEqual(fresh.stale, ['api.js']);

  // Room news reaches Ben once, then not again.
  const news = hook(benRepo, 'post', {});
  assert.match(news.additionalContext, /ana is now working on "password reset: backend"/);
  assert.match(news.additionalContext, /ana shared a note: "password reset API"/);
  assert.equal(hook(benRepo, 'post', {}), null);

  // Ben leaves on purpose: Ana hears at once, and Ben's room file is gone.
  ben.leave();
  await waitFor(() => ana.status().teammates.length === 0);
  assert.equal(readRoom(benRepo), null);
  ana.leave();
  assert.equal(readRoom(anaRepo), null);
});

test('a room for 2 turns away a third person', async () => {
  const host = new Room(makeRepo('host'));
  const first = new Room(makeRepo('first'));
  const third = new Room(makeRepo('third'));
  await assert.rejects(host.pair('host', 9), /2 to 8 people/);

  const { code, port } = await host.pair('host', 2);
  await first.join(`127.0.0.1:${port}`, code, 'first');
  await assert.rejects(third.join(`127.0.0.1:${port}`, code, 'third'), /room is full \(2 people\)/);

  first.leave();
  host.leave();
});
