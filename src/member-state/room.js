// The live room for one Claude Code session:
//   - your own member state, kept current from git every few seconds
//   - your copies of your teammates' states, and the news of what changed
//   - the state-sync connection (you host it, or you joined someone's)
//   - the room file the hooks read (room-file.js)

import os from 'node:os';
import * as git from './git.js';
import { backNews, changing, leftNews, newsFor, offlineNews } from './news.js';
import { removeRoom, writeRoom } from './room-file.js';
import { search, staleFiles } from './search.js';
import { LIMITS, addNote, finishTask, newState, setFiles, setTask } from './state.js';
import { lanAddresses, startHost } from '../state-sync/host.js';
import { joinHost } from '../state-sync/member.js';
import { isValidCode, newCode, roomKey } from '../state-sync/secret.js';

const GIT_CHECK_MS = 3000;
const OFFLINE_BLOCK_MINUTES = 30;
const NEWS_KEPT = 50;

export class Room {
  constructor(project) {
    this.project = project;
    this.root = git.repoRoot(project);   // null outside git: no file blocking then
    this.me = newState(git.userName(project) || os.userInfo().username);
    this.teammates = new Map();          // memberId -> { state, online, offlineSince }
    this.news = [];                      // { id, text }, newest last
    this.host = null;                    // set while we host the room
    this.connection = null;              // set while we're in someone else's room
    this.timer = null;
    this.size = null;                    // how many people our room holds, while we host it
  }

  get inRoom() {
    return this.host !== null || this.connection !== null;
  }

  // ---- Starting and leaving ----

  // Hosts a new room for `size` people, us included. Returns the code and where teammates can reach us.
  async pair(name, size = 4) {
    this.mustBeOutside();
    if (!Number.isInteger(size) || size < 2 || size > LIMITS.members) {
      throw new Error(`A room holds 2 to ${LIMITS.members} people.`);
    }
    this.rename(name);
    this.checkFiles();
    const code = newCode();
    this.size = size;
    this.host = await startHost({
      key: roomKey(code),
      size,
      myState: () => this.me,
      onState: (state) => this.receive(state),
      onGone: (memberId, left) => this.gone(memberId, left),
    });
    this.startChecking();
    this.save();
    return { code, port: this.host.port, addresses: lanAddresses() };
  }

  // Joins the room hosted at `address` ("ip" or "ip:port").
  async join(address, code, name) {
    this.mustBeOutside();
    if (!isValidCode(code)) {
      throw new Error("That isn't a coco code. Codes have 12 characters, like K7QM-2XWD-9FTR.");
    }
    this.rename(name);
    this.checkFiles();
    this.connection = await joinHost({
      key: roomKey(code),
      address,
      myState: () => this.me,
      onState: (state) => this.receive(state),
      onGone: (memberId, left) => this.gone(memberId, left),
      onClosed: () => this.hostLost(),
    });
    this.startChecking();
    this.save();
  }

  // Leaves on purpose. If we host, the room closes for everyone.
  leave() {
    this.host?.close();
    this.connection?.leave();
    this.host = null;
    this.size = null;
    this.connection = null;
    this.teammates.clear();
    clearInterval(this.timer);
    removeRoom(this.project);
  }

  mustBeOutside() {
    if (this.inRoom) {
      throw new Error('Already in a room. Call leave first.');
    }
  }

  rename(name) {
    if (name) {
      this.me.name = String(name).slice(0, 40);
    }
  }

  // ---- What the tools change ----

  announce(task) {
    setTask(this.me, task);
    this.publish();
  }

  finish(summary) {
    const entry = finishTask(this.me, summary, this.root ? git.headCommit(this.root) : '');
    this.publish();
    return entry;
  }

  // `files` are paths relative to the repo root that the note is about.
  shareNote(topic, text, files) {
    const hashes = {};
    for (const file of files.slice(0, LIMITS.noteFiles)) {
      hashes[file] = this.root ? git.fileHash(this.root, file) : '';
    }
    const note = addNote(this.me, topic, text, hashes);
    this.publish();
    return note;
  }

  // Teammates' notes and finished tasks matching `query`, each note with the files that
  // differ here from when it was written.
  ask(query) {
    const states = [...this.teammates.values()].map((teammate) => teammate.state);
    const results = search(states, query);
    return results.map((result) => {
      const stale = result.kind === 'note' && this.root ? staleFiles(this.root, result.item) : [];
      return { ...result, stale };
    });
  }

  status() {
    const teammates = [...this.teammates.values()].map((teammate) => ({ ...teammate.state, online: teammate.online }));
    return { me: this.me, inRoom: this.inRoom, hosting: this.host !== null, size: this.size, teammates };
  }

  // ---- Keeping our own state current ----

  // Re-reads our changed files from git; tells teammates if they changed.
  checkFiles() {
    if (this.root === null) {
      return;
    }
    const { files, unpushed } = git.changedFiles(this.root);
    if (setFiles(this.me, files, unpushed)) {
      this.publish();
    }
  }

  startChecking() {
    this.timer = setInterval(() => {
      this.checkFiles();
      this.forgetOldOffline();
    }, GIT_CHECK_MS);
    // Don't keep the process alive just for this timer.
    this.timer.unref();
  }

  publish() {
    this.host?.broadcast(this.me);
    this.connection?.send(this.me);
    this.save();
  }

  // ---- What teammates send ----

  receive(state) {
    if (state.memberId === this.me.memberId) {
      return;
    }
    const known = this.teammates.get(state.memberId);
    // An old copy of someone online is old news. Someone offline coming back always counts.
    if (known !== undefined && known.online && state.version <= known.state.version) {
      return;
    }
    const lines = newsFor(known?.state ?? null, state);
    if (known !== undefined && !known.online) {
      lines.unshift(backNews(state));
    }
    this.teammates.set(state.memberId, { state, online: true, offlineSince: null });
    this.addNews(lines);
    this.save();
  }

  // A teammate left on purpose (their blocks lift now) or dropped off (blocks stay for a while,
  // because a sleeping laptop still has its uncommitted changes).
  gone(memberId, left) {
    const teammate = this.teammates.get(memberId);
    if (teammate === undefined) {
      return;
    }
    if (left) {
      this.teammates.delete(memberId);
      this.addNews([leftNews(teammate.state)]);
    } else {
      teammate.online = false;
      teammate.offlineSince = Date.now();
      this.addNews([offlineNews(teammate.state, OFFLINE_BLOCK_MINUTES)]);
    }
    this.save();
  }

  // The host's connection ended: everyone we knew goes offline.
  hostLost() {
    // leave() clears the connection first, so a close we caused ourselves isn't news.
    if (this.connection === null) {
      return;
    }
    this.connection = null;
    for (const teammate of this.teammates.values()) {
      teammate.online = false;
      teammate.offlineSince ??= Date.now();
    }
    this.addNews([`The room's host is gone. Teammates' files stay blocked for up to ${OFFLINE_BLOCK_MINUTES} minutes. To reconnect, the host pairs again and you join with the new code.`]);
    this.save();
  }

  forgetOldOffline() {
    const cutoff = Date.now() - OFFLINE_BLOCK_MINUTES * 60_000;
    for (const [memberId, teammate] of this.teammates) {
      if (!teammate.online && teammate.offlineSince < cutoff) {
        this.teammates.delete(memberId);
        this.save();
      }
    }
  }

  // News ids follow the clock, so they keep rising across sessions (hooks remember the last one).
  addNews(lines) {
    for (const text of lines) {
      const last = this.news.at(-1)?.id ?? 0;
      this.news.push({ id: Math.max(Date.now(), last + 1), text });
    }
    this.news = this.news.slice(-NEWS_KEPT);
  }

  // ---- The file the hooks read ----

  save() {
    if (!this.inRoom && this.teammates.size === 0) {
      removeRoom(this.project);
      return;
    }
    const teammates = [...this.teammates.values()].map((teammate) => ({
      name: teammate.state.name,
      online: teammate.online,
      changing: changing(teammate.state),
    }));
    writeRoom(this.project, { repoRoot: this.root, teammates, news: this.news });
  }
}
