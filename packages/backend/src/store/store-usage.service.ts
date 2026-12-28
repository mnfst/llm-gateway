import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import {
  modelItemId,
  resolveModelIdentity,
  type AuthType,
  type ConnectionUsage,
  type ModelConnectionUsage,
  type StoreUsage,
} from 'manifest-shared';
import { Repository } from 'typeorm';
import {
  addTenantFilter,
  sqlIsCompletedStatus,
  sqlIsSuccessStatus,
} from '../analytics/services/query-helpers';
import { sqlSpend } from '../common/utils/postgres-sql';
import { AgentMessage } from '../entities/agent-message.entity';
import { StoreCatalogService } from './store-catalog.service';

export const STORE_USAGE_DAYS = 30;

interface UsageRow {
  provider: string;
  auth_type: AuthType | null;
  model: string | null;
  connection_id: string | null;
  attempts: string;
  succeeded: string;
  tokens: string;
  cost: string;
  last_used_at: Date;
  last_success_at: Date | null;
  last_refused_at: Date | null;
}

const latest = (a: string | null, b: Date | null): string | null => {
  const next = b?.toISOString() ?? null;
  return a && (!next || a > next) ? a : next;
};

@Injectable()
export class StoreUsageService {
  constructor(
    @InjectRepository(AgentMessage) private readonly attempts: Repository<AgentMessage>,
    private readonly catalog: StoreCatalogService,
  ) {}

  /** Usage over the last 30 days, of every model per connection and of every connection. */
  async getUsage(tenantId: string | null): Promise<StoreUsage> {
    if (!tenantId) return { models: [], connections: [] };
    const query = this.attempts
      .createQueryBuilder('at')
      .select('at.provider', 'provider')
      .addSelect('at.auth_type', 'auth_type')
      .addSelect('at.model', 'model')
      .addSelect('at.tenant_provider_id', 'connection_id')
      .addSelect('COUNT(*)', 'attempts')
      .addSelect(`COUNT(*) FILTER (WHERE ${sqlIsSuccessStatus('at.status')})`, 'succeeded')
      .addSelect('SUM(COALESCE(at.input_tokens, 0) + COALESCE(at.output_tokens, 0))', 'tokens')
      .addSelect(`COALESCE(SUM(${sqlSpend()}), 0)`, 'cost')
      .addSelect('MAX(at.timestamp)', 'last_used_at')
      .addSelect(
        `MAX(at.timestamp) FILTER (WHERE ${sqlIsSuccessStatus('at.status')})`,
        'last_success_at',
      )
      .addSelect(
        'MAX(at.timestamp) FILTER (WHERE at.error_http_status IN (401, 403))',
        'last_refused_at',
      )
      .where(`at.timestamp >= NOW() - INTERVAL '${STORE_USAGE_DAYS} days'`)
      .andWhere(sqlIsCompletedStatus('at.status'))
      .andWhere('at.provider IS NOT NULL')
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
      if (row.model === null) continue;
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
    return {
      models: [...byModel].map(([id, usage]) => ({ id, usage })),
      connections: this.byConnection(rows),
    };
  }

  private byConnection(rows: readonly UsageRow[]): ConnectionUsage[] {
    const byId = new Map<string, ConnectionUsage>();
    for (const row of rows) {
      if (!row.connection_id) continue;
      const paid = (row.auth_type ?? 'api_key') === 'api_key';
      const total = byId.get(row.connection_id) ?? {
        connection_id: row.connection_id,
        attempts: 0,
        succeeded: 0,
        tokens: 0,
        cost_usd: null,
        last_used_at: row.last_used_at.toISOString(),
        last_success_at: null,
        last_refused_at: null,
      };
      byId.set(row.connection_id, total);
      total.attempts += Number(row.attempts);
      total.succeeded += Number(row.succeeded);
      total.tokens += Number(row.tokens);
      if (paid) total.cost_usd = (total.cost_usd ?? 0) + Number(row.cost);
      total.last_used_at = latest(total.last_used_at, row.last_used_at)!;
      total.last_success_at = latest(total.last_success_at, row.last_success_at);
      total.last_refused_at = latest(total.last_refused_at, row.last_refused_at);
    }
    return [...byId.values()];
  }
}
