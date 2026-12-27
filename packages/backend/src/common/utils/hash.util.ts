import { createHmac, scryptSync, randomBytes, timingSafeEqual } from 'crypto';

/** @deprecated Static salt used by legacy hashes — only for backward-compat verification. */
const LEGACY_SALT = 'manifest-api-key-salt';
const KEY_LENGTH = 32;
const SALT_LENGTH = 16;

// The auth caches live in this process only, so a salt drawn at boot is
// enough: entries are never compared across processes or restarts.
const CACHE_KEY_SALT = randomBytes(32);

/**
 * Hash an API key with a per-key random salt.
 * Returns `salt_hex:hash_hex` format.
 */
export function hashKey(input: string): string {
  const salt = randomBytes(SALT_LENGTH);
  const hash = scryptSync(input, salt, KEY_LENGTH);
  return `${salt.toString('hex')}:${hash.toString('hex')}`;
}

/**
 * Verify an API key against a stored hash.
 * Supports both new `salt_hex:hash_hex` format and legacy 64-char hex format.
 */
export function verifyKey(input: string, storedHash: string): boolean {
  if (storedHash.includes(':')) {
    const [saltHex, hashHex] = storedHash.split(':');
    const salt = Buffer.from(saltHex, 'hex');
    const expected = Buffer.from(hashHex, 'hex');
    const actual = scryptSync(input, salt, KEY_LENGTH);
    return expected.length === KEY_LENGTH && timingSafeEqual(actual, expected);
  }
  // Legacy: static salt, 64-char hex hash — use timing-safe comparison
  if (!/^[0-9a-fA-F]{64}$/.test(storedHash)) return false;
  const legacyHashBuf = scryptSync(input, LEGACY_SALT, KEY_LENGTH);
  const storedBuf = Buffer.from(storedHash, 'hex');
  return timingSafeEqual(legacyHashBuf, storedBuf);
}

export function keyPrefix(key: string): string {
  return key.substring(0, 12);
}

/**
 * The in-memory cache key for an API key: HMAC-SHA256 keyed by the token over a
 * per-process salt. Deterministic within the process, so a guard can find the
 * entry again, and never the token itself. Keys are random high-entropy
 * strings, so a fast keyed hash is enough here (no password KDF on the hot
 * path); the stored `key_hash` stays scrypt.
 */
export function tokenCacheKey(token: string): string {
  return createHmac('sha256', token).update(CACHE_KEY_SALT).digest('hex');
}
