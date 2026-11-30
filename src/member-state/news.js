// Room news: what changed about a teammate, as short one-liners for the hooks to pass to Claude.
//
// Teammates choose their own names, tasks and note topics, so those always appear quoted
// (JSON.stringify keeps them on one line). That way a teammate's text can't pose as a new line
// of news or as an instruction.

// A teammate's name on one line.
function nameOf(state) {
  return state.name.replace(/\s+/g, ' ');
}

// "a.js, b.js and 3 more": a file list short enough for one line.
export function shortList(files) {
  const shown = files.slice(0, 4).map((file) => JSON.stringify(file)).join(', ');
  const rest = files.length - 4;
  return rest > 0 ? `${shown} and ${rest} more` : shown;
}

// Every file a member is changing, uncommitted or unpushed.
export function changing(state) {
  return [...state.files, ...state.unpushed];
}

function fileNews(name, before, after) {
  const lines = [];
  const had = new Set(changing(before));
  const has = new Set(changing(after));
  const started = changing(after).filter((file) => !had.has(file));
  const stopped = changing(before).filter((file) => !has.has(file));

  if (started.length > 0) {
    lines.push(`${name} started changing ${shortList(started)} (edits to those are blocked for you until they push).`);
  }
  if (stopped.length > 0) {
    lines.push(`${name} is done with ${shortList(stopped)} (pushed or reverted). If they pushed, pull before you edit those.`);
  }
  return lines;
}

function noteNews(name, before, after) {
  const known = new Set(before.notes.map((note) => note.id));
  const fresh = after.notes.filter((note) => !known.has(note.id));
  return fresh.map((note) => `${name} shared a note: ${JSON.stringify(note.topic)}. Call ask_room to read it.`);
}

function doneNews(name, before, after) {
  const known = new Set(before.done.map((entry) => `${entry.at}`));
  const fresh = after.done.filter((entry) => !known.has(`${entry.at}`));
  return fresh.map((entry) => `${name} finished ${JSON.stringify(entry.task)} (${entry.commit || 'no commit'}). Pull before relying on it.`);
}

// What changed between two copies of one teammate's state. `before` is null when they just joined.
export function newsFor(before, after) {
  const name = nameOf(after);
  if (before === null) {
    const task = after.task === '' ? '' : `, working on ${JSON.stringify(after.task)}`;
    return [`${name} joined the room${task}.`];
  }

  const lines = [];
  if (after.task !== before.task && after.task !== '') {
    lines.push(`${name} is now working on ${JSON.stringify(after.task)}.`);
  }
  lines.push(...fileNews(name, before, after));
  lines.push(...doneNews(name, before, after));
  lines.push(...noteNews(name, before, after));
  return lines;
}

export function offlineNews(state, minutes) {
  return `${nameOf(state)} went offline. Their files stay blocked for up to ${minutes} minutes.`;
}

export function backNews(state) {
  return `${nameOf(state)} is back online.`;
}

export function leftNews(state) {
  return `${nameOf(state)} left the room.`;
}
