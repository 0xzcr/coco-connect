import assert from 'node:assert/strict';
import test from 'node:test';
import { isValidCode, newCode, normalizeCode, open, roomKey, seal } from '../src/state-sync/secret.js';

test('codes are 12 characters in three groups, and survive how people type them', () => {
  const code = newCode();
  assert.match(code, /^[0-9A-Z]{4}-[0-9A-Z]{4}-[0-9A-Z]{4}$/);
  assert.ok(isValidCode(code.toLowerCase().replace(/-/g, ' ')));
  assert.equal(normalizeCode('k7qm 2xwd 9ftr'), 'K7QM2XWD9FTR');
  assert.equal(normalizeCode('IOL'), '101', 'I and L read as 1, O as 0');
  assert.ok(!isValidCode('K7QM-2XWD'), 'too short');
});

test('a message opens only with the same code, and not after tampering', () => {
  const key = roomKey('K7QM-2XWD-9FTR');
  const sealed = seal(key, { type: 'hello', n: 1 });
  assert.deepEqual(open(roomKey('k7qm2xwd9ftr'), sealed), { type: 'hello', n: 1 });
  assert.throws(() => open(roomKey('K7QM-2XWD-9FTX'), sealed));

  const tampered = Buffer.from(sealed);
  tampered[tampered.length - 1] ^= 1;
  assert.throws(() => open(key, tampered));
});
