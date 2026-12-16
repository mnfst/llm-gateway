import { createHash, generateKeyPairSync, sign } from 'node:crypto';

/**
 * Test helper: an Ed25519 key that signs catalog bodies the way the published catalog is signed,
 * and the `MODEL_CATALOG_PUBLIC_KEYS` value that makes the gateway trust it.
 */
export function catalogTestSigner() {
  const { privateKey, publicKey } = generateKeyPairSync('ed25519');
  const raw = publicKey.export({ format: 'der', type: 'spki' }).subarray(12);
  const keyId = createHash('sha256').update(raw).digest('hex').slice(0, 16);
  return {
    publicKeys: raw.toString('base64'),
    keyId,
    sign: (body: string) =>
      `ed25519:${keyId}:${sign(null, Buffer.from(body, 'utf8'), privateKey).toString('base64')}`,
    /** A signed catalog response, as `fetch` would return it. */
    response: (doc: unknown, init: { status?: number; etag?: string } = {}) => {
      const body = JSON.stringify(doc);
      const headers: Record<string, string> = {
        'x-catalog-signature': `ed25519:${keyId}:${sign(null, Buffer.from(body), privateKey).toString('base64')}`,
      };
      if (init.etag) headers.etag = init.etag;
      return new Response(body, { status: init.status ?? 200, headers });
    },
  };
}
