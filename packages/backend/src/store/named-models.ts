import type { AuthType } from 'manifest-shared';
import type { Repository } from 'typeorm';
import { addTenantFilter } from '../analytics/services/query-helpers';
import type { AgentMessage } from '../entities/agent-message.entity';
import { STORE_USAGE_DAYS } from './store-usage.service';

/** A model the code of a key asked for by name. */
export interface NamedModel {
  agent_id: string;
  provider: string;
  auth_type: AuthType | null;
  model: string;
  requests: string;
  last_at: Date;
}

/**
 * The models that requests asked for by name: `direct` is the tier the proxy
 * records then. A request sent elsewhere by a redirect named another model.
 */
export function listNamedModels(
  attempts: Repository<AgentMessage>,
  tenantId: string,
): Promise<NamedModel[]> {
  const query = attempts
    .createQueryBuilder('at')
    .select('at.agent_id', 'agent_id')
    .addSelect('at.provider', 'provider')
    .addSelect('at.auth_type', 'auth_type')
    .addSelect('at.model', 'model')
    .addSelect('COUNT(DISTINCT COALESCE(at.request_id, at.id))', 'requests')
    .addSelect('MAX(at.timestamp)', 'last_at')
    .where(`at.timestamp >= NOW() - INTERVAL '${STORE_USAGE_DAYS} days'`)
    .andWhere("at.routing_tier = 'direct'")
    .andWhere("at.routing_reason IS DISTINCT FROM 'redirect'")
    .andWhere('at.provider IS NOT NULL AND at.model IS NOT NULL')
    .groupBy('at.agent_id')
    .addGroupBy('at.provider')
    .addGroupBy('at.auth_type')
    .addGroupBy('at.model')
    .orderBy('COUNT(DISTINCT COALESCE(at.request_id, at.id))', 'DESC');
  addTenantFilter(query, tenantId);
  return query.getRawMany<NamedModel>();
}
