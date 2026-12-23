import { In, Repository } from 'typeorm';
import type { ModelRoute } from 'manifest-shared';
import { AgentEnabledProvider } from '../../entities/agent-enabled-provider.entity';
import { TenantProvider } from '../../entities/tenant-provider.entity';
import { expandProviderNames } from '../../common/constants/providers';
import { isManifestUsableProvider } from '../../common/utils/subscription-support';

/** A route slot that would stop resolving if the connection were disabled. */
export interface AffectedRoute {
  tier: string;
  model: string;
  position: string;
}

interface RouteRow {
  override_route: ModelRoute | null;
  fallback_routes: ModelRoute[] | null;
}

/** The user-authored routes of one agent, as stored on its routing rows. */
export interface AgentRoutingRows {
  tiers: Array<RouteRow & { tier: string }>;
  specificity: Array<RouteRow & { category: string }>;
  headerTiers: Array<RouteRow & { name: string }>;
}

/**
 * The connections an agent can route through: active and enabled on it. This
 * is the pool ProviderKeyService.resolveProviderKeys draws from at request time.
 */
export async function loadAgentConnections(
  tenantProviderRepo: Repository<TenantProvider>,
  enabledProviderRepo: Repository<AgentEnabledProvider>,
  agentId: string,
  tenantId: string,
): Promise<TenantProvider[]> {
  const rows = await enabledProviderRepo.find({ where: { agent_id: agentId } });
  if (rows.length === 0) return [];
  return tenantProviderRepo.find({
    where: { tenant_id: tenantId, is_active: true, id: In(rows.map((r) => r.tenant_provider_id)) },
  });
}

/**
 * Whether runtime key selection could pick this connection for an unlabeled
 * route: same provider (aliases included), same auth type when the route pins
 * one, and a credential the proxy can forward. Mirrors resolveProviderKeys and
 * decryptOne in ProviderKeyService.
 */
function canServeUnlabeledRoute(connection: TenantProvider, route: ModelRoute): boolean {
  if (!isManifestUsableProvider(connection)) return false;
  if (!expandProviderNames([route.provider]).has(connection.provider.toLowerCase())) return false;
  if (route.authType && connection.auth_type !== route.authType) return false;
  return (
    !!connection.api_key_encrypted ||
    connection.auth_type === 'local' ||
    connection.provider.startsWith('custom:')
  );
}

function labeledRouteMatches(route: ModelRoute, target: TenantProvider): boolean {
  if (route.provider.toLowerCase() !== target.provider.toLowerCase()) return false;
  if (route.authType && route.authType !== target.auth_type) return false;
  const label = target.label?.toLowerCase();
  return !label || route.keyLabel!.toLowerCase() === label;
}

/**
 * Whether disabling `target` on the agent leaves `route` with no key.
 *
 * An unlabeled route runs on the first key the agent has enabled for its
 * provider (and auth type), by priority. Disabling that key moves the route to
 * the next one, so the route only breaks when `target` is the only connection
 * the agent has left that can serve it. Labeled and provider-less routes keep
 * their previous matching rules.
 */
function routeDependsOn(
  route: ModelRoute | null,
  target: TenantProvider,
  agentConnections: TenantProvider[],
  targetModels: Set<string>,
): boolean {
  if (!route) return false;
  if (!route.provider) return targetModels.has(route.model);
  if (route.keyLabel) return labeledRouteMatches(route, target);
  const candidates = agentConnections.filter((c) => canServeUnlabeledRoute(c, route));
  return candidates.length === 1 && candidates[0].id === target.id;
}

/**
 * Routes of one agent that would break if `target` were disabled on it. Shared
 * by the REST disable/impact endpoints and the MCP disable tool so the three
 * management surfaces refuse the same requests.
 */
export function findRoutesBrokenByDisabling(
  target: TenantProvider,
  agentConnections: TenantProvider[],
  rows: AgentRoutingRows,
): AffectedRoute[] {
  const targetModels = new Set(
    (Array.isArray(target.cached_models) ? target.cached_models : []).map((m) => m.id),
  );
  const affected: AffectedRoute[] = [];
  const scan = (name: string, row: RouteRow) => {
    if (routeDependsOn(row.override_route, target, agentConnections, targetModels)) {
      affected.push({ tier: name, model: row.override_route!.model, position: 'primary' });
    }
    for (const [i, fb] of (row.fallback_routes ?? []).entries()) {
      if (routeDependsOn(fb, target, agentConnections, targetModels)) {
        affected.push({ tier: name, model: fb.model, position: `fallback ${i + 1}` });
      }
    }
  };
  for (const tier of rows.tiers) scan(tier.tier, tier);
  for (const assignment of rows.specificity) scan(assignment.category, assignment);
  for (const tier of rows.headerTiers) scan(tier.name, tier);
  return affected;
}
