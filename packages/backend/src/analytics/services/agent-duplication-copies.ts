import type { EntityManager } from 'typeorm';
import { v4 as uuidv4 } from 'uuid';
import { modelParamsScopeForHeaderTier, type WorkflowDefinition } from 'manifest-shared';
import { AgentEnabledProvider } from '../../entities/agent-enabled-provider.entity';
import { TierAssignment } from '../../entities/tier-assignment.entity';
import { SpecificityAssignment } from '../../entities/specificity-assignment.entity';
import { AgentModelParams } from '../../entities/agent-model-params.entity';
import { HeaderTier } from '../../entities/header-tier.entity';
import { AgentWorkflow } from '../../entities/agent-workflow.entity';
import { utcNow } from '../../common/utils/postgres-sql';

// The routing configuration a duplicated key copies from its source, one table
// per function. Each runs inside the duplication transaction and returns the
// number of rows it copied.

/**
 * Providers — regular AND custom — are tenant-global, shared across agents
 * via the agent_enabled_providers junction. Cloning the credential rows
 * under the new agent_id would duplicate a (tenant_id, provider, auth_type,
 * label) tuple and violate the tenant-scoped unique index. Instead, copy the
 * source agent's ENABLED-PROVIDER rows verbatim; every `custom:<id>` reference stays valid
 * because the underlying custom provider is shared, not re-created.
 */
export async function copyEnabledProviders(
  manager: EntityManager,
  sourceAgentId: string,
  newAgentId: string,
): Promise<number> {
  const sourceEnabledRows = await manager
    .getRepository(AgentEnabledProvider)
    .find({ where: { agent_id: sourceAgentId } });
  if (sourceEnabledRows.length > 0) {
    await manager.getRepository(AgentEnabledProvider).insert(
      sourceEnabledRows.map((g) => ({
        agent_id: newAgentId,
        tenant_provider_id: g.tenant_provider_id,
      })),
    );
  }
  return sourceEnabledRows.length;
}

export async function copyTierAssignments(
  manager: EntityManager,
  sourceAgentId: string,
  newAgentId: string,
  now: string,
): Promise<number> {
  const tiers = await manager
    .getRepository(TierAssignment)
    .find({ where: { agent_id: sourceAgentId } });
  if (tiers.length > 0) {
    await manager.getRepository(TierAssignment).insert(
      tiers.map((t) => ({
        id: uuidv4(),
        agent_id: newAgentId,
        tier: t.tier,
        override_route: t.override_route,
        auto_assigned_route: t.auto_assigned_route,
        fallback_routes: t.fallback_routes,
        output_modality: t.output_modality,
        response_mode: t.response_mode,
        updated_at: now,
      })),
    );
  }
  return tiers.length;
}

export async function copySpecificity(
  manager: EntityManager,
  sourceAgentId: string,
  newAgentId: string,
  now: string,
): Promise<number> {
  const specificity = await manager
    .getRepository(SpecificityAssignment)
    .find({ where: { agent_id: sourceAgentId } });
  if (specificity.length > 0) {
    await manager.getRepository(SpecificityAssignment).insert(
      specificity.map((s) => ({
        id: uuidv4(),
        agent_id: newAgentId,
        category: s.category,
        is_active: s.is_active,
        override_route: s.override_route,
        auto_assigned_route: s.auto_assigned_route,
        fallback_routes: s.fallback_routes,
        output_modality: s.output_modality,
        response_mode: s.response_mode,
        updated_at: now,
      })),
    );
  }
  return specificity.length;
}

/** Returns the id of each copied tier, keyed by the id of its source tier. */
export async function copyHeaderTiers(
  manager: EntityManager,
  sourceAgentId: string,
  newAgentId: string,
  now: string,
): Promise<Map<string, string>> {
  const headerTiers = await manager
    .getRepository(HeaderTier)
    .find({ where: { agent_id: sourceAgentId } });
  const newIds = new Map(headerTiers.map((t) => [t.id, uuidv4()]));
  if (headerTiers.length > 0) {
    await manager.getRepository(HeaderTier).insert(
      headerTiers.map((t) => ({
        id: newIds.get(t.id),
        tenant_id: t.tenant_id,
        agent_id: newAgentId,
        name: t.name,
        header_key: t.header_key,
        header_value: t.header_value,
        badge_color: t.badge_color,
        sort_order: t.sort_order,
        enabled: t.enabled,
        override_route: t.override_route,
        fallback_routes: t.fallback_routes,
        output_modality: t.output_modality,
        response_mode: t.response_mode,
        created_at: now,
        updated_at: now,
      })),
    );
  }
  return newIds;
}

/**
 * The model params a copy can use. A deleted custom tier leaves its params
 * behind, and no request can reach those.
 */
export async function findCopyableModelParams(
  db: Pick<EntityManager, 'getRepository'>,
  sourceAgentId: string,
  headerTierIds: string[],
): Promise<AgentModelParams[]> {
  const headerScope = modelParamsScopeForHeaderTier('');
  const liveScopes = new Set(headerTierIds.map(modelParamsScopeForHeaderTier));
  const rows = await db
    .getRepository(AgentModelParams)
    .find({ where: { agent_id: sourceAgentId } });
  return rows.filter((p) => !p.scope_key.startsWith(headerScope) || liveScopes.has(p.scope_key));
}

/**
 * Per-route model params travel with the agent — duplicating an agent
 * without copying these would silently reset the new agent's DeepSeek
 * thinking-mode (and any future per-model knob) back to the provider's
 * natural default, surprising the user.
 */
export async function copyModelParams(
  manager: EntityManager,
  sourceAgentId: string,
  newAgentId: string,
  now: string,
  headerTierIds: Map<string, string>,
): Promise<number> {
  // A custom tier's params are keyed by its id, and the copied tier has its own.
  const headerScopes = new Map(
    [...headerTierIds].map(([sourceId, newId]) => [
      modelParamsScopeForHeaderTier(sourceId),
      modelParamsScopeForHeaderTier(newId),
    ]),
  );
  const modelParams = await findCopyableModelParams(manager, sourceAgentId, [
    ...headerTierIds.keys(),
  ]);
  for (const p of modelParams) {
    await manager.query(
      `
        INSERT INTO "agent_model_params" (
          "id", "agent_id", "scope_key", "provider",
          "auth_type", "model_name", "params", "created_at", "updated_at"
        )
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
      `,
      [
        uuidv4(),
        newAgentId,
        headerScopes.get(p.scope_key) ?? p.scope_key,
        // Custom providers are tenant-global and shared by the duplicate, so
        // any `custom:<id>` provider reference is copied verbatim.
        p.provider,
        p.auth_type,
        p.model_name,
        p.params,
        now,
        now,
      ],
    );
  }
  return modelParams.length;
}

/**
 * The key's saved workflow: the copy runs it like the source does. Its steps
 * name guardrails and decision models by the id of their connection, which
 * belongs to the tenant, so those references stay valid. A custom tier is
 * copied under a new id: `headerTierIds` gives it, by the id of the source's.
 */
export async function copyWorkflow(
  manager: EntityManager,
  sourceAgentId: string,
  newAgentId: string,
  headerTierIds: ReadonlyMap<string, string>,
): Promise<number> {
  const [workflow] = await manager
    .getRepository(AgentWorkflow)
    .find({ where: { agent_id: sourceAgentId } });
  if (!workflow) return 0;
  // Dated like the rows WorkflowService writes: UTC wall-clock.
  await manager.getRepository(AgentWorkflow).insert({
    agent_id: newAgentId,
    tenant_id: workflow.tenant_id,
    definition: withCopiedTiers(workflow.definition, headerTierIds),
    created_at: utcNow,
    updated_at: utcNow,
  });
  return 1;
}

/**
 * The definition with each model step pointing at the copy of its custom tier.
 * A step whose tier was not copied (it was deleted from under the workflow)
 * keeps its id, and is served by the default route as on the source.
 */
function withCopiedTiers(
  definition: WorkflowDefinition,
  headerTierIds: ReadonlyMap<string, string>,
): WorkflowDefinition {
  // A stored definition that can no longer be read is copied as it is.
  if (!Array.isArray(definition?.nodes)) return definition;
  const nodes = definition.nodes.map((node) => {
    if (node?.type !== 'inference' || node.source !== 'tier' || !node.tier) return node;
    return { ...node, tier: headerTierIds.get(node.tier) ?? node.tier };
  });
  return { ...definition, nodes };
}
