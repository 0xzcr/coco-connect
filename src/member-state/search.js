// ask_room's search: finds teammates' notes and finished tasks that match a question.
// It's plain keyword matching on this machine, so it costs no model call and no tokens.
//
// shortcut: keyword matching misses synonyms ("mail" vs "email"); switch to embeddings if ask_room
// rarely finds what agents need.

import { fileHash } from './git.js';

// Lowercase words of two or more letters or digits.
function words(text) {
  const found = String(text).toLowerCase().match(/[a-z0-9]{2,}/g) ?? [];
  return new Set(found);
}

// How many of the query's words appear in `text`.
function overlap(queryWords, text) {
  const textWords = words(text);
  return [...queryWords].filter((word) => textWords.has(word)).length;
}

// One searchable item per note and finished task of a teammate.
function itemsOf(member) {
  const notes = member.notes.map((note) => ({
    kind: 'note',
    member,
    item: note,
    title: note.topic,
    body: `${note.text} ${Object.keys(note.files).join(' ')}`,
  }));
  const done = member.done.map((entry) => ({
    kind: 'done',
    member,
    item: entry,
    title: entry.task,
    body: entry.summary,
  }));
  return [...notes, ...done];
}

// The best `limit` matches for `query` across all teammates, best first.
// A word in the title counts double, because topics name what a note is about.
export function search(teammates, query, limit = 3) {
  const queryWords = words(query);
  const items = teammates.flatMap(itemsOf);
  const scored = items.map((entry) => ({ ...entry, score: 2 * overlap(queryWords, entry.title) + overlap(queryWords, entry.body) }));
  const matches = scored.filter((entry) => entry.score > 0);
  matches.sort((a, b) => b.score - a.score || b.item.at - a.item.at);
  return matches.slice(0, limit);
}

// The files a note is about whose content here differs from when the note was written:
// either this copy hasn't pulled the teammate's work yet, or the file changed since.
export function staleFiles(root, note) {
  const files = Object.keys(note.files);
  return files.filter((file) => fileHash(root, file) !== note.files[file]);
}
