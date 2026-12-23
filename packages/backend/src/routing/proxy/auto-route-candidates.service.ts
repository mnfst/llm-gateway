import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { DEFAULT_TIER_SLOT, type ModelRoute } from 'manifest-shared';
import { Agent } from '../../entities/agent.entity';
import type { SpecificityAssignment } from '../../entities/specificity-assignment.entity';
import type { TierAssignment } from '../../entities/tier-assignment.entity';
import { TierService } from '../routing-core/tier.service';
import { SpecificityService } from '../routing-core/specificity.service';
import {
  effectiveRoute,
  readFallbackRoutes,
  readOverrideRoute,
} from '../routing-core/route-helpers';

/**
 * The routes `auto` can resolve to, with the liveness `ResolveService.resolveLazy`
 * applies (and the deprecation notes mirror): the `default` tier when
 * complexity routing is off; otherwise the scoring tiers plus the active
 * specificity categories that have a model picked. Header tiers are left
 * out: a header rule, not `auto`, selects them.
 */
export function autoRoutes(
  complexityRoutingEnabled: boolean,
  tiers: readonly TierAssignment[],
  specificity: readonly SpecificityAssignment[],
): ModelRoute[] {
  const routes: ModelRoute[] = [];
  for (const row of tiers) {
    if ((row.tier === DEFAULT_TIER_SLOT) === complexityRoutingEnabled) continue;
    const primary = effectiveRoute(row);
    if (primary) routes.push(primary);
    routes.push(...(readFallbackRoutes(row) ?? []));
  }
  if (!complexityRoutingEnabled) return routes;
  for (const row of specificity) {
    const primary = readOverrideRoute(row);
    if (!row.is_active || !primary) continue;
    routes.push(primary, ...(readFallbackRoutes(row) ?? []));
  }
  return routes;
}

@Injectable()
export class AutoRouteCandidatesService {
  constructor(
    @InjectRepository(Agent) private readonly agentRepo: Repository<Agent>,
    private readonly tierService: TierService,
    private readonly specificityService: SpecificityService,
  ) {}

  async liveRoutes(agentId: string): Promise<ModelRoute[]> {
    const agent = await this.agentRepo.findOne({
      where: { id: agentId },
      select: ['id', 'complexity_routing_enabled'],
    });
    if (!agent) return [];
    const complexityOn = agent.complexity_routing_enabled === true;
    const [tiers, specificity] = await Promise.all([
      this.tierService.getTiers(agentId),
      complexityOn ? this.specificityService.getAssignments(agentId) : Promise.resolve([]),
    ]);
    return autoRoutes(complexityOn, tiers, specificity);
  }
}
