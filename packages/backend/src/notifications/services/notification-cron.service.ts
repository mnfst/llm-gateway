import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { NotificationRulesService } from './notification-rules.service';
import { NotificationEmailService } from './notification-email.service';
import {
  EmailProviderConfigService,
  type EmailProviderFullConfig,
} from './email-provider-config.service';
import {
  NotificationLogService,
  formatNotificationTimestamp,
  type DueAlertEmail,
} from './notification-log.service';
import { ManifestRuntimeService } from '../../common/services/manifest-runtime.service';
import { computePeriodBoundaries, type PeriodBoundaries } from '../../common/utils/period.util';
import { formatTag } from 'manifest-shared';
import { NotificationRule } from '../../entities/notification-rule.entity';
import { consumptionOf, limitTargetKey, limitTargetUrl, ruleLimitTarget } from '../limit-target';

type ActiveRule = Pick<
  NotificationRule,
  | 'id'
  | 'tenant_id'
  | 'target_type'
  | 'agent_name'
  | 'tag_name'
  | 'tag_value'
  | 'metric_type'
  | 'threshold'
  | 'period'
>;

interface LimitAlert {
  period: PeriodBoundaries;
  /** 'soft' warns that a limit was passed, 'hard' says that requests are blocked. */
  type: 'soft' | 'hard';
}

@Injectable()
export class NotificationCronService implements OnModuleInit {
  private readonly logger = new Logger(NotificationCronService.name);

  constructor(
    private readonly rulesService: NotificationRulesService,
    private readonly emailService: NotificationEmailService,
    private readonly emailProviderConfigService: EmailProviderConfigService,
    private readonly runtime: ManifestRuntimeService,
    private readonly notificationLog: NotificationLogService,
  ) {}

  async onModuleInit(): Promise<void> {
    try {
      const triggered = await this.checkThresholds();
      if (triggered > 0) {
        this.logger.log(`Startup catch-up: ${triggered} notification(s) triggered`);
      }
    } catch (err) {
      this.logger.error(`Startup catch-up failed: ${err}`);
    }
  }

  @Cron(CronExpression.EVERY_HOUR)
  async checkThresholds(tenantId?: string): Promise<number> {
    const rules: ActiveRule[] = tenantId
      ? await this.rulesService.getActiveRulesForTenant(tenantId)
      : await this.rulesService.getAllActiveRules();
    if (!rules.length) return 0;

    this.logger.log(`Checking ${rules.length} notification rules...`);

    // Group rules by (tenant_id, target, period) to deduplicate consumption
    // queries. The target is "agent:<name>" or "tag:<name>=<value>".
    const groups = new Map<string, { rules: ActiveRule[]; consumption: Map<string, number> }>();
    for (const rule of rules) {
      const key = `${rule.tenant_id}|${limitTargetKey(ruleLimitTarget(rule))}|${rule.period}`;
      if (!groups.has(key)) groups.set(key, { rules: [], consumption: new Map() });
      groups.get(key)!.rules.push(rule);
    }

    // Fetch consumption once per group+metric combination
    for (const [, group] of groups) {
      const sample = group.rules[0];
      // The cron runs at the top of the hour: an hourly rule reads the hour that just ended.
      const { periodStart, periodEnd } = computePeriodBoundaries(sample.period, 'previous');
      const metrics = new Set(group.rules.map((r) => r.metric_type));
      for (const metric of metrics) {
        try {
          const value = await consumptionOf(
            this.rulesService,
            sample.tenant_id,
            ruleLimitTarget(sample),
            metric,
            periodStart,
            periodEnd,
          );
          group.consumption.set(metric, value);
        } catch (err) {
          this.logger.error(
            `Error fetching consumption for ${limitTargetKey(ruleLimitTarget(sample))}/${metric}: ${err}`,
          );
        }
      }
    }

    // Evaluate rules against pre-fetched consumption
    let triggered = 0;
    for (const [, group] of groups) {
      for (const rule of group.rules) {
        try {
          const actual = group.consumption.get(rule.metric_type);
          if (actual === undefined) continue;
          const sent = await this.evaluateRule(rule, actual);
          if (sent) triggered++;
        } catch (err) {
          this.logger.error(`Error evaluating rule ${rule.id}: ${err}`);
        }
      }
    }

    if (triggered > 0) {
      this.logger.log(`${triggered} notification(s) triggered`);
    }
    return triggered;
  }

  private async evaluateRule(rule: ActiveRule, actual: number): Promise<boolean> {
    const period = computePeriodBoundaries(rule.period, 'previous');
    const { periodStart, periodResetAt } = period;

    if (await this.notificationLog.hasAlreadySent(rule.id, periodStart)) return false;
    if (actual < rule.threshold) return false;

    const target = ruleLimitTarget(rule);
    const fullConfig = await this.emailProviderConfigService.getFullConfig(rule.tenant_id);
    const email = await this.notificationLog.resolveRecipientEmail(
      rule.tenant_id,
      fullConfig?.notificationEmail,
    );
    const logId = await this.notificationLog.insertLog({
      ruleId: rule.id,
      periodStart,
      periodEnd: periodResetAt,
      actualValue: actual,
      thresholdValue: rule.threshold,
      metricType: rule.metric_type,
      agentName: rule.agent_name,
      targetTag: target.type === 'tag' ? formatTag(target.tagName, target.tagValue) : null,
      sentAt: formatNotificationTimestamp(),
    });

    if (email) {
      await this.sendAlert(logId, rule, actual, { period, type: 'soft' }, email, fullConfig);
    } else {
      this.logger.warn(
        `No email found for tenant ${rule.tenant_id}, skipping alert for rule ${rule.id}`,
      );
    }

    return true;
  }

  /** Sends again the alert emails that failed, from the hourly check and from block limits alike. */
  @Cron(CronExpression.EVERY_5_MINUTES)
  async retryFailedEmails(): Promise<void> {
    for (const due of await this.notificationLog.getDueEmails()) {
      try {
        await this.retryEmail(due);
      } catch (err) {
        this.logger.error(`Error retrying the alert email of rule ${due.rule_id}: ${err}`);
      }
    }
  }

  private async retryEmail(due: DueAlertEmail): Promise<void> {
    const rule = await this.rulesService.getRule(due.rule_id);
    const alert = rule && currentAlert(rule, due.period_start);
    if (!rule || !alert) {
      await this.notificationLog.claimDueEmail(due.id);
      this.logger.log(`Dropped the late alert email of rule ${due.rule_id}: no longer relevant`);
      return;
    }
    // Paused, or raised above the usage: the email stays due until its period
    // ends, so the rule still alerts if it is exceeded again.
    if (!rule.is_active) return;
    const actual = await consumptionOf(
      this.rulesService,
      rule.tenant_id,
      ruleLimitTarget(rule),
      rule.metric_type,
      alert.period.periodStart,
      alert.period.periodEnd,
    );
    if (actual < rule.threshold) return;

    const config = await this.emailProviderConfigService.getFullConfig(rule.tenant_id);
    const email = await this.notificationLog.resolveRecipientEmail(
      rule.tenant_id,
      config?.notificationEmail,
    );
    if (!email || !(await this.notificationLog.claimDueEmail(due.id))) return;
    await this.sendAlert(due.id, rule, actual, alert, email, config);
  }

  private async sendAlert(
    logId: string,
    rule: ActiveRule,
    actual: number,
    { period, type }: LimitAlert,
    email: string,
    config: EmailProviderFullConfig | null,
  ): Promise<void> {
    const target = ruleLimitTarget(rule);
    const emailSent = await this.emailService.sendThresholdAlert(
      email,
      {
        target,
        metricType: rule.metric_type,
        threshold: rule.threshold,
        actualValue: actual,
        period: rule.period,
        timestamp: formatNotificationTimestamp(),
        targetUrl: limitTargetUrl(this.runtime.getAuthBaseUrl(), target),
        alertType: type,
        ...(type === 'hard' ? { periodResetDate: period.periodResetAt } : {}),
      },
      config ?? undefined,
    );
    if (!emailSent) await this.notificationLog.recordFailedEmail(logId, rule.id);
  }
}

/**
 * The alert a rule still gives about a logged period, or null once that period
 * is over for the rule. A block limit counts the current hour, an hourly alert
 * the hour that just ended.
 */
function currentAlert(rule: NotificationRule, periodStart: string): LimitAlert | null {
  if (rule.action !== 'notify') {
    const period = computePeriodBoundaries(rule.period, 'current');
    if (period.periodStart === periodStart) return { period, type: 'hard' };
  }
  if (rule.action !== 'block') {
    const period = computePeriodBoundaries(rule.period, 'previous');
    if (period.periodStart === periodStart) return { period, type: 'soft' };
  }
  return null;
}
