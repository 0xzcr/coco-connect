// A member: connects to the host's WebSocket server with the pairing code.
// The messages are the ones listed in host.js.
//
// Client code follows the ws README: https://github.com/websockets/ws#sending-and-receiving-text-data
// and its FAQ heartbeat for clients (close if the host stops pinging).

import WebSocket from 'ws';
import { cleanState } from '../member-state/state.js';
import { DEFAULT_PORT, MAX_MESSAGE_BYTES } from './host.js';
import { open, seal } from './secret.js';

// The host pings every 15 s; a little over two missed pings means it's gone.
const HOST_SILENT_MS = 35_000;

// "192.168.1.20" or "192.168.1.20:7778" -> "192.168.1.20:7778".
export function withPort(address) {
  const text = String(address).trim();
  return /:\d+$/.test(text) ? text : `${text}:${DEFAULT_PORT}`;
}

// Joins the room at `address`. Resolves once the host has welcomed us.
//   key        the room key from the pairing code
//   myState()  returns our own current state
//   onState    called with each teammate's state when it arrives or changes
//   onGone     called with (memberId, left) when a teammate leaves or drops off
//   onClosed   called once if the connection to the host ends after joining
export function joinHost({ key, address, myState, onState, onGone, onClosed }) {
  return new Promise((resolve, reject) => {
    const socket = new WebSocket(`ws://${withPort(address)}`, { maxPayload: MAX_MESSAGE_BYTES, handshakeTimeout: 5000 });
    let joined = false;
    let failure = null;
    let silenceTimer = null;

    function send(message) {
      if (socket.readyState === WebSocket.OPEN) {
        socket.send(seal(key, message));
      }
    }

    function fail(reason) {
      failure = reason;
      socket.terminate();
    }

    // Restarted on every ping from the host; if it ever runs out, the host is gone.
    function expectPing() {
      clearTimeout(silenceTimer);
      silenceTimer = setTimeout(() => socket.terminate(), HOST_SILENT_MS);
    }

    function handle(message) {
      if (message.type === 'challenge') {
        send({ type: 'hello', nonce: message.nonce, state: myState() });
      }
      if (message.type === 'full') {
        const size = Number.isInteger(message.size) ? ` (${message.size} people)` : '';
        fail(`The room is full${size}. The host can open a bigger one.`);
      }
      if (message.type === 'welcome' && Array.isArray(message.states)) {
        joined = true;
        message.states.map(cleanState).filter(Boolean).forEach(onState);
        resolve(connection);
      }
      if (message.type === 'state') {
        const state = cleanState(message.state);
        if (state !== null) {
          onState(state);
        }
      }
      if (message.type === 'gone' && typeof message.memberId === 'string') {
        onGone(message.memberId, Boolean(message.left));
      }
    }

    socket.on('open', expectPing);
    socket.on('ping', expectPing);

    socket.on('message', (data) => {
      let message;
      try {
        message = open(key, data);
      } catch {
        fail('Wrong code: the host could not be understood with it. Check the code with the host.');
        return;
      }
      handle(message);
    });

    socket.on('error', (error) => {
      failure ??= `Could not reach a coco host at ${withPort(address)} (${error.code || error.message}).`;
    });

    socket.on('close', (code) => {
      clearTimeout(silenceTimer);
      if (joined) {
        onClosed();
        return;
      }
      // The host closes with 4001 when our messages don't open with its code.
      const reason = code === 4001 ? 'Wrong code. Check the code with the host.' : failure;
      reject(new Error(reason ?? 'The host closed the connection.'));
    });

    const connection = {
      // Our own state changed.
      send(state) {
        send({ type: 'state', state });
      },
      // Leaving on purpose: teammates drop our file blocks right away.
      leave() {
        send({ type: 'leave' });
        socket.close();
      },
    };
  });
}
