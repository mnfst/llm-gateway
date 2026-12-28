import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import {
  modelItemId,
  resolveModelIdentity,
  type AuthType,
  type ModelConnectionUsage,
  type ModelUsage,
} from 'manifest-shared';
import { Repository } from 'typeorm';
import {
  addTenantFilter,
  sqlIsCompletedStatus,
  sqlIsSuccessStatus,
} from '../analytics/services/query-helpers';
import { AgentMessage } from '../entities/agent-message.entity';
import { StoreCatalogService } from './store-catalog.service';

export const STORE_USAGE_DAYS = 30;

interface UsageRow {
  provider: string;
  auth_type: AuthType | null;
  model: string;
  connection_id: string | null;
  attempts: string;
  succeeded: string;
  tokens: string;
  cost: string;
  last_used_at: Date;
}

@Injectable()
export class StoreUsageService {
  constructor(
    @InjectRepository(AgentMessage) private readonly attempts: Repository<AgentMessage>,
    private readonly catalog: StoreCatalogService,
  ) {}

  /** Usage of every model over the last 30 days, per connection. */
  async getUsage(tenantId: string | null): Promise<ModelUsage[]> {
    if (!tenantId) return [];
    const query = this.attempts
      .createQueryBuilder('at')
      .select('at.provider', 'provider')
      .addSelect('at.auth_type', 'auth_type')
      .addSelect('at.model', 'model')
      .addSelect('at.tenant_provider_id', 'connection_id')
      .addSelect('COUNT(*)', 'attempts')
      .addSelect(`COUNT(*) FILTER (WHERE ${sqlIsSuccessStatus('at.status')})`, 'succeeded')
      .addSelect('SUM(COALESCE(at.input_tokens, 0) + COALESCE(at.output_tokens, 0))', 'tokens')
      .addSelect('SUM(COALESCE(at.cost_usd, 0))', 'cost')
      .addSelect('MAX(at.timestamp)', 'last_used_at')
      .where(`at.timestamp >= NOW() - INTERVAL '${STORE_USAGE_DAYS} days'`)
      .andWhere(sqlIsCompletedStatus('at.status'))
      .andWhere('at.provider IS NOT NULL AND at.model IS NOT NULL')
      .groupBy('at.provider')
      .addGroupBy('at.auth_type')
      .addGroupBy('at.model')
      .addGroupBy('at.tenant_provider_id');
    addTenantFilter(query, tenantId);
    const [rows, models] = await Promise.all([
      query.getRawMany<UsageRow>(),
      this.catalog.listModels(tenantId),
    ]);
    const idByOffer = new Map(
      models.flatMap((model) =>
        model.offers.map((offer) => [`${offer.provider}::${offer.model}`, model.id] as const),
      ),
    );

    const byModel = new Map<string, ModelConnectionUsage[]>();
    for (const row of rows) {
      const id =
        idByOffer.get(`${row.provider}::${row.model}`) ??
        modelItemId(resolveModelIdentity(row.provider, row.model));
      const usage = byModel.get(id) ?? [];
      byModel.set(id, usage);
      // Attempts recorded before the type was stored all went through an API key.
      const authType = row.auth_type ?? 'api_key';
      usage.push({
        connection_id: row.connection_id,
        provider: row.provider,
        auth_type: authType,
        attempts: Number(row.attempts),
        succeeded: Number(row.succeeded),
        tokens: Number(row.tokens),
        cost_usd: authType === 'api_key' ? Number(row.cost) : null,
        last_used_at: row.last_used_at.toISOString(),
      });
    }
    return [...byModel].map(([id, usage]) => ({ id, usage }));
  }
}
