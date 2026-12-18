import crypto from 'node:crypto';
import { assertSafeId } from '../db/paths.js';

const SCRYPT_N = 16384;
const SCRYPT_R = 8;
const SCRYPT_P = 1;
const KEY_LENGTH = 64;
const SALT_BYTES = 16;
const SESSION_TOKEN_BYTES = 32;

const DUMMY_SALT = '00112233445566778899aabbccddeeff';

/**
 * Hashes a plaintext password using `crypto.scryptSync` with a random 16-byte salt.
 */
export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(SALT_BYTES).toString('hex');
  const derived = crypto.scryptSync(password, salt, KEY_LENGTH, {
    N: SCRYPT_N,
    r: SCRYPT_R,
    p: SCRYPT_P,
  });
  return `scrypt:${salt}:${derived.toString('hex')}`;
}

/**
 * Verifies a plaintext password against a stored `scrypt:<salt>:<hash>` record
 * in constant time using `crypto.timingSafeEqual`.
 */
export function verifyPassword(password: string, stored: string): boolean {
  const parts = stored.split(':');
  if (parts.length !== 3 || parts[0] !== 'scrypt') {
    return false;
  }
  const [, salt, hashHex] = parts;
  if (!salt || !hashHex || hashHex.length % 2 !== 0 || !/^[0-9a-f]+$/i.test(hashHex)) {
    return false;
  }

  const expectedBuf = Buffer.from(hashHex, 'hex');
  if (expectedBuf.length === 0) {
    return false;
  }

  const derived = crypto.scryptSync(password, salt, expectedBuf.length, {
    N: SCRYPT_N,
    r: SCRYPT_R,
    p: SCRYPT_P,
  });
  if (derived.length !== expectedBuf.length) {
    return false;
  }

  return crypto.timingSafeEqual(derived, expectedBuf);
}

/**
 * Executes a constant-cost scrypt derivation when a username is not found
 * to reduce timing differences on failed login attempts.
 */
export function performDummyPasswordCheck(password: string): void {
  crypto.scryptSync(password, DUMMY_SALT, KEY_LENGTH, {
    N: SCRYPT_N,
    r: SCRYPT_R,
    p: SCRYPT_P,
  });
}

/**
 * Generates an opaque 32-byte (64-hex-char) cryptographically random session token.
 */
export function generateSessionToken(): string {
  return crypto.randomBytes(SESSION_TOKEN_BYTES).toString('hex');
}

/**
 * Generates a strict safe identifier matching `^[a-z0-9-]{8,64}$`.
 */
export function generateSafeId(prefix: string): string {
  const cleanPrefix = prefix.toLowerCase().replace(/[^a-z0-9-]/g, '') || 'id';
  const ts = Date.now().toString(36);
  const rand = crypto.randomBytes(5).toString('hex');
  return assertSafeId(`${cleanPrefix}-${ts}-${rand}`);
}
