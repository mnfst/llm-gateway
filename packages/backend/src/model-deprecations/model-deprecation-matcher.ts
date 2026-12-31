import { normalizeProviderName } from 'manifest-shared';
import { PROVIDER_BY_ID_OR_ALIAS, type ProviderRegistryEntry } from '../common/constants/providers';
import { SUBSCRIPTION_MODEL_SUFFIX } from '../routing/routing-core/public-model-id';
import type {
  CatalogModel,
  CatalogProvider,
  ModelDeprecationCatalog,
} from './model-deprecation.types';

/** The one provider whose model ids carry a routing variant after a colon. */
const OPENROUTER_PROVIDER_ID = 'openrouter';
/**
 * An OpenRouter routing variant (`:free`, `:nitro`, ...). It picks how a
 * request is routed, not which model answers. Elsewhere a colon belongs to the
 * model id itself (Ollama tags, Bedrock `-v1:0`), so it is never stripped there.
 */
const OPENROUTER_VARIANT_SUFFIX_RE = /:[a-z0-9-]+$/;

export interface CatalogMatch {
  provider: CatalogProvider;
  model: CatalogModel;
}

/**
 * Find the catalogue entry for a model the gateway routes to. The provider is
 * resolved through the gateway's own registry, then through the aliases the
 * catalogue declares, so a model is never matched across providers. Model ids
 * are compared whole and case-insensitively: no date or version is ever
 * stripped, because a wrong warning is worse than a missing one.
 */
export function matchCatalogModel(
  catalog: ModelDeprecationCatalog,
  providerId: string,
  modelName: string,
): CatalogMatch | null {
  const registryEntry = registryProvider(providerId) ?? { id: providerId.trim(), aliases: [] };
  const provider = catalogProviderFor(catalog, registryEntry);
  if (!provider) return null;
  const models = catalog.modelsByProvider.get(provider.slug);
  if (!models) return null;
  for (const candidate of modelIdCandidates(registryEntry.id, modelName)) {
    const model = models.get(candidate);
    if (model) return { provider, model };
  }
  return null;
}

/** Registry entry of a gateway provider id or alias, or null when the registry has none. */
function registryProvider(providerId: string): ProviderRegistryEntry | null {
  const lower = providerId.trim().toLowerCase();
  return (
    PROVIDER_BY_ID_OR_ALIAS.get(lower) ??
    PROVIDER_BY_ID_OR_ALIAS.get(normalizeProviderName(lower)) ??
    null
  );
}

/** The registry id is tried before its aliases, so the most specific name wins. */
function catalogProviderFor(
  catalog: ModelDeprecationCatalog,
  registryEntry: Pick<ProviderRegistryEntry, 'id' | 'aliases'>,
): CatalogProvider | null {
  for (const key of [registryEntry.id, ...registryEntry.aliases]) {
    const slug = catalog.providerSlugByAlias.get(key.toLowerCase());
    const provider = slug ? catalog.providers.get(slug) : undefined;
    if (provider) return provider;
  }
  return null;
}

/**
 * The ids to look up, most exact first: the id as routed, the id without the
 * gateway's own `-subscription` suffix, then (OpenRouter only) each of those
 * without its routing variant.
 */
export function modelIdCandidates(registryId: string, modelName: string): string[] {
  const exact = modelName.trim().toLowerCase();
  const candidates = [exact];
  if (exact.endsWith(SUBSCRIPTION_MODEL_SUFFIX)) {
    candidates.push(exact.slice(0, -SUBSCRIPTION_MODEL_SUFFIX.length));
  }
  if (registryId === OPENROUTER_PROVIDER_ID) {
    for (const candidate of [...candidates]) {
      const withoutVariant = candidate.replace(OPENROUTER_VARIANT_SUFFIX_RE, '');
      if (withoutVariant !== candidate) candidates.push(withoutVariant);
    }
  }
  return candidates.filter((candidate) => candidate.length > 0);
}
