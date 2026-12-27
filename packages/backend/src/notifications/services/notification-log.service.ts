import { Injectable, Logger } from '@nestjs/common';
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

/**
 * Minutes from each failed alert email to the next one, so an alert is sent
 * three times at most. Nobody knows whether a request that got no answer was
 * accepted, so this is also the worst number of copies one alert can have.
 */
const EMAIL_RETRY_MINUTES = [15, 360];

/** A logged alert whose email failed and is due again. */
export interface DueAlertEmail {
  id: string;
  rule_id: string;
  /** Local time, in the format of computePeriodBoundaries. */
  period_start: string;
}

@Injectable()
export class NotificationLogService {
  private readonly logger = new Logger(NotificationLogService.name);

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
  }): Promise<string> {
    const id = uuid();
    await this.ds.query(
      `INSERT INTO notification_logs
         (id, rule_id, period_start, period_end, actual_value, threshold_value, metric_type, agent_name, sent_at, target_tag)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
      [
        id,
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
    return id;
  }

  /** Plans the next try of an alert email that was not sent, or gives up after the last one. */
  async recordFailedEmail(id: string, ruleId: string): Promise<void> {
    const [[{ email_failures: failures }]] = await this.ds.query(
      `UPDATE notification_logs
         SET email_failures = email_failures + 1,
             email_retry_at = NOW() + make_interval(mins => ($2::int[])[email_failures + 1])
         WHERE id = $1
         RETURNING email_failures`,
      [id, EMAIL_RETRY_MINUTES],
    );
    const minutes = EMAIL_RETRY_MINUTES[failures - 1];
    this.logger.warn(
      `Failed to send alert for rule ${ruleId} (try ${failures} of ${EMAIL_RETRY_MINUTES.length + 1}), ` +
        (minutes ? `trying again in ${minutes} minutes` : 'giving up for this period'),
    );
  }

  async getDueEmails(): Promise<DueAlertEmail[]> {
    return this.ds.query(
      `SELECT id, rule_id, to_char(period_start, 'YYYY-MM-DD HH24:MI:SS') AS period_start
         FROM notification_logs
         WHERE email_retry_at <= NOW()
         ORDER BY email_retry_at`,
    );
  }

  /** Takes a due email off the list. False when another replica already did. */
  async claimDueEmail(id: string): Promise<boolean> {
    const [rows] = await this.ds.query(
      `UPDATE notification_logs SET email_retry_at = NULL
         WHERE id = $1 AND email_retry_at <= NOW()
         RETURNING id`,
      [id],
    );
    return rows.length > 0;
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
