import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { AgentMessage } from '../../entities/agent-message.entity';
import { sqlSpend } from '../../common/utils/postgres-sql';
import { Agent } from '../../entities/agent.entity';

function sumExpression(metric: 'tokens' | 'cost'): string {
  return metric === 'tokens'
    ? 'COALESCE(SUM(at.input_tokens + at.output_tokens), 0)'
    : `COALESCE(SUM(${sqlSpend()}), 0)`;
}

/**
 * The spend a limit counts over one period, read from the Provider Attempts
 * (agent_messages). A block limit runs these on every proxied request of its
 * target, so each one must reach an index on (tenant_id, ..., timestamp).
 */
@Injectable()
export class LimitConsumptionQueries {
  constructor(
    @InjectRepository(AgentMessage)
    private readonly messageRepo: Repository<AgentMessage>,
    @InjectRepository(Agent)
    private readonly agentRepo: Repository<Agent>,
  ) {}

  /** The id of the live key of that name in the tenant, or null (unique index). */
  async resolveKeyId(tenantId: string, agentName: string): Promise<string | null> {
    const agent = await this.agentRepo
      .createQueryBuilder('a')
      .select(['a.id'])
      .where('a.tenant_id = :tenantId', { tenantId })
      .andWhere('a.name = :agentName', { agentName })
      .andWhere('a.deleted_at IS NULL')
      .getOne();
    return agent?.id ?? null;
  }

  /**
   * The spend of one key, by name: the attempts of the live key of that name,
   * plus the attempts recorded with no key id under that name. The key id is
   * read first (unique index): a correlated subquery in the WHERE ran once per
   * attempt of the tenant's period, seconds on a large tenant.
   */
  async getConsumption(
    tenantId: string,
    agentName: string,
    metric: 'tokens' | 'cost',
    periodStart: string,
    periodEnd: string,
  ): Promise<number> {
    const agentId = await this.resolveKeyId(tenantId, agentName);
    return this.getKeyConsumption(tenantId, agentName, agentId, metric, periodStart, periodEnd);
  }

  /**
   * getConsumption with the key id already resolved (null when no live key has
   * the name): a caller that sums one key twice reads the same key both times.
   */
  async getKeyConsumption(
    tenantId: string,
    agentName: string,
    agentId: string | null,
    metric: 'tokens' | 'cost',
    periodStart: string,
    periodEnd: string,
  ): Promise<number> {
    // A deleted key (no live row) still counts its unattributed attempts.
    const unattributed = '(at.agent_id IS NULL AND at.agent_name = :agentName)';
    const keyFilter = agentId
      ? { sql: `(at.agent_id = :agentId OR ${unattributed})`, params: { agentId, agentName } }
      : { sql: unattributed, params: { agentName } };
    const row = await this.messageRepo
      .createQueryBuilder('at')
      .select(sumExpression(metric), 'total')
      .where('at.tenant_id = :tenantId', { tenantId })
      .andWhere(keyFilter.sql, keyFilter.params)
      .andWhere('at.timestamp >= :periodStart', { periodStart })
      .andWhere('at.timestamp < :periodEnd', { periodEnd })
      .getRawOne<{ total: string | number | null }>();

    return Number(row?.total ?? 0);
  }

  /**
   * The spend of one tag pair (C7): the same SUM as getConsumption over every
   * Provider Attempt that carried the pair, from any key. `tags <> '{}'`
   * matches the partial GIN index IDX_agent_messages_tags.
   */
  async getTagConsumption(
    tenantId: string,
    tagName: string,
    tagValue: string,
    metric: 'tokens' | 'cost',
    periodStart: string,
    periodEnd: string,
  ): Promise<number> {
    const row = await this.messageRepo
      .createQueryBuilder('at')
      .select(sumExpression(metric), 'total')
      .where('at.tenant_id = :tenantId', { tenantId })
      .andWhere('at.tags @> CAST(:tagPair AS jsonb)', {
        tagPair: JSON.stringify({ [tagName]: tagValue }),
      })
      .andWhere(`at.tags <> '{}'::jsonb`)
      .andWhere('at.timestamp >= :periodStart', { periodStart })
      .andWhere('at.timestamp < :periodEnd', { periodEnd })
      .getRawOne<{ total: string | number | null }>();

    return Number(row?.total ?? 0);
  }
}
