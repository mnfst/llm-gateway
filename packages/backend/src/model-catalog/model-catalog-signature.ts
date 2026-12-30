import { createHash, createPublicKey, verify, type KeyObject } from 'node:crypto';

/**
 * Public keys of Manifest's catalog signing keys (raw Ed25519, base64). A
 * snapshot is applied only when its `X-Catalog-Signature` verifies against
 * one of these or one in `MODEL_CATALOG_PUBLIC_KEYS` (comma-separated, for
 * a self-hosted mirror or a development catalog).
 *
 * The catalog decides which providers the dashboard offers and where a
 * compatible provider's requests, and so its users' keys, are sent; an
 * unsigned or tampered snapshot is never trusted.
 */
export const PINNED_CATALOG_KEYS: readonly string[] = [
  'TAHB0RiAeXYnF0sIymn2YxHeIZibY8WMJC2yRBDef9E=',
];

/** SPKI DER prefix of an Ed25519 public key; the raw 32 bytes follow it. */
const ED25519_SPKI_PREFIX = Buffer.from('302a300506032b6570032100', 'hex');

interface TrustedKey {
  id: string;
  key: KeyObject;
}

export function trustedKeys(env: NodeJS.ProcessEnv = process.env): TrustedKey[] {
  const configured = (env.MODEL_CATALOG_PUBLIC_KEYS ?? '')
    .split(',')
    .map((k) => k.trim())
    .filter(Boolean);
  const out: TrustedKey[] = [];
  for (const base64 of [...PINNED_CATALOG_KEYS, ...configured]) {
    const raw = Buffer.from(base64, 'base64');
    if (raw.length !== 32) continue;
    const key = createPublicKey({
      key: Buffer.concat([ED25519_SPKI_PREFIX, raw]),
      format: 'der',
      type: 'spki',
    });
    out.push({ id: createHash('sha256').update(raw).digest('hex').slice(0, 16), key });
  }
  return out;
}

/**
 * Throws unless `header` (`ed25519:<key id>:<base64 signature>`) is a valid
 * signature of `body` by a trusted key.
 */
export function assertSignedBy(body: string, header: string | null, keys: TrustedKey[]): void {
  if (keys.length === 0) throw new Error('no catalog signing key is trusted');
  const [alg, keyId, signature] = (header ?? '').split(':');
  if (alg !== 'ed25519' || !keyId || !signature) throw new Error('the catalog is not signed');
  const trusted = keys.find((k) => k.id === keyId);
  if (!trusted) throw new Error(`the catalog is signed by an unknown key (${keyId})`);
  const ok = verify(null, Buffer.from(body, 'utf8'), trusted.key, Buffer.from(signature, 'base64'));
  if (!ok) throw new Error('the catalog signature does not match its content');
}
