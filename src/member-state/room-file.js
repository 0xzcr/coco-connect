// The room as the hooks see it.
//
// The MCP server (one per Claude Code or Codex session) keeps the live room. Hooks are short-lived
// processes, so the server writes what they need to one JSON file per project, in ~/.coco-connect:
//
//   { pid, repoRoot, teammates: [{ name, online, changing }], news: [{ id, text }] }
//
// shortcut: one coco room per repo per machine; two sessions in the same repo share one file.
// Use separate clones or worktrees to test two sessions on one machine.

import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { repoRoot } from './git.js';

// One fixed folder per user, not CLAUDE_PLUGIN_DATA: Codex's docs don't say it gives that to MCP
// servers as well as hooks, and both sides must find the same file. COCO_DATA_DIR is for tests.
function folder() {
  return process.env.COCO_DATA_DIR || path.join(os.homedir(), '.coco-connect');
}

// The session's project. Claude Code names it; Codex runs hooks in the session's folder. The repo
// root, when there is one, so a session started in a subfolder still finds its room.
export function projectDir() {
  const dir = process.env.CLAUDE_PROJECT_DIR || process.cwd();
  return repoRoot(dir) || dir;
}

// Where the room file for `project` lives. `kind` is "room" or "seen".
function filePath(project, kind) {
  const key = createHash('sha256').update(path.resolve(project)).digest('hex').slice(0, 16);
  return path.join(folder(), `${key}.${kind}.json`);
}

function readJson(file) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return null;
  }
}

// Writes to a temporary file first and renames it, so a hook never reads half a file.
function writeJson(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const temporary = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(temporary, JSON.stringify(value));
  fs.renameSync(temporary, file);
}

// True while the process that wrote the room is still running.
function isRunning(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    // EPERM: the process exists but belongs to another user.
    return error.code === 'EPERM';
  }
}

export function writeRoom(project, room) {
  writeJson(filePath(project, 'room'), { pid: process.pid, ...room });
}

// The room for `project`, or null if there's none, or the session that wrote it has ended
// (a crashed session must not keep blocking edits).
export function readRoom(project) {
  const room = readJson(filePath(project, 'room'));
  if (room === null || !isRunning(room.pid)) {
    return null;
  }
  return room;
}

export function removeRoom(project) {
  fs.rmSync(filePath(project, 'room'), { force: true });
}

// The id of the last news item the hooks already passed on.
export function lastSeenNews(project) {
  return readJson(filePath(project, 'seen'))?.id ?? 0;
}

export function markNewsSeen(project, id) {
  writeJson(filePath(project, 'seen'), { id });
}
