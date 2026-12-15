import { Injectable, NotFoundException, BadRequestException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { FindOptionsWhere, In, Repository } from 'typeorm';
import { validateLabelFilters, type Labels } from 'manifest-shared';
import { v4 as uuid } from 'uuid';
import { NotificationRule } from '../../entities/notification-rule.entity';
import { NotificationLog } from '../../entities/notification-log.entity';
import { AgentMessage } from '../../entities/agent-message.entity';
import { Agent } from '../../entities/agent.entity';
import { CreateNotificationRuleDto, UpdateNotificationRuleDto } from '../dto/notification-rule.dto';
import { toSqlTimestamp } from '../../common/utils/postgres-sql';

export interface NotificationRuleWithTriggerCount extends NotificationRule {
  trigger_count: number;
}

const NOTIFY_ACTIONS = ['notify', 'both'] as const;
const BLOCK_ACTIONS = ['block', 'both'] as const;

/** Which rules a list or log query reads: one key's, one label pair's, or (neither) all. */
export interface RuleTargetFilter {
  agentName?: string;
  labelName?: string;
  labelValue?: string;
}

/** The one target of a new rule (C6), from the create body. */
export type RuleTarget =
  { type: 'agent'; agentName: string } | { type: 'label'; labelName: string; labelValue: string };

/**
 * Reads the target of a create body: agent_name, or label_name with
 * label_value. Both or neither is a 400, and the pair follows the label rules
 * (a value may hold a comma, like a label filter, since the header stores one).
 */
export function resolveRuleTarget(dto: {
  agent_name?: string;
  label_name?: string;
  label_value?: string;
}): RuleTarget {
  const hasAgent = dto.agent_name !== undefined;
  const hasLabel = dto.label_name !== undefined || dto.label_value !== undefined;
  if (hasAgent === hasLabel) {
    throw new BadRequestException(
      'A limit targets one key (agent_name) or one label (label_name and label_value), not both and not neither.',
    );
  }
  if (hasAgent) return { type: 'agent', agentName: dto.agent_name! };
  if (dto.label_name === undefined || dto.label_value === undefined) {
    throw new BadRequestException('A label limit needs both label_name and label_value.');
  }
  const labelValue = dto.label_value.trim();
  const problem = validateLabelFilters({ [dto.label_name]: labelValue }, 1);
  if (problem) throw new BadRequestException(problem);
  return { type: 'label', labelName: dto.label_name, labelValue };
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

  /** The WHERE of a list: one key's rules, one label pair's rules, or every rule. */
  private targetWhere(target: RuleTargetFilter): FindOptionsWhere<NotificationRule> {
    if (target.agentName !== undefined) {
      return { target_type: 'agent', agent_name: target.agentName };
    }
    if (target.labelName !== undefined && target.labelValue !== undefined) {
      return { target_type: 'label', label_name: target.labelName, label_value: target.labelValue };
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
      // Only a key rule resolves an agent; a label rule exists on its own.
      const agent = await this.resolveAgent(tenantId, target.agentName);
      Object.assign(rule, {
        target_type: 'agent',
        agent_id: agent.id,
        agent_name: target.agentName,
        label_name: null,
        label_value: null,
      });
    } else {
      Object.assign(rule, {
        target_type: 'label',
        agent_id: null,
        agent_name: null,
        label_name: target.labelName,
        label_value: target.labelValue,
      });
    }

    await this.ruleRepo.insert(rule);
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
    await this.verifyOwnership(tenantId, ruleId);
    await this.ruleRepo.delete({ id: ruleId });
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
   * The spend of one label pair (C7): the same SUM as getConsumption over every
   * Provider Attempt that carried the pair, from any key. `labels <> '{}'`
   * matches the partial GIN index IDX_agent_messages_labels.
   */
  async getLabelConsumption(
    tenantId: string,
    labelName: string,
    labelValue: string,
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
      .andWhere('at.labels @> CAST(:labelPair AS jsonb)', {
        labelPair: JSON.stringify({ [labelName]: labelValue }),
      })
      .andWhere(`at.labels <> '{}'::jsonb`)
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
   * key's own rules, and the label rules whose pair is among the request's
   * effective labels. Key rules come first, then label rules, oldest first.
   * Key rules match by key name, as they always have, so a rule follows its
   * key through a delete and re-create under the same name.
   */
  getActiveBlockRules(
    tenantId: string,
    agentName: string | undefined,
    labels: Labels = {},
  ): Promise<NotificationRule[]> {
    const hasLabels = Object.keys(labels).length > 0;
    if (!agentName && !hasLabels) return Promise.resolve([]);
    const targets: string[] = [];
    if (agentName) targets.push(`(nr.target_type = 'agent' AND nr.agent_name = :agentName)`);
    if (hasLabels) {
      targets.push(
        `(nr.target_type = 'label' AND CAST(:labels AS jsonb) @> jsonb_build_object(nr.label_name, nr.label_value))`,
      );
    }
    return this.ruleRepo
      .createQueryBuilder('nr')
      .where('nr.tenant_id = :tenantId', { tenantId })
      .andWhere('nr.is_active = true')
      .andWhere('nr.action IN (:...actions)', { actions: [...BLOCK_ACTIONS] })
      .andWhere(`(${targets.join(' OR ')})`, {
        agentName,
        labels: JSON.stringify(labels),
      })
      .orderBy('nr.target_type', 'ASC')
      .addOrderBy('nr.created_at', 'ASC')
      .addOrderBy('nr.id', 'ASC')
      .getMany();
  }

  /**
   * The label rules that can block a key's requests, for the key's Limits tab:
   * the rule's pair is on the key, its value is allowed by the key's
   * restriction, or one of the key's requests carried it in the last 30 days.
   */
  async listLabelRulesForKey(
    tenantId: string | null,
    agentName: string,
  ): Promise<NotificationRuleWithTriggerCount[]> {
    if (!tenantId) return [];
    const agent = await this.agentRepo
      .createQueryBuilder('a')
      .select(['a.id', 'a.labels', 'a.allowed_labels'])
      .where('a.tenant_id = :tenantId', { tenantId })
      .andWhere('a.name = :agentName', { agentName })
      .andWhere('a.deleted_at IS NULL')
      .getOne();
    if (!agent) return [];
    const rules = await this.ruleRepo
      .createQueryBuilder('nr')
      .where('nr.tenant_id = :tenantId', { tenantId })
      .andWhere(`nr.target_type = 'label'`)
      .andWhere(
        `(
          CAST(:keyLabels AS jsonb) @> jsonb_build_object(nr.label_name, nr.label_value)
          OR ((CAST(:allowedLabels AS jsonb) -> nr.label_name) ? nr.label_value)
          OR EXISTS (
            SELECT 1 FROM requests r
            WHERE r.tenant_id = nr.tenant_id
              AND r.agent_id = :agentId
              AND r.timestamp >= NOW() - INTERVAL '30 days'
              AND r.labels <> '{}'::jsonb
              AND r.labels @> jsonb_build_object(nr.label_name, nr.label_value)
          )
        )`,
        {
          keyLabels: JSON.stringify(agent.labels ?? {}),
          allowedLabels: JSON.stringify(agent.allowed_labels ?? {}),
          agentId: agent.id,
        },
      )
      .orderBy('nr.label_name', 'ASC')
      .addOrderBy('nr.label_value', 'ASC')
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
    if (!agent) throw new BadRequestException(`Agent "${agentName}" not found`);
    return { id: agent.id, tenant_id: agent.tenant_id };
  }

  private async verifyOwnership(tenantId: string | null, ruleId: string): Promise<void> {
    if (!tenantId) throw new NotFoundException('Notification rule not found');
    const count = await this.ruleRepo.count({ where: { id: ruleId, tenant_id: tenantId } });
    if (count === 0) throw new NotFoundException('Notification rule not found');
  }
}
