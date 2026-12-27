import { NotificationLogService, formatNotificationTimestamp } from './notification-log.service';
import { DataSource } from 'typeorm';

describe('NotificationLogService', () => {
  let service: NotificationLogService;
  let mockQuery: jest.Mock;

  beforeEach(() => {
    mockQuery = jest.fn().mockResolvedValue([]);
    const ds = {
      query: mockQuery,
      options: { type: 'postgres' },
    } as unknown as DataSource;

    service = new NotificationLogService(ds);
  });

  describe('hasAlreadySent', () => {
    it('returns false when no rows found', async () => {
      mockQuery.mockResolvedValue([]);
      expect(await service.hasAlreadySent('rule-1', '2026-01-01')).toBe(false);
    });

    it('returns true when row exists', async () => {
      mockQuery.mockResolvedValue([{ 1: 1 }]);
      expect(await service.hasAlreadySent('rule-1', '2026-01-01')).toBe(true);
    });
  });

  describe('insertLog', () => {
    it('inserts a notification log record', async () => {
      await service.insertLog({
        ruleId: 'r1',
        periodStart: '2026-01-01',
        periodEnd: '2026-01-02',
        actualValue: 60000,
        thresholdValue: 50000,
        metricType: 'tokens',
        agentName: 'my-agent',
        sentAt: '2026-01-01 12:00:00',
      });

      expect(mockQuery).toHaveBeenCalledTimes(1);
      const [sql, params] = mockQuery.mock.calls[0];
      expect(sql).toContain('INSERT INTO notification_logs');
      expect(params[1]).toBe('r1');
      expect(params[4]).toBe(60000);
      expect(params[5]).toBe(50000);
      expect(params[7]).toBe('my-agent');
      expect(params[9]).toBeNull();
    });

    it('writes target_tag for a tag rule', async () => {
      await service.insertLog({
        ruleId: 'r2',
        periodStart: '2026-01-01',
        periodEnd: '2026-02-01',
        actualValue: 2,
        thresholdValue: 1,
        metricType: 'cost',
        agentName: null,
        targetTag: 'project: mobile-app',
        sentAt: '2026-01-01 12:00:00',
      });
      const [sql, params] = mockQuery.mock.calls[0];
      expect(sql).toContain('target_tag');
      expect(params[7]).toBeNull();
      expect(params[9]).toBe('project: mobile-app');
    });
  });

  describe('the retries of an alert email', () => {
    it.each([
      [1, 'trying again in 15 minutes'],
      [2, 'trying again in 360 minutes'],
      [3, 'giving up'],
    ])('plans the next try after failure %i, or gives up', async (failures, message) => {
      const warn = jest.spyOn(service['logger'], 'warn').mockImplementation();
      mockQuery.mockResolvedValue([[{ email_failures: failures }], 1]);
      await service.recordFailedEmail('log-1', 'r1');
      expect(mockQuery.mock.calls[0][1]).toEqual(['log-1', [15, 360]]);
      expect(warn).toHaveBeenCalledWith(expect.stringContaining(`try ${failures} of 3`));
      expect(warn).toHaveBeenCalledWith(expect.stringContaining(message));
    });

    it('reads the emails that are due', async () => {
      const due = { id: 'log-1', rule_id: 'r1', period_start: '2026-01-01 00:00:00' };
      mockQuery.mockResolvedValue([due]);
      expect(await service.getDueEmails()).toEqual([due]);
      const [sql] = mockQuery.mock.calls[0];
      expect(sql).toMatch(/^SELECT id, rule_id, to_char\(period_start, .*\) AS period_start/);
      expect(sql).toContain('WHERE email_retry_at <= NOW()');
    });

    it('claims a due email once', async () => {
      mockQuery.mockResolvedValueOnce([[{ id: 'log-1' }], 1]).mockResolvedValueOnce([[], 0]);
      expect(await service.claimDueEmail('log-1')).toBe(true);
      expect(await service.claimDueEmail('log-1')).toBe(false);
    });
  });

  describe('getLogsForTag', () => {
    it('reads the logs of the tag rules of one pair', async () => {
      mockQuery.mockResolvedValue([]);
      await service.getLogsForTag('tenant-1', 'project', 'website');
      const [sql, params] = mockQuery.mock.calls[0];
      expect(sql).toContain(`nr.target_type = 'tag'`);
      expect(sql).toContain('nr.tag_name = $2 AND nr.tag_value = $3');
      expect(params).toEqual(['tenant-1', 'project', 'website']);
    });

    it('returns empty array without querying when tenantId is null', async () => {
      await expect(service.getLogsForTag(null, 'project', 'website')).resolves.toEqual([]);
      expect(mockQuery).not.toHaveBeenCalled();
    });
  });

  describe('getLogsForAgent', () => {
    it('queries logs joined with rules filtered by tenantId and agentName', async () => {
      const mockLogs = [
        {
          id: 'log-1',
          sent_at: '2026-01-01 12:00:00',
          actual_value: 60000,
          threshold_value: 50000,
          metric_type: 'tokens',
          period_start: '2026-01-01',
          period_end: '2026-01-02',
          agent_name: 'my-agent',
        },
      ];
      mockQuery.mockResolvedValue(mockLogs);

      const result = await service.getLogsForAgent('tenant-1', 'my-agent');

      expect(result).toEqual(mockLogs);
      expect(mockQuery).toHaveBeenCalledTimes(1);
      const [sql, params] = mockQuery.mock.calls[0];
      expect(sql).toContain('notification_logs');
      expect(sql).toContain('JOIN notification_rules');
      expect(sql).toContain('nr.tenant_id = $1');
      expect(sql).toContain('ORDER BY nl.sent_at DESC');
      // sent_at is stored in UTC: it leaves as an ISO instant, not a local-read Date.
      expect(sql).toContain(`to_char(nl.sent_at, 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS sent_at`);
      expect(sql).toContain('LIMIT 50');
      expect(params).toEqual(['tenant-1', 'my-agent']);
    });

    it('returns empty array without querying when tenantId is null', async () => {
      const result = await service.getLogsForAgent(null, 'my-agent');
      expect(result).toEqual([]);
      expect(mockQuery).not.toHaveBeenCalled();
    });

    it('returns empty array when no logs exist', async () => {
      mockQuery.mockResolvedValue([]);
      const result = await service.getLogsForAgent('tenant-1', 'my-agent');
      expect(result).toEqual([]);
    });
  });

  describe('resolveRecipientEmail', () => {
    it('returns notificationEmail when provided', async () => {
      expect(await service.resolveRecipientEmail('tenant-1', 'custom@test.com')).toBe(
        'custom@test.com',
      );
      expect(mockQuery).not.toHaveBeenCalled();
    });

    it('resolves the owner email via tenants LEFT JOIN user on owner_user_id', async () => {
      mockQuery.mockResolvedValue([{ email: 'owner@test.com' }]);
      expect(await service.resolveRecipientEmail('tenant-1')).toBe('owner@test.com');
      expect(mockQuery).toHaveBeenCalledTimes(1);
      const [sql, params] = mockQuery.mock.calls[0];
      expect(sql).toContain('COALESCE(u.email, t.email)');
      expect(sql).toContain('FROM tenants t');
      expect(sql).toContain('LEFT JOIN "user" u ON u.id = t.owner_user_id');
      expect(sql).toContain('WHERE t.id = $1');
      expect(params).toEqual(['tenant-1']);
    });

    it('returns null when the tenant has no resolvable email', async () => {
      mockQuery.mockResolvedValue([]);
      expect(await service.resolveRecipientEmail('tenant-1')).toBeNull();
    });
  });
});

describe('formatNotificationTimestamp', () => {
  it('returns a timestamp without T or Z', () => {
    const ts = formatNotificationTimestamp();
    expect(ts).not.toContain('T');
    expect(ts).not.toContain('Z');
    expect(ts).toHaveLength(19);
  });

  it('is UTC, as every stored sent_at is, so the history keeps one order', () => {
    jest.useFakeTimers().setSystemTime(new Date('2026-06-10T20:30:15.000Z'));
    try {
      expect(formatNotificationTimestamp()).toBe('2026-06-10 20:30:15');
    } finally {
      jest.useRealTimers();
    }
  });
});
