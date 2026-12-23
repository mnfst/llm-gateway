import type {
  OfferedConnection,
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
    connect: 'builtin' as const,
    apiSurface: null,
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
