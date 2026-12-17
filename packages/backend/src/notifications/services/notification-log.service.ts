import { Injectable } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { v4 as uuid } from 'uuid';
import { toLocalSqlTimestamp } from '../../common/utils/postgres-sql';

/**
 * "Now" for sent_at, in local time like every other timestamp of a log row
 * (period_start, period_end): a UTC sent_at read back as local time showed
 * the alert off by the host's UTC offset.
 */
export function formatNotificationTimestamp(): string {
  return toLocalSqlTimestamp();
}

@Injectable()
export class NotificationLogService {
  constructor(private readonly ds: DataSource) {}

  async hasAlreadySent(ruleId: string, periodStart: string): Promise<boolean> {
    const rows = await this.ds.query(
      `SELECT 1 FROM notification_logs WHERE rule_id = $1 AND period_start = $2`,
      [ruleId, periodStart],
    );
    return rows.length > 0;
  }

  async insertLog(params: {
    ruleId: string;
    periodStart: string;
    periodEnd: string;
    actualValue: number;
    thresholdValue: number;
    metricType: string;
    /** The key of a key rule; null for a tag rule. */
    agentName: string | null;
    /** "name: value" of a tag rule; omitted or null for a key rule. */
    targetTag?: string | null;
    sentAt: string;
  }): Promise<void> {
    await this.ds.query(
      `INSERT INTO notification_logs
         (id, rule_id, period_start, period_end, actual_value, threshold_value, metric_type, agent_name, sent_at, target_tag)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
      [
        uuid(),
        params.ruleId,
        params.periodStart,
        params.periodEnd,
        params.actualValue,
        params.thresholdValue,
        params.metricType,
        params.agentName,
        params.sentAt,
        params.targetTag ?? null,
      ],
    );
  }

  async getLogsForAgent(tenantId: string | null, agentName: string) {
    if (!tenantId) return [];
    return this.ds.query(
      `SELECT nl.id, nl.sent_at, nl.actual_value, nl.threshold_value,
                nl.metric_type, nl.period_start, nl.period_end, nl.agent_name, nl.target_tag
         FROM notification_logs nl
         JOIN notification_rules nr ON nr.id = nl.rule_id
         WHERE nr.tenant_id = $1 AND nl.agent_name = $2
         ORDER BY nl.sent_at DESC
         LIMIT 50`,
      [tenantId, agentName],
    );
  }

  /** The alerts and blocks of the tag rules of one pair, newest first. */
  async getLogsForTag(tenantId: string | null, tagName: string, tagValue: string) {
    if (!tenantId) return [];
    return this.ds.query(
      `SELECT nl.id, nl.sent_at, nl.actual_value, nl.threshold_value,
                nl.metric_type, nl.period_start, nl.period_end, nl.agent_name, nl.target_tag
         FROM notification_logs nl
         JOIN notification_rules nr ON nr.id = nl.rule_id
         WHERE nr.tenant_id = $1 AND nr.target_type = 'tag'
           AND nr.tag_name = $2 AND nr.tag_value = $3
         ORDER BY nl.sent_at DESC
         LIMIT 50`,
      [tenantId, tagName, tagValue],
    );
  }

  /**
   * Resolves the alert recipient for a tenant: explicit notification email if
   * configured, otherwise the tenant owner's account email, falling back to
   * the tenant contact email for ownerless (self-hosted no-auth) tenants.
   */
  async resolveRecipientEmail(
    tenantId: string,
    notificationEmail?: string | null,
  ): Promise<string | null> {
    if (notificationEmail) return notificationEmail;

    const rows = await this.ds.query(
      `SELECT COALESCE(u.email, t.email) AS email
         FROM tenants t
         LEFT JOIN "user" u ON u.id = t.owner_user_id
         WHERE t.id = $1`,
      [tenantId],
    );
    return rows[0]?.email ?? null;
  }
}
