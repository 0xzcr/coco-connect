// The pairing code, and the encryption it unlocks.
//
// The code is 12 random characters (60 bits), read out loud like "K7QM-2XWD-9FTR". Both sides
// turn it into the same AES-256 key with scrypt, so the code itself never crosses the network.
// scrypt is deliberately slow, so someone who records the traffic can't try all 2^60 codes.
//
// Every message is sealed with AES-256-GCM, which both hides it and proves it came from someone
// who knows the code: a message changed or forged on the way fails to open.
// Node's crypto docs: https://nodejs.org/api/crypto.html (scryptSync, createCipheriv with GCM)

import { createCipheriv, createDecipheriv, randomBytes, scryptSync } from 'node:crypto';

// Crockford's base32: digits and letters without I, L, O and U, which are easy to misread.
const ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
const SALT = 'coco-connect room v1';
const IV_BYTES = 12;
const TAG_BYTES = 16;

// A new random code, in three groups of four.
export function newCode() {
  // 256 is a multiple of 32, so `byte % 32` picks every character equally often.
  const characters = [...randomBytes(12)].map((byte) => ALPHABET[byte % 32]).join('');
  return `${characters.slice(0, 4)}-${characters.slice(4, 8)}-${characters.slice(8)}`;
}

// The code as typed by a person: any case, with or without dashes or spaces, and the easily
// confused letters read as the digits they look like (I and L as 1, O as 0).
export function normalizeCode(text) {
  return String(text)
    .toUpperCase()
    .replace(/[^0-9A-Z]/g, '')
    .replace(/[IL]/g, '1')
    .replace(/O/g, '0');
}

export function isValidCode(text) {
  const code = normalizeCode(text);
  return code.length === 12 && [...code].every((character) => ALPHABET.includes(character));
}

// The 32-byte room key for a code. Takes about 50 ms, on purpose.
export function roomKey(code) {
  return scryptSync(normalizeCode(code), SALT, 32);
}

// Encrypts one message: [12-byte IV][16-byte tag][ciphertext].
export function seal(key, message) {
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  const ciphertext = Buffer.concat([cipher.update(JSON.stringify(message), 'utf8'), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), ciphertext]);
}

// Decrypts one message. Throws if it was sealed with another key or changed on the way.
export function open(key, sealed) {
  const data = Buffer.from(sealed);
  const iv = data.subarray(0, IV_BYTES);
  const tag = data.subarray(IV_BYTES, IV_BYTES + TAG_BYTES);
  const decipher = createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAuthTag(tag);
  const plaintext = Buffer.concat([decipher.update(data.subarray(IV_BYTES + TAG_BYTES)), decipher.final()]);
  return JSON.parse(plaintext.toString('utf8'));
}
