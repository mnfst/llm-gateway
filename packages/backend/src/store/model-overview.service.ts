import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import type {
  AuthType,
  ModelOverview,
  ModelOverviewPoint,
  ModelOverviewRange,
  ModelOverviewTotals,
} from 'manifest-shared';
import { Repository } from 'typeorm';
import {
  addTenantFilter,
  sqlIsCompletedStatus,
  sqlIsSuccessStatus,
} from '../analytics/services/query-helpers';
import { sqlDateBucket, sqlHourBucket } from '../common/utils/postgres-sql';
import { isHourlyRange, rangeToInterval } from '../common/utils/range.util';
import { AgentMessage } from '../entities/agent-message.entity';
import { modelIdLookup } from './model-id-lookup';
import { StoreCatalogService } from './store-catalog.service';

interface OverviewRow {
  bucket: string;
  provider: string;
  auth_type: AuthType | null;
  model: string;
  connection_id: string | null;
  agent_name: string | null;
  attempts: string;
  succeeded: string;
  tokens: string;
  cost: string | null;
  last_used_at: Date;
}

export interface ModelOverviewFilter {
  range?: ModelOverviewRange;
  /** Only what this provider served. */
  provider?: string;
  /** Only what was paid this way. An attempt without the type counts as an API key. */
  auth_type?: AuthType;
  /** Only what this connection served. */
  connection?: string;
  /** Only what this key sent. */
  agent?: string;
}

/** A key whose requests carry no name: the row is still counted. */
const NO_KEY = 'Unknown key';

const emptyTotals = (): ModelOverviewTotals => ({
  attempts: 0,
  succeeded: 0,
  tokens: 0,
  cost_usd: null,
});

function add(total: ModelOverviewTotals, row: OverviewRow): void {
  total.attempts += Number(row.attempts);
  total.succeeded += Number(row.succeeded);
  total.tokens += Number(row.tokens);
  if (row.cost !== null) total.cost_usd = (total.cost_usd ?? 0) + Number(row.cost);
}

/** What the account did with one model over a window, for its Usage tab. */
@Injectable()
export class ModelOverviewService {
  constructor(
    @InjectRepository(AgentMessage) private readonly attempts: Repository<AgentMessage>,
    private readonly catalog: StoreCatalogService,
  ) {}

  /** The usage of a model, or null when the store has no such model. */
  async getOverview(
    tenantId: string | null,
    modelId: string,
    filter: ModelOverviewFilter = {},
  ): Promise<ModelOverview | null> {
    const models = await this.catalog.listModels(tenantId);
    if (!models.some((model) => model.id === modelId)) return null;
    const range = filter.range ?? '30d';
    const hourly = isHourlyRange(range);
    const bucketName = hourly ? 'hour' : 'date';
    const bucket = hourly ? sqlHourBucket('at.timestamp') : sqlDateBucket('at.timestamp');

    const query = this.attempts
      .createQueryBuilder('at')
      .select(bucket, 'bucket')
      .addSelect('at.provider', 'provider')
      .addSelect('at.auth_type', 'auth_type')
      .addSelect('at.model', 'model')
      .addSelect('at.tenant_provider_id', 'connection_id')
      .addSelect('at.agent_name', 'agent_name')
      .addSelect('COUNT(*)', 'attempts')
      .addSelect(`COUNT(*) FILTER (WHERE ${sqlIsSuccessStatus('at.status')})`, 'succeeded')
      .addSelect('SUM(COALESCE(at.input_tokens, 0) + COALESCE(at.output_tokens, 0))', 'tokens')
      // Dollars are what an API key spends, as in the 30 days usage of the store.
      .addSelect(
        "SUM(CASE WHEN at.cost_usd >= 0 AND COALESCE(at.auth_type, 'api_key') NOT IN ('subscription', 'local') THEN at.cost_usd END)",
        'cost',
      )
      .addSelect('MAX(at.timestamp)', 'last_used_at')
      .where('at.timestamp >= NOW() - CAST(:interval AS interval)', {
        interval: rangeToInterval(range),
      })
      .andWhere(sqlIsCompletedStatus('at.status'))
      .andWhere('at.provider IS NOT NULL')
      .andWhere('at.model IS NOT NULL')
      .groupBy('bucket')
      .addGroupBy('at.provider')
      .addGroupBy('at.auth_type')
      .addGroupBy('at.model')
      .addGroupBy('at.tenant_provider_id')
      .addGroupBy('at.agent_name')
      .orderBy('bucket', 'ASC');
    if (filter.provider) query.andWhere('at.provider = :provider', { provider: filter.provider });
    if (filter.auth_type) {
      query.andWhere("COALESCE(at.auth_type, 'api_key') = :authType", {
        authType: filter.auth_type,
      });
    }
    if (filter.connection) {
      query.andWhere('at.tenant_provider_id = :connection', { connection: filter.connection });
    }
    if (filter.agent) query.andWhere('at.agent_name = :agent', { agent: filter.agent });
    addTenantFilter(query, tenantId);

    const idOf = modelIdLookup(models);
    const rows = (await query.getRawMany<OverviewRow>()).filter(
      (row) => idOf(row.provider, row.model) === modelId,
    );

    const totals = emptyTotals();
    const keys = new Map<string, ModelOverviewTotals & { last_used_at: string }>();
    const connections = new Map<
      string,
      ModelOverviewTotals & { connection_id: string | null; provider: string; auth_type: AuthType }
    >();
    const points = {
      attempts: new Map<string, ModelOverviewPoint>(),
      tokens: new Map<string, ModelOverviewPoint>(),
      cost: new Map<string, ModelOverviewPoint>(),
    };
    const plot = (chart: Map<string, ModelOverviewPoint>, at: string, key: string, n: number) => {
      const point = chart.get(at) ?? { [bucketName]: at };
      chart.set(at, point);
      point[key] = Number(point[key] ?? 0) + n;
    };

    for (const row of rows) {
      add(totals, row);
      const name = row.agent_name ?? NO_KEY;
      const used = row.last_used_at.toISOString();
      const key = keys.get(name) ?? { ...emptyTotals(), last_used_at: used };
      keys.set(name, key);
      add(key, row);
      if (used > key.last_used_at) key.last_used_at = used;

      // Attempts recorded before the type was stored all went through an API key.
      const authType = row.auth_type ?? 'api_key';
      const id = `${row.connection_id ?? ''}::${row.provider}::${authType}`;
      const connection = connections.get(id) ?? {
        ...emptyTotals(),
        connection_id: row.connection_id,
        provider: row.provider,
        auth_type: authType,
      };
      connections.set(id, connection);
      add(connection, row);

      plot(points.attempts, row.bucket, name, Number(row.attempts));
      plot(points.tokens, row.bucket, name, Number(row.tokens));
      plot(points.cost, row.bucket, name, Number(row.cost ?? 0));
    }

    const byAttempts = <T extends ModelOverviewTotals>(a: T, b: T) => b.attempts - a.attempts;
    const keyRows = [...keys].map(([name, usage]) => ({ name, ...usage })).sort(byAttempts);
    return {
      range,
      totals,
      keys: keyRows,
      connections: [...connections.values()].sort(byAttempts),
      series: {
        keys: keyRows.map(({ name }) => name),
        attempts: [...points.attempts.values()],
        tokens: [...points.tokens.values()],
        cost: [...points.cost.values()],
      },
    };
  }
}
