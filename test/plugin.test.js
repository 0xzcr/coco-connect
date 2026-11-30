// The plugin as Claude Code and Codex load it: the bundled MCP server answers over stdio, the
// manifests point at the bundle, and the bundle matches the source.

import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import * as esbuild from 'esbuild';
import { buildOptions } from '../scripts/build.js';
import { readRoom } from '../src/member-state/room-file.js';
import { VERSION } from '../src/version.js';
import { dataDir, makeRepo } from './helpers.js';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const readJson = (file) => JSON.parse(fs.readFileSync(path.join(root, file), 'utf8'));

// Starts the bundled MCP server the way an agent does, and returns a way to call its tools.
async function startServer({ env, cwd }) {
  const server = spawn(process.execPath, [path.join(root, 'dist', 'coco.mjs'), 'mcp'], {
    env: { ...env, COCO_DATA_DIR: dataDir },
    cwd,
    stdio: ['pipe', 'pipe', 'inherit'],
  });
  const responses = new Map();
  readline.createInterface({ input: server.stdout }).on('line', (line) => {
    const message = JSON.parse(line);
    responses.set(message.id, message);
  });

  // MCP over stdio is one JSON-RPC message per line.
  let nextId = 1;
  function send(message) {
    server.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', ...message })}\n`);
  }
  async function request(method, params) {
    const id = nextId++;
    send({ id, method, params });
    while (!responses.has(id)) {
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    return responses.get(id).result;
  }
  async function call(name, args) {
    const result = await request('tools/call', { name, arguments: args });
    return { text: result.content[0].text, isError: result.isError === true };
  }
  // The agent ends the session by closing stdin; the server exits on its own.
  async function stop() {
    const exited = new Promise((resolve) => server.on('exit', resolve));
    server.stdin.end();
    await exited;
  }

  await request('initialize', { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'test', version: '1' } });
  send({ method: 'notifications/initialized' });
  return { request, call, stop };
}

test('dist/coco.mjs is up to date with the source (run npm run build)', async () => {
  const outfile = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'coco-build-')), 'coco.mjs');
  await esbuild.build({ ...buildOptions, outfile });
  assert.ok(fs.readFileSync(outfile).equals(fs.readFileSync(path.join(root, 'dist', 'coco.mjs'))));
});

test('versions match, and the manifests run the bundle', () => {
  assert.equal(readJson('package.json').version, VERSION);
  assert.equal(readJson('.claude-plugin/plugin.json').version, VERSION);
  assert.equal(readJson('plugin.json').version, VERSION);
  assert.deepEqual(readJson('.mcp.json').mcpServers.coco.args, ['${CLAUDE_PLUGIN_ROOT}/dist/coco.mjs', 'mcp']);
  assert.deepEqual(readJson('mcp.json').mcpServers.coco.args, ['${PLUGIN_ROOT}/dist/coco.mjs', 'mcp']);

  const hooks = readJson('hooks/hooks.json').hooks;
  const commands = Object.values(hooks).flat().flatMap((entry) => entry.hooks);
  // Shell strings, not an args list: Codex's docs only show that form, and Claude Code runs both.
  assert.ok(commands.every((command) => command.command.startsWith('node "${CLAUDE_PLUGIN_ROOT}/dist/coco.mjs" hook ')));
});

test('Claude Code: the bundled MCP server lists the tools and answers calls', async () => {
  const project = makeRepo('mcp');
  const server = await startServer({ env: { ...process.env, CLAUDE_PROJECT_DIR: project } });

  const list = await server.request('tools/list', {});
  const names = list.tools.map((tool) => tool.name).sort();
  assert.deepEqual(names, ['announce', 'ask_room', 'finish', 'join', 'leave', 'pair', 'share_note', 'status']);

  assert.match((await server.call('ask_room', { query: 'anything' })).text, /Nothing in the room matches/);
  assert.match((await server.call('status', {})).text, /Not in a room/);
  await server.stop();
});

test('Codex: started outside the project, pair needs the project folder and opens the room there', async () => {
  const project = makeRepo('codex');
  const env = { ...process.env };
  delete env.CLAUDE_PROJECT_DIR;
  // Codex starts a plugin's MCP server in the plugin's own folder.
  const server = await startServer({ env, cwd: root });

  const missing = await server.call('pair', { users: 2 });
  assert.ok(missing.isError);
  assert.match(missing.text, /Pass project/);

  const opened = await server.call('pair', { users: 2, project });
  assert.match(opened.text, /Room open for 2 people/);
  assert.notEqual(readRoom(project), null, 'the hooks, running in the project folder, find the room');

  await server.call('leave', {});
  await server.stop();
});
