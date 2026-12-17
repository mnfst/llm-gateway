import { Injectable } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { v4 as uuid } from 'uuid';
import { toSqlTimestamp } from '../../common/utils/postgres-sql';

/**
 * "Now" for sent_at, in UTC as every existing row stores it, so the history
 * keeps one order. period_start and period_end are local time instead, like
 * the attempts they bound.
 */
export function formatNotificationTimestamp(): string {
  return toSqlTimestamp();
}

/**
 * sent_at as an ISO instant (`...Z`). The driver reads a `timestamp` column as
 * local time, which shifted a UTC sent_at by the host's UTC offset.
 */
const SENT_AT_UTC = `to_char(nl.sent_at, 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS sent_at`;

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
      `SELECT nl.id, ${SENT_AT_UTC}, nl.actual_value, nl.threshold_value,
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
      `SELECT nl.id, ${SENT_AT_UTC}, nl.actual_value, nl.threshold_value,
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
