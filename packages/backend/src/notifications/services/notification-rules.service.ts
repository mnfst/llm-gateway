import { Injectable, NotFoundException, BadRequestException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { FindOptionsWhere, In, Repository } from 'typeorm';
import { normalizeTagValue, validateTagFilters, validateTagName, type Tags } from 'manifest-shared';
import { v4 as uuid } from 'uuid';
import { NotificationRule } from '../../entities/notification-rule.entity';
import { NotificationLog } from '../../entities/notification-log.entity';
import { AgentMessage } from '../../entities/agent-message.entity';
import { Agent } from '../../entities/agent.entity';
import { CreateNotificationRuleDto, UpdateNotificationRuleDto } from '../dto/notification-rule.dto';
import { toSqlTimestamp } from '../../common/utils/postgres-sql';
import { TenantTagsService } from '../../tags/tenant-tags.service';
import { limitTagPairs } from '../limit-target';

export interface NotificationRuleWithTriggerCount extends NotificationRule {
  trigger_count: number;
}

const NOTIFY_ACTIONS = ['notify', 'both'] as const;
const BLOCK_ACTIONS = ['block', 'both'] as const;

/** Which rules a list or log query reads: one key's, one tag pair's, or (neither) all. */
export interface RuleTargetFilter {
  agentName?: string;
  tagName?: string;
  tagValue?: string;
}

/** The one target of a new rule (C6), from the create body. */
export type RuleTarget =
  { type: 'agent'; agentName: string } | { type: 'tag'; tagName: string; tagValue: string };

/**
 * Reads the target of a create body: agent_name, or tag_name with
 * tag_value. Both or neither is a 400, and the pair follows the tag rules
 * of a key (a value holds no comma). A target field sent as null or as a
 * non-string is a 400 too, never a TypeError.
 */
export function resolveRuleTarget(dto: {
  agent_name?: string | null;
  tag_name?: string | null;
  tag_value?: string | null;
}): RuleTarget {
  const hasAgent = dto.agent_name !== undefined;
  const hasTag = dto.tag_name !== undefined || dto.tag_value !== undefined;
  if (hasAgent === hasTag) {
    throw new BadRequestException(
      'A limit targets one key (agent_name) or one tag (tag_name and tag_value), not both and not neither.',
    );
  }
  if (hasAgent) {
    if (typeof dto.agent_name !== 'string') {
      throw new BadRequestException('agent_name must be a string.');
    }
    return { type: 'agent', agentName: dto.agent_name };
  }
  if (typeof dto.tag_name !== 'string' || typeof dto.tag_value !== 'string') {
    throw new BadRequestException('A tag limit needs both tag_name and tag_value.');
  }
  // The name check comes first: the platform filter key passes a tag filter
  // but is no tag name, so it can carry no limit. The value is checked as sent,
  // so an edge newline or BOM is refused rather than trimmed away, then stored normalized.
  const problem =
    validateTagName(dto.tag_name) ?? validateTagFilters({ [dto.tag_name]: dto.tag_value }, 1);
  if (problem) throw new BadRequestException(problem);
  return { type: 'tag', tagName: dto.tag_name, tagValue: normalizeTagValue(dto.tag_value) };
}

/** A token limit counts whole tokens; a cost limit may be as low as $0.01. */
function assertThresholdFitsMetric(metric: 'tokens' | 'cost', threshold: number): void {
  if (metric === 'tokens' && threshold < 1) {
    throw new BadRequestException('A token limit is at least 1 token.');
  }
}

@Injectable()
export class NotificationRulesService {
  constructor(
    @InjectRepository(NotificationRule)
    private readonly ruleRepo: Repository<NotificationRule>,
    @InjectRepository(NotificationLog)
    private readonly logRepo: Repository<NotificationLog>,
    @InjectRepository(AgentMessage)
    private readonly messageRepo: Repository<AgentMessage>,
    @InjectRepository(Agent)
    private readonly agentRepo: Repository<Agent>,
    private readonly tenantTags: TenantTagsService,
  ) {}

  async listRules(
    tenantId: string | null,
    filter: RuleTargetFilter | string = {},
  ): Promise<NotificationRuleWithTriggerCount[]> {
    if (!tenantId) return [];
    const target = typeof filter === 'string' ? { agentName: filter } : filter;
    const rules = await this.ruleRepo.find({
      where: { tenant_id: tenantId, ...this.targetWhere(target) },
      order: { created_at: 'DESC' },
    });
    return this.withTriggerCounts(rules);
  }

  private async withTriggerCounts(
    rules: NotificationRule[],
  ): Promise<NotificationRuleWithTriggerCount[]> {
    if (rules.length === 0) return [];

    const ruleIds = rules.map((r) => r.id);
    const counts = await this.logRepo
      .createQueryBuilder('nl')
      .select('nl.rule_id', 'rule_id')
      .addSelect('COUNT(*)', 'trigger_count')
      .where('nl.rule_id IN (:...ids)', { ids: ruleIds })
      .groupBy('nl.rule_id')
      .getRawMany<{ rule_id: string; trigger_count: string | number }>();

    const countMap = new Map<string, number>();
    for (const row of counts) countMap.set(row.rule_id, Number(row.trigger_count));

    return rules.map((rule) => ({ ...rule, trigger_count: countMap.get(rule.id) ?? 0 }));
  }

  /** The WHERE of a list: one key's rules, one tag pair's rules, or every rule. */
  private targetWhere(target: RuleTargetFilter): FindOptionsWhere<NotificationRule> {
    if (target.agentName !== undefined) {
      return { target_type: 'agent', agent_name: target.agentName };
    }
    if (target.tagName !== undefined && target.tagValue !== undefined) {
      return { target_type: 'tag', tag_name: target.tagName, tag_value: target.tagValue };
    }
    return {};
  }

  async createRule(
    tenantId: string | null,
    dto: CreateNotificationRuleDto,
  ): Promise<NotificationRule> {
    const target = resolveRuleTarget(dto);
    assertThresholdFitsMetric(dto.metric_type, dto.threshold);
    if (!tenantId) throw new NotFoundException('Tenant not found');
    const id = uuid();
    const now = toSqlTimestamp();

    const rule: Partial<NotificationRule> = {
      id,
      tenant_id: tenantId,
      metric_type: dto.metric_type,
      threshold: dto.threshold,
      period: dto.period,
      action: dto.action ?? 'notify',
      is_active: true,
      created_at: now,
      updated_at: now,
    };
    if (target.type === 'agent') {
      // Only a key rule resolves an agent; a tag rule exists on its own.
      const agent = await this.resolveAgent(tenantId, target.agentName);
      Object.assign(rule, {
        target_type: 'agent',
        agent_id: agent.id,
        agent_name: target.agentName,
        tag_name: null,
        tag_value: null,
      });
    } else {
      Object.assign(rule, {
        target_type: 'tag',
        agent_id: null,
        agent_name: null,
        tag_name: target.tagName,
        tag_value: target.tagValue,
      });
    }

    // One transaction: the pair stays listed (its tag page, where the limit is
    // edited, answers) exactly when the tag rule exists.
    await this.ruleRepo.manager.transaction(async (manager) => {
      await manager.getRepository(NotificationRule).insert(rule);
      if (target.type !== 'tag') return;
      await this.tenantTags.upsert(tenantId, { [target.tagName]: target.tagValue }, manager);
    });
    return (await this.ruleRepo.findOneBy({ id }))!;
  }

  async updateRule(
    tenantId: string | null,
    ruleId: string,
    dto: UpdateNotificationRuleDto,
  ): Promise<NotificationRule | undefined> {
    await this.verifyOwnership(tenantId, ruleId);
    await this.assertUpdateFitsMetric(ruleId, dto);

    const patch: Partial<NotificationRule> = {};
    if (dto.metric_type !== undefined) patch.metric_type = dto.metric_type;
    if (dto.threshold !== undefined) patch.threshold = dto.threshold;
    if (dto.period !== undefined) patch.period = dto.period;
    if (dto.action !== undefined) patch.action = dto.action;
    if (dto.is_active !== undefined) patch.is_active = dto.is_active;

    if (Object.keys(patch).length === 0) {
      return this.getRule(ruleId);
    }

    patch.updated_at = toSqlTimestamp();
    await this.ruleRepo.update({ id: ruleId }, patch);
    return this.getRule(ruleId);
  }

  /**
   * Checks the (metric, threshold) pair the rule has after the update, whichever
   * of the two the update sends: a cost rule of $0.01 switched to tokens is a
   * 0.01-token limit and is refused. The stored rule is read only when the update
   * could produce a token limit under 1 and leaves one of the two unsent.
   */
  private async assertUpdateFitsMetric(
    ruleId: string,
    dto: UpdateNotificationRuleDto,
  ): Promise<void> {
    if (dto.metric_type === undefined && dto.threshold === undefined) return;
    if (dto.metric_type === 'cost') return;
    if (dto.threshold !== undefined && dto.threshold >= 1) return;
    const current =
      dto.metric_type === undefined || dto.threshold === undefined
        ? await this.getRule(ruleId)
        : undefined;
    const metric = dto.metric_type ?? current?.metric_type ?? 'tokens';
    const threshold = dto.threshold ?? Number(current?.threshold ?? 0);
    assertThresholdFitsMetric(metric, threshold);
  }

  async deleteRule(tenantId: string | null, ruleId: string): Promise<void> {
    const rule = await this.getOwnedRule(tenantId, ruleId);
    if (!rule) throw new NotFoundException('Notification rule not found');
    await this.ruleRepo.delete({ id: ruleId });
    await this.tenantTags.forgetUnusedAfterWrite(rule.tenant_id, limitTagPairs(rule));
  }

  async getConsumption(
    tenantId: string,
    agentName: string,
    metric: 'tokens' | 'cost',
    periodStart: string,
    periodEnd: string,
  ): Promise<number> {
    const expr =
      metric === 'tokens'
        ? 'COALESCE(SUM(at.input_tokens + at.output_tokens), 0)'
        : 'COALESCE(SUM(at.cost_usd), 0)';

    const row = await this.messageRepo
      .createQueryBuilder('at')
      .select(expr, 'total')
      .where('at.tenant_id = :tenantId', { tenantId })
      .andWhere(
        `(
          at.agent_id = (
            SELECT id FROM agents
            WHERE tenant_id = at.tenant_id
              AND name = :agentName
              AND deleted_at IS NULL
            LIMIT 1
          )
          OR (
            at.agent_id IS NULL
            AND at.agent_name = :agentName
          )
        )`,
        { agentName },
      )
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
    const expr =
      metric === 'tokens'
        ? 'COALESCE(SUM(at.input_tokens + at.output_tokens), 0)'
        : 'COALESCE(SUM(at.cost_usd), 0)';

    const row = await this.messageRepo
      .createQueryBuilder('at')
      .select(expr, 'total')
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

  getAllActiveRules(): Promise<NotificationRule[]> {
    return this.ruleRepo.find({
      where: { is_active: true, action: In([...NOTIFY_ACTIONS]) },
    });
  }

  getActiveRulesForTenant(tenantId: string): Promise<NotificationRule[]> {
    return this.ruleRepo.find({
      where: { tenant_id: tenantId, is_active: true, action: In([...NOTIFY_ACTIONS]) },
    });
  }

  /**
   * Every active block rule that targets a request (C6), in one query: the
   * key's own rules, and the tag rules whose pair is among the request's
   * tags (its key's). Key rules come first, then tag rules, oldest first.
   * Key rules match by key name, as they always have, so a rule follows its
   * key through a delete and re-create under the same name.
   */
  getActiveBlockRules(
    tenantId: string,
    agentName: string | undefined,
    tags: Tags = {},
  ): Promise<NotificationRule[]> {
    const hasTags = Object.keys(tags).length > 0;
    if (!agentName && !hasTags) return Promise.resolve([]);
    const targets: string[] = [];
    if (agentName) targets.push(`(nr.target_type = 'agent' AND nr.agent_name = :agentName)`);
    if (hasTags) {
      targets.push(
        `(nr.target_type = 'tag' AND CAST(:tags AS jsonb) @> jsonb_build_object(nr.tag_name, nr.tag_value))`,
      );
    }
    return this.ruleRepo
      .createQueryBuilder('nr')
      .where('nr.tenant_id = :tenantId', { tenantId })
      .andWhere('nr.is_active = true')
      .andWhere('nr.action IN (:...actions)', { actions: [...BLOCK_ACTIONS] })
      .andWhere(`(${targets.join(' OR ')})`, {
        agentName,
        tags: JSON.stringify(tags),
      })
      .orderBy('nr.target_type', 'ASC')
      .addOrderBy('nr.created_at', 'ASC')
      .addOrderBy('nr.id', 'ASC')
      .getMany();
  }

  /**
   * The tag rules that can block a key's requests, for the key's Limits tab:
   * the rules whose pair the key carries.
   */
  async listTagRulesForKey(
    tenantId: string | null,
    agentName: string,
  ): Promise<NotificationRuleWithTriggerCount[]> {
    if (!tenantId) return [];
    const agent = await this.agentRepo
      .createQueryBuilder('a')
      .select(['a.id', 'a.tags'])
      .where('a.tenant_id = :tenantId', { tenantId })
      .andWhere('a.name = :agentName', { agentName })
      .andWhere('a.deleted_at IS NULL')
      .getOne();
    if (!agent) return [];
    const rules = await this.ruleRepo
      .createQueryBuilder('nr')
      .where('nr.tenant_id = :tenantId', { tenantId })
      .andWhere(`nr.target_type = 'tag'`)
      .andWhere('CAST(:keyTags AS jsonb) @> jsonb_build_object(nr.tag_name, nr.tag_value)', {
        keyTags: JSON.stringify(agent.tags ?? {}),
      })
      .orderBy('nr.tag_name', 'ASC')
      .addOrderBy('nr.tag_value', 'ASC')
      .addOrderBy('nr.created_at', 'DESC')
      .getMany();
    return this.withTriggerCounts(rules);
  }

  getRule(ruleId: string): Promise<NotificationRule | undefined> {
    return this.ruleRepo.findOneBy({ id: ruleId }).then((r) => r ?? undefined);
  }

  async getOwnedRule(
    tenantId: string | null,
    ruleId: string,
  ): Promise<NotificationRule | undefined> {
    if (!tenantId) return undefined;
    const rule = await this.ruleRepo.findOneBy({ id: ruleId, tenant_id: tenantId });
    return rule ?? undefined;
  }

  private async resolveAgent(
    tenantId: string | null,
    agentName: string,
  ): Promise<{ id: string; tenant_id: string }> {
    if (!tenantId) throw new NotFoundException('Tenant not found');
    const agent = await this.agentRepo
      .createQueryBuilder('a')
      .select(['a.id', 'a.tenant_id'])
      .where('a.tenant_id = :tenantId', { tenantId })
      .andWhere('a.name = :agentName', { agentName })
      .andWhere('a.deleted_at IS NULL')
      .getOne();
    if (!agent) throw new BadRequestException(`Key "${agentName}" not found`);
    return { id: agent.id, tenant_id: agent.tenant_id };
  }

  private async verifyOwnership(tenantId: string | null, ruleId: string): Promise<void> {
    if (!tenantId) throw new NotFoundException('Notification rule not found');
    const count = await this.ruleRepo.count({ where: { id: ruleId, tenant_id: tenantId } });
    if (count === 0) throw new NotFoundException('Notification rule not found');
  }
}
