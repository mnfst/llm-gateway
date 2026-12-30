import { createHash, generateKeyPairSync, sign } from 'node:crypto';
import type { CatalogModelEntry, CatalogProviderEntry } from './model-catalog.types';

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

/** Test helper: a provider this gateway has no code for. */
export const ACME: CatalogProviderEntry = {
  id: 'acme',
  name: 'Acme AI',
  aliases: [],
  kind: 'inference',
  description: null,
  logo: null,
  color: null,
  sortOrder: 900,
  connections: [
    {
      authType: 'api_key',
      label: null,
      apiSurfaces: ['openai-chat'],
      baseUrl: 'https://api.acme.ai/v1',
      keyPrefix: null,
      keyUrl: null,
      builtin: false,
      closed: false,
      note: null,
    },
  ],
};

/** Test helper: one of its models. */
export function catalogModel(extra: Partial<CatalogModelEntry> = {}): CatalogModelEntry {
  return {
    provider: 'acme',
    authType: 'api_key',
    id: 'acme-1',
    name: 'Acme 1',
    wireId: null,
    status: 'active',
    contextWindow: 128000,
    maxOutputTokens: null,
    inputModalities: null,
    outputModalities: null,
    capabilities: [],
    inputPricePerToken: 0.000001,
    outputPricePerToken: 0.000004,
    firstSeenAt: null,
    params: null,
    ...extra,
  };
}
