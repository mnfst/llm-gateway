import type {
  OfferedConnection,
  OfferedProvider,
  ProviderCatalogResponse,
} from '../../src/services/api/provider-catalog';
import { PROVIDERS } from '../../src/services/providers';

function builtin(authType: OfferedConnection['authType'], extra: Partial<OfferedConnection> = {}) {
  return {
    authType,
    label: null,
    note: null,
    closed: false,
    keyPrefix: null,
    keyUrl: null,
    connect: 'builtin' as OfferedConnection['connect'],
    apiSurface: null as OfferedConnection['apiSurface'],
    modelsFromCatalog: false,
    ...extra,
  };
}

/**
 * A catalog that offers exactly the providers the dashboard has setup code
 * for, the way the bundled catalog does. Tests that render provider pages get
 * it by default (tests/setup.ts); a test can return another one.
 */
export function defaultProviderCatalog(): ProviderCatalogResponse {
  return {
    source: 'bundled',
    version: 1,
    providers: PROVIDERS.map((p, index) => ({
      id: p.id,
      name: p.name,
      description: null,
      logo: null,
      color: p.color,
      sortOrder: index,
      connections: [
        ...(!p.subscriptionOnly && !p.localOnly ? [builtin('api_key')] : []),
        ...(p.localOnly ? [builtin('local')] : []),
        ...(p.supportsSubscription
          ? [
              builtin('subscription', {
                closed: !!p.subscriptionClosedNote,
                note: p.subscriptionClosedNote ?? null,
              }),
            ]
          : []),
      ],
    })),
  };
}

/** A catalog with one provider the dashboard has no code for: `acme`, connected with a key. */
export function compatibleCatalog(extra: Partial<OfferedProvider> = {}): ProviderCatalogResponse {
  return {
    source: 'catalog',
    version: 3,
    providers: [
      {
        id: 'acme',
        name: 'Acme AI',
        description: null,
        logo: null,
        color: null,
        sortOrder: 1,
        connections: [
          builtin('api_key', {
            connect: 'compatible',
            apiSurface: 'openai-chat',
            modelsFromCatalog: true,
            keyPrefix: 'ak-',
            keyUrl: 'https://acme.example/keys',
          }),
        ],
        ...extra,
      },
    ],
  };
}
