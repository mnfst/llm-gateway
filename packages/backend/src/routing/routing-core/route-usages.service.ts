import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, IsNull, Repository } from 'typeorm';
import { Agent } from '../../entities/agent.entity';
import { HeaderTier } from '../../entities/header-tier.entity';
import { SpecificityAssignment } from '../../entities/specificity-assignment.entity';
import { TierAssignment } from '../../entities/tier-assignment.entity';
import {
  headerTierUsages,
  specificityUsages,
  tierUsages,
  type RoutedAgent,
  type RouteUsage,
} from './route-usages';

export interface TenantRouting {
  /** The live keys of the tenant by id, in the order of their names. */
  agents: Map<string, RoutedAgent>;
  usages: RouteUsage[];
}

/** Every model the routing rules of a tenant's keys hold. */
@Injectable()
export class RouteUsagesService {
  constructor(
    @InjectRepository(Agent) private readonly agentRepo: Repository<Agent>,
    @InjectRepository(TierAssignment) private readonly tierRepo: Repository<TierAssignment>,
    @InjectRepository(SpecificityAssignment)
    private readonly specificityRepo: Repository<SpecificityAssignment>,
    @InjectRepository(HeaderTier) private readonly headerTierRepo: Repository<HeaderTier>,
  ) {}

  /**
   * The agent query is the tenant boundary: the three rule queries only ever
   * see ids it returned.
   */
  async load(tenantId: string): Promise<TenantRouting> {
    const rows = await this.agentRepo.find({
      where: { tenant_id: tenantId, deleted_at: IsNull(), is_playground: false },
      select: [
        'id',
        'name',
        'display_name',
        'agent_platform',
        'complexity_routing_enabled',
        'allowed_models',
      ],
      order: { name: 'ASC' },
    });
    if (rows.length === 0) return { agents: new Map(), usages: [] };

    const agents = new Map<string, RoutedAgent>(rows.map((row) => [row.id, row]));
    const agentIds = [...agents.keys()];
    const [tiers, specificity, headerTiers] = await Promise.all([
      this.tierRepo.find({ where: { agent_id: In(agentIds) } }),
      this.specificityRepo.find({ where: { agent_id: In(agentIds) } }),
      this.headerTierRepo.find({
        where: { tenant_id: tenantId, agent_id: In(agentIds) },
        order: { sort_order: 'ASC' },
      }),
    ]);
    const usages = [
      ...tierUsages(tiers, agents),
      ...specificityUsages(specificity, agents),
      ...headerTierUsages(headerTiers),
    ];
    const agentRank = new Map(agentIds.map((id, index) => [id, index]));
    const rank = (usage: RouteUsage) => agentRank.get(usage.agentId) ?? agentIds.length;
    usages.sort((a, b) => rank(a) - rank(b));
    return { agents, usages };
  }
}
