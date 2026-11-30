// The host: whoever pairs first opens the WebSocket server, and everyone else connects to it.
// The host passes each member's state on to everyone else, so all copies stay in sync.
//
// Every message is sealed with the room key (see secret.js). A connection goes:
//
//   host   -> member  { type: 'challenge', nonce }      a fresh random value for this connection
//   member -> host    { type: 'hello', nonce, state }   proves it knows the code, and isn't a replay
//   host   -> member  { type: 'welcome', states }       everyone already in the room
//   either -> other   { type: 'state', state }          a member's state changed
//   member -> host    { type: 'leave' }                 leaving on purpose (not a dropped connection)
//   host   -> members { type: 'gone', memberId, left }  someone left, or their connection dropped
//
// Server code follows the ws README: https://github.com/websockets/ws#simple-server and its
// "How to detect and close broken connections?" FAQ for the ping/pong heartbeat.

import { randomBytes } from 'node:crypto';
import os from 'node:os';
import { WebSocketServer } from 'ws';
import { LIMITS, cleanState } from '../member-state/state.js';
import { open, seal } from './secret.js';

export const DEFAULT_PORT = 7778;
export const MAX_MESSAGE_BYTES = 1024 * 1024;
const HEARTBEAT_MS = 15_000;

// This machine's IPv4 addresses that teammates on the same network could reach.
export function lanAddresses() {
  const adapters = Object.values(os.networkInterfaces()).flat();
  const usable = adapters.filter((entry) => entry.family === 'IPv4' && !entry.internal && !entry.address.startsWith('169.254.'));
  return usable.map((entry) => entry.address);
}

// Opens the server on `port` (0 picks any free port). Resolves once it's listening.
function listen(port) {
  return new Promise((resolve, reject) => {
    const server = new WebSocketServer({ port, maxPayload: MAX_MESSAGE_BYTES });
    server.once('listening', () => resolve(server));
    server.once('error', reject);
  });
}

// Starts hosting a room.
//   key        the room key from the pairing code
//   port       preferred port; if it's taken, any free port is used
//   size       how many people the room holds, the host included
//   myState()  returns the host's own current state
//   onState    called with each member's state when it arrives or changes
//   onGone     called with (memberId, left) when a member leaves or drops off
export async function startHost({ key, port = DEFAULT_PORT, size = LIMITS.members, myState, onState, onGone }) {
  const members = new Map();   // memberId -> { socket, state }

  let server;
  try {
    server = await listen(port);
  } catch (error) {
    if (error.code !== 'EADDRINUSE') {
      throw error;
    }
    server = await listen(0);
  }

  function send(socket, message) {
    socket.send(seal(key, message));
  }

  // Sends to every member except `exceptId`.
  function sendToOthers(exceptId, message) {
    for (const [memberId, member] of members) {
      if (memberId !== exceptId) {
        send(member.socket, message);
      }
    }
  }

  // Stores a member's newer state and passes it on. Older copies are ignored.
  function acceptState(socket, raw) {
    const state = cleanState(raw);
    const known = members.get(state?.memberId);
    if (state === null || (known && known.socket !== socket) || (known && state.version <= known.state.version)) {
      return;
    }
    members.set(state.memberId, { socket, state });
    sendToOthers(state.memberId, { type: 'state', state });
    onState(state);
  }

  function admit(socket, state) {
    // The same member reconnecting before its old connection timed out: drop the old one.
    const previous = members.get(state.memberId);
    if (previous) {
      members.delete(state.memberId);
      previous.socket.terminate();
    }
    if (members.size >= size - 1) {
      send(socket, { type: 'full', size });
      socket.close();
      return null;
    }
    const others = [...members.values()].map((member) => member.state);
    send(socket, { type: 'welcome', states: [myState(), ...others] });
    acceptState(socket, state);
    return state.memberId;
  }

  server.on('connection', (socket) => {
    const nonce = randomBytes(16).toString('hex');
    let memberId = null;
    let left = false;

    socket.isAlive = true;
    socket.on('pong', () => {
      socket.isAlive = true;
    });
    socket.on('error', () => {});

    socket.on('message', (data) => {
      let message;
      try {
        message = open(key, data);
      } catch {
        // Sealed with a different code, or tampered with.
        socket.close(4001, 'wrong code');
        return;
      }

      if (memberId === null) {
        const isHello = message.type === 'hello' && message.nonce === nonce;
        if (!isHello || cleanState(message.state) === null) {
          socket.close(4002, 'bad hello');
          return;
        }
        memberId = admit(socket, message.state);
        return;
      }
      if (message.type === 'state') {
        acceptState(socket, message.state);
      }
      if (message.type === 'leave') {
        left = true;
        socket.close();
      }
    });

    socket.on('close', () => {
      const current = members.get(memberId);
      if (memberId === null || current?.socket !== socket) {
        return;
      }
      members.delete(memberId);
      sendToOthers(memberId, { type: 'gone', memberId, left });
      onGone(memberId, left);
    });

    send(socket, { type: 'challenge', nonce });
  });

  // Drops connections that stopped answering pings (a laptop that slept or lost Wi-Fi).
  const heartbeat = setInterval(() => {
    for (const socket of server.clients) {
      if (socket.isAlive === false) {
        socket.terminate();
        continue;
      }
      socket.isAlive = false;
      socket.ping();
    }
  }, HEARTBEAT_MS);
  server.on('close', () => clearInterval(heartbeat));

  return {
    port: server.address().port,

    // The host's own state changed.
    broadcast(state) {
      sendToOthers(null, { type: 'state', state });
    },

    // Closes the room for everyone.
    close() {
      for (const socket of server.clients) {
        socket.close();
      }
      server.close();
    },
  };
}
