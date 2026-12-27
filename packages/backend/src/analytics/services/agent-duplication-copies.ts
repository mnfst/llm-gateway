import type { EntityManager } from 'typeorm';
import { v4 as uuidv4 } from 'uuid';
import { AgentEnabledProvider } from '../../entities/agent-enabled-provider.entity';
import { TierAssignment } from '../../entities/tier-assignment.entity';
import { SpecificityAssignment } from '../../entities/specificity-assignment.entity';
import { AgentModelParams } from '../../entities/agent-model-params.entity';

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
): Promise<number> {
  const modelParams = await manager
    .getRepository(AgentModelParams)
    .find({ where: { agent_id: sourceAgentId } });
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
        p.scope_key,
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
