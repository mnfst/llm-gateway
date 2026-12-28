import { Injectable, Logger } from '@nestjs/common';
import { formatTag, type Tags } from 'manifest-shared';
import { NotificationRulesService } from './notification-rules.service';
import { NotificationEmailService } from './notification-email.service';
import { EmailProviderConfigService } from './email-provider-config.service';
import { NotificationLogService, formatNotificationTimestamp } from './notification-log.service';
import { ManifestRuntimeService } from '../../common/services/manifest-runtime.service';
import { trackPendingWork } from '../../common/utils/pending-work';
import { computePeriodBoundaries, type PeriodBoundaries } from '../../common/utils/period.util';
import { LimitConsumptionCacheService } from './limit-consumption-cache.service';
import { limitTargetKey, limitTargetUrl, ruleLimitTarget, type LimitTarget } from '../limit-target';
import type { NotificationRule } from '../../entities/notification-rule.entity';

export interface LimitExceeded {
  ruleId: string;
  metricType: 'tokens' | 'cost';
  threshold: number;
  actual: number;
  period: string;
  target: LimitTarget;
}

@Injectable()
export class LimitCheckService {
  private readonly logger = new Logger(LimitCheckService.name);

  constructor(
    private readonly rulesService: NotificationRulesService,
    private readonly emailService: NotificationEmailService,
    private readonly emailProviderConfig: EmailProviderConfigService,
    private readonly runtime: ManifestRuntimeService,
    private readonly notificationLog: NotificationLogService,
    private readonly consumption: LimitConsumptionCacheService,
  ) {}

  /**
   * C6: checks the key's block rules and the block rules of each effective
   * tag pair, and returns the first rule found exceeded. Each consumption is
   * computed once per (target, metric, period).
   */
  async checkLimits(
    tenantId: string,
    agentName: string | undefined,
    tags: Tags = {},
  ): Promise<LimitExceeded | null> {
    // Hard limits are an enforcement boundary. Read both the rules and their
    // current consumption for every provider request so changes made through a
    // different backend replica take effect on the next request.
    const rules = await this.rulesService.getActiveBlockRules(tenantId, agentName, tags);
    if (rules.length === 0) return null;

    const consumptionByTarget = new Map<string, number>();
    for (const rule of rules) {
      const target = ruleLimitTarget(rule);
      // A block limit counts the current clock hour: it clears at the top of the next one.
      const period = computePeriodBoundaries(rule.period, 'current');
      const actual = await this.consumptionOnce(
        consumptionByTarget,
        tenantId,
        rule,
        target,
        period,
      );

      if (actual >= rule.threshold) {
        void trackPendingWork(
          this.notifyLimitExceeded(rule, target, actual, period).catch((err) => {
            this.logger.error(`Failed to send block notification for rule ${rule.id}: ${err}`);
          }),
        );

        return {
          ruleId: rule.id,
          metricType: rule.metric_type,
          threshold: rule.threshold,
          actual,
          period: rule.period,
          target,
        };
      }
    }

    return null;
  }

  /** Reads the consumption of a (target, metric, period) once per check. */
  private async consumptionOnce(
    seen: Map<string, number>,
    tenantId: string,
    rule: NotificationRule,
    target: LimitTarget,
    { periodStart, periodEnd }: PeriodBoundaries,
  ): Promise<number> {
    const key = [limitTargetKey(target), rule.metric_type, periodStart, periodEnd].join('|');
    let actual = seen.get(key);
    if (actual === undefined) {
      actual = await this.consumption.read(
        tenantId,
        target,
        rule.metric_type,
        periodStart,
        periodEnd,
      );
      seen.set(key, actual);
    }
    return actual;
  }

  private async notifyLimitExceeded(
    rule: NotificationRule,
    target: LimitTarget,
    actual: number,
    { periodStart, periodResetAt }: PeriodBoundaries,
  ): Promise<void> {
    if (await this.notificationLog.hasAlreadySent(rule.id, periodStart)) return;

    const now = formatNotificationTimestamp();
    const providerConfig = await this.emailProviderConfig.getFullConfig(rule.tenant_id);
    const email = await this.notificationLog.resolveRecipientEmail(
      rule.tenant_id,
      providerConfig?.notificationEmail,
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
      sentAt: now,
    });

    if (email) {
      const emailSent = await this.emailService.sendThresholdAlert(
        email,
        {
          target,
          metricType: rule.metric_type,
          threshold: rule.threshold,
          actualValue: actual,
          period: rule.period,
          timestamp: now,
          targetUrl: limitTargetUrl(this.runtime.getAuthBaseUrl(), target),
          alertType: 'hard',
          periodResetDate: periodResetAt,
        },
        providerConfig ?? undefined,
      );
      if (!emailSent) await this.notificationLog.recordFailedEmail(logId, rule.id);
    }
  }
}
