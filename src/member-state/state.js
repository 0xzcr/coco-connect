// One member's state: the record every teammate keeps a copy of.
//
//   memberId   random id for this session
//   name       how teammates see you
//   task       what you're working on now
//   files      uncommitted changes, relative to the repo root
//   unpushed   changed in local commits no remote has yet (not repeating `files`)
//   done       your last finished tasks: { task, summary, commit, at }
//   notes      what your agent learned and shared: { id, topic, text, files: { path: hash }, at }
//   version    goes up with every change; a copy with a lower version is old news
//
// The limits keep the state small, because it travels to every teammate on every change.

import { randomUUID } from 'node:crypto';

export const LIMITS = {
  members: 8,        // the most people a room can hold, you included (pair picks the size)
  done: 10,          // finished tasks kept per member
  notes: 20,         // notes kept per member; the oldest drops off
  noteText: 300,     // characters in one note
  noteTopic: 80,     // characters in a note's topic
  noteFiles: 10,     // files one note can point at
  task: 200,         // characters in a task or a finished-task summary
  files: 500,        // changed files listed per member
};

export function newState(name) {
  return {
    memberId: randomUUID(),
    name,
    task: '',
    files: [],
    unpushed: [],
    done: [],
    notes: [],
    version: Date.now(),
  };
}

// Marks a change. Clock time keeps versions rising across restarts; +1 covers two changes in one ms.
export function bump(state) {
  state.version = Math.max(Date.now(), state.version + 1);
}

// Keeps the newest `limit` items of a list (new items are added at the end).
function keepNewest(list, limit) {
  return list.slice(Math.max(0, list.length - limit));
}

export function setTask(state, task) {
  state.task = task.slice(0, LIMITS.task);
  bump(state);
}

// Moves the current task to `done`. Returns the entry, or null when there was no task.
export function finishTask(state, summary, commit) {
  if (state.task === '') {
    return null;
  }
  const entry = { task: state.task, summary: summary.slice(0, LIMITS.task), commit, at: Date.now() };
  state.done = keepNewest([...state.done, entry], LIMITS.done);
  state.task = '';
  bump(state);
  return entry;
}

// `hashes` maps each file the note is about to its current content hash.
export function addNote(state, topic, text, hashes) {
  const note = {
    id: randomUUID().slice(0, 8),
    topic: topic.slice(0, LIMITS.noteTopic),
    text: text.slice(0, LIMITS.noteText),
    files: hashes,
    at: Date.now(),
  };
  state.notes = keepNewest([...state.notes, note], LIMITS.notes);
  bump(state);
  return note;
}

// Updates the changed-file lists from git. Returns true if anything changed.
export function setFiles(state, files, unpushed) {
  const nextFiles = files.slice(0, LIMITS.files);
  const nextUnpushed = unpushed.slice(0, LIMITS.files);
  const same = nextFiles.join('\n') === state.files.join('\n') && nextUnpushed.join('\n') === state.unpushed.join('\n');
  if (same) {
    return false;
  }
  state.files = nextFiles;
  state.unpushed = nextUnpushed;
  bump(state);
  return true;
}

// ---- Checking what teammates send ----
// A teammate's state arrives over the network, so every field is checked and cut to size
// before we keep it. Anything with the wrong shape is dropped, not trusted.

function isObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function text(value, limit) {
  return String(value ?? '').slice(0, limit);
}

// The items of `value` that are strings, at most `limit` of them.
function stringList(value, limit) {
  if (!Array.isArray(value)) {
    return [];
  }
  return value.filter((item) => typeof item === 'string').slice(0, limit);
}

// The newest `limit` items of `value` that are objects.
function objectList(value, limit) {
  if (!Array.isArray(value)) {
    return [];
  }
  return keepNewest(value.filter(isObject), limit);
}

// A note's { path: hash } map, keeping only string pairs.
function cleanHashes(value) {
  if (!isObject(value)) {
    return {};
  }
  const pairs = Object.entries(value).filter(([file, hash]) => typeof file === 'string' && typeof hash === 'string');
  return Object.fromEntries(pairs.slice(0, LIMITS.noteFiles));
}

function cleanNote(raw) {
  return {
    id: text(raw.id, 16),
    topic: text(raw.topic, LIMITS.noteTopic),
    text: text(raw.text, LIMITS.noteText),
    files: cleanHashes(raw.files),
    at: Number(raw.at) || 0,
  };
}

function cleanDone(raw) {
  return {
    task: text(raw.task, LIMITS.task),
    summary: text(raw.summary, LIMITS.task),
    commit: text(raw.commit, 40),
    at: Number(raw.at) || 0,
  };
}

// Returns a cleaned copy of a teammate's state, or null if it isn't a state at all.
export function cleanState(raw) {
  if (!isObject(raw) || typeof raw.memberId !== 'string' || typeof raw.version !== 'number') {
    return null;
  }
  return {
    memberId: text(raw.memberId, 64),
    name: text(raw.name, 40) || 'teammate',
    task: text(raw.task, LIMITS.task),
    files: stringList(raw.files, LIMITS.files),
    unpushed: stringList(raw.unpushed, LIMITS.files),
    done: objectList(raw.done, LIMITS.done).map(cleanDone),
    notes: objectList(raw.notes, LIMITS.notes).map(cleanNote),
    version: raw.version,
  };
}
