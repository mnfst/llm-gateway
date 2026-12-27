import { LimitCheckService } from './limit-check.service';
import { settlePendingWork } from '../../common/utils/pending-work';
import { toSqlTimestamp } from '../../common/utils/postgres-sql';
import { NotificationRulesService } from './notification-rules.service';
import { NotificationEmailService } from './notification-email.service';
import { EmailProviderConfigService } from './email-provider-config.service';
import { NotificationLogService } from './notification-log.service';
import { ManifestRuntimeService } from '../../common/services/manifest-runtime.service';
import { consumptionOf, type LimitTarget } from '../limit-target';
import type { LimitConsumptionCacheService } from './limit-consumption-cache.service';

/** The cache of LimitCheckService, reading straight through to the rules service. */
const directConsumption = (rules: NotificationRulesService) =>
  ({
    read: (...args: [string, LimitTarget, 'tokens' | 'cost', string, string]) =>
      consumptionOf(rules, ...args),
  }) as unknown as LimitConsumptionCacheService;

describe('LimitCheckService', () => {
  let service: LimitCheckService;
  let mockGetActiveBlockRules: jest.Mock;
  let mockGetConsumption: jest.Mock;
  let mockGetTagConsumption: jest.Mock;
  let mockSendThresholdAlert: jest.Mock;
  let mockGetFullConfig: jest.Mock;
  let mockHasAlreadySent: jest.Mock;
  let mockInsertLog: jest.Mock;
  let mockResolveRecipientEmail: jest.Mock;
  let mockRecordFailedEmail: jest.Mock;
  let mockRuntime: { getAuthBaseUrl: jest.Mock };

  beforeEach(() => {
    mockGetActiveBlockRules = jest.fn().mockResolvedValue([]);
    mockGetConsumption = jest.fn().mockResolvedValue(0);
    mockGetTagConsumption = jest.fn().mockResolvedValue(0);

    const rulesService = {
      getActiveBlockRules: mockGetActiveBlockRules,
      getConsumption: mockGetConsumption,
      getTagConsumption: mockGetTagConsumption,
    } as unknown as NotificationRulesService;

    mockSendThresholdAlert = jest.fn().mockResolvedValue(true);
    const emailService = {
      sendThresholdAlert: mockSendThresholdAlert,
    } as unknown as NotificationEmailService;

    mockGetFullConfig = jest.fn().mockResolvedValue(null);
    const emailProviderConfig = {
      getFullConfig: mockGetFullConfig,
    } as unknown as EmailProviderConfigService;
    mockRuntime = {
      getAuthBaseUrl: jest.fn().mockReturnValue('http://localhost:3001'),
    };

    mockHasAlreadySent = jest.fn().mockResolvedValue(false);
    mockInsertLog = jest.fn().mockResolvedValue('log-1');
    mockRecordFailedEmail = jest.fn().mockResolvedValue(undefined);
    mockResolveRecipientEmail = jest.fn().mockResolvedValue(null);
    const notificationLog = {
      hasAlreadySent: mockHasAlreadySent,
      insertLog: mockInsertLog,
      recordFailedEmail: mockRecordFailedEmail,
      resolveRecipientEmail: mockResolveRecipientEmail,
    } as unknown as NotificationLogService;

    service = new LimitCheckService(
      rulesService,
      emailService,
      emailProviderConfig,
      mockRuntime as unknown as ManifestRuntimeService,
      notificationLog,
      directConsumption(rulesService),
    );
  });

  it.each([
    [false, [['log-1', 'r1']]],
    [true, []],
  ])(
    'blocks whether or not the email is sent (%s), and plans a retry if not',
    async (sent, calls) => {
      mockGetActiveBlockRules.mockResolvedValue([
        {
          id: 'r1',
          tenant_id: 'tenant-1',
          agent_name: 'my-agent',
          metric_type: 'tokens',
          threshold: 50000,
          period: 'day',
        },
      ]);
      mockGetConsumption.mockResolvedValue(60000);
      mockResolveRecipientEmail.mockResolvedValue('user@test.com');
      mockSendThresholdAlert.mockResolvedValue(sent);

      expect(await service.checkLimits('tenant-1', 'my-agent')).not.toBeNull();
      await new Promise((resolve) => setImmediate(resolve));
      expect(mockSendThresholdAlert).toHaveBeenCalledTimes(1);
      expect(mockRecordFailedEmail.mock.calls).toEqual(calls);
    },
  );

  it('answers without waiting for the email, and lets a stop wait for it', async () => {
    mockGetActiveBlockRules.mockResolvedValue([
      { id: 'r1', tenant_id: 't', agent_name: 'a', metric_type: 'tokens', threshold: 1 },
    ]);
    mockGetConsumption.mockResolvedValue(2);
    mockResolveRecipientEmail.mockResolvedValue('user@test.com');
    let answer!: (sent: boolean) => void;
    mockSendThresholdAlert.mockReturnValue(new Promise((resolve) => (answer = resolve)));

    expect(await service.checkLimits('t', 'a')).not.toBeNull();
    expect(await settlePendingWork(20)).toBe(1);
    answer(true);
    expect(await settlePendingWork(1_000)).toBe(0);
  });

  it('returns null when no block rules exist', async () => {
    const result = await service.checkLimits('tenant-1', 'my-agent');
    expect(result).toBeNull();
  });

  it('returns null when consumption is below threshold', async () => {
    mockGetActiveBlockRules.mockResolvedValue([
      {
        id: 'r1',
        tenant_id: 'tenant-1',
        agent_name: 'my-agent',
        metric_type: 'tokens',
        threshold: 50000,
        period: 'day',
      },
    ]);
    mockGetConsumption.mockResolvedValue(30000);

    const result = await service.checkLimits('tenant-1', 'my-agent');
    expect(result).toBeNull();
  });

  it('returns LimitExceeded when consumption meets threshold', async () => {
    mockGetActiveBlockRules.mockResolvedValue([
      {
        id: 'r1',
        tenant_id: 'tenant-1',
        agent_name: 'my-agent',
        metric_type: 'tokens',
        threshold: 50000,
        period: 'day',
      },
    ]);
    mockGetConsumption.mockResolvedValue(50000);

    const result = await service.checkLimits('tenant-1', 'my-agent');
    expect(result).not.toBeNull();
    expect(result!.ruleId).toBe('r1');
    expect(result!.metricType).toBe('tokens');
    expect(result!.threshold).toBe(50000);
    expect(result!.actual).toBe(50000);
  });

  it('returns LimitExceeded when consumption exceeds threshold', async () => {
    mockGetActiveBlockRules.mockResolvedValue([
      {
        id: 'r1',
        tenant_id: 'tenant-1',
        agent_name: 'my-agent',
        metric_type: 'cost',
        threshold: 10,
        period: 'month',
      },
    ]);
    mockGetConsumption.mockResolvedValue(15.5);

    const result = await service.checkLimits('tenant-1', 'my-agent');
    expect(result).not.toBeNull();
    expect(result!.metricType).toBe('cost');
    expect(result!.actual).toBe(15.5);
  });

  it('returns first exceeded rule when multiple rules exist', async () => {
    mockGetActiveBlockRules.mockResolvedValue([
      {
        id: 'r1',
        tenant_id: 't',
        agent_name: 'a',
        metric_type: 'tokens',
        threshold: 100000,
        period: 'day',
      },
      {
        id: 'r2',
        tenant_id: 't',
        agent_name: 'a',
        metric_type: 'cost',
        threshold: 5,
        period: 'day',
      },
    ]);
    mockGetConsumption
      .mockResolvedValueOnce(50000) // below r1 threshold
      .mockResolvedValueOnce(10); // above r2 threshold

    const result = await service.checkLimits('t', 'a');
    expect(result).not.toBeNull();
    expect(result!.ruleId).toBe('r2');
  });

  it('reuses consumption for rules with the same metric and period within one request', async () => {
    mockGetActiveBlockRules.mockResolvedValue([
      {
        id: 'r1',
        tenant_id: 't',
        agent_name: 'a',
        metric_type: 'tokens',
        threshold: 100000,
        period: 'day',
      },
      {
        id: 'r2',
        tenant_id: 't',
        agent_name: 'a',
        metric_type: 'tokens',
        threshold: 50000,
        period: 'day',
      },
    ]);
    mockGetConsumption.mockResolvedValue(75000);

    await expect(service.checkLimits('t', 'a')).resolves.toEqual(
      expect.objectContaining({ ruleId: 'r2', actual: 75000 }),
    );
    expect(mockGetConsumption).toHaveBeenCalledTimes(1);
  });

  it('enforces a block rule created through another replica on the next request', async () => {
    await expect(service.checkLimits('tenant-1', 'my-agent')).resolves.toBeNull();

    mockGetActiveBlockRules.mockResolvedValue([
      {
        id: 'new-rule',
        tenant_id: 'tenant-1',
        agent_name: 'my-agent',
        metric_type: 'tokens',
        threshold: 100,
        period: 'day',
      },
    ]);
    mockGetConsumption.mockResolvedValue(100);

    await expect(service.checkLimits('tenant-1', 'my-agent')).resolves.toEqual(
      expect.objectContaining({ ruleId: 'new-rule', actual: 100 }),
    );
    expect(mockGetActiveBlockRules).toHaveBeenCalledTimes(2);
  });

  it('uses current consumption on every request', async () => {
    mockGetActiveBlockRules.mockResolvedValue([
      {
        id: 'r1',
        tenant_id: 'tenant-1',
        agent_name: 'my-agent',
        metric_type: 'tokens',
        threshold: 100,
        period: 'day',
      },
    ]);
    mockGetConsumption.mockResolvedValueOnce(99).mockResolvedValueOnce(100);

    await expect(service.checkLimits('tenant-1', 'my-agent')).resolves.toBeNull();
    await expect(service.checkLimits('tenant-1', 'my-agent')).resolves.toEqual(
      expect.objectContaining({ ruleId: 'r1', actual: 100 }),
    );
    expect(mockGetConsumption).toHaveBeenCalledTimes(2);
  });

  describe('email notification on block', () => {
    const rule = {
      id: 'r1',
      tenant_id: 'tenant-1',
      agent_name: 'my-agent',
      metric_type: 'tokens' as const,
      threshold: 50000,
      period: 'day' as const,
    };

    beforeEach(() => {
      mockGetActiveBlockRules.mockResolvedValue([rule]);
      mockGetConsumption.mockResolvedValue(60000);
    });

    it('sends email and logs when limit exceeded first time', async () => {
      mockResolveRecipientEmail.mockResolvedValue('test@example.com');

      await service.checkLimits('tenant-1', 'my-agent');
      await new Promise((r) => setTimeout(r, 50));

      expect(mockSendThresholdAlert).toHaveBeenCalledWith(
        'test@example.com',
        expect.objectContaining({
          target: { type: 'agent', agentName: 'my-agent' },
          metricType: 'tokens',
          threshold: 50000,
          actualValue: 60000,
          period: 'day',
          alertType: 'hard',
          periodResetDate: expect.any(String),
        }),
        undefined,
      );
      expect(mockInsertLog).toHaveBeenCalledWith(
        expect.objectContaining({
          ruleId: 'r1',
          actualValue: 60000,
          thresholdValue: 50000,
          metricType: 'tokens',
          agentName: 'my-agent',
        }),
      );
    });

    it('counts the current clock hour for an hourly rule, and logs when it resets', async () => {
      jest.useFakeTimers({ doNotFake: ['nextTick', 'setImmediate'] });
      jest.setSystemTime(new Date(2026, 2, 4, 23, 11, 0));
      mockGetActiveBlockRules.mockResolvedValue([{ ...rule, period: 'hour' }]);
      mockResolveRecipientEmail.mockResolvedValue('test@example.com');

      try {
        await service.checkLimits('tenant-1', 'my-agent');
        for (let i = 0; i < 10; i++) await Promise.resolve();
      } finally {
        jest.useRealTimers();
      }
      await new Promise((r) => setTimeout(r, 50));

      expect(mockGetConsumption).toHaveBeenCalledWith(
        'tenant-1',
        'my-agent',
        'tokens',
        '2026-03-04 23:00:00',
        '2026-03-04 23:11:00',
      );
      // The period resets at the top of the next hour, across midnight here.
      expect(mockInsertLog).toHaveBeenCalledWith(
        expect.objectContaining({
          periodStart: '2026-03-04 23:00:00',
          periodEnd: '2026-03-05 00:00:00',
          sentAt: toSqlTimestamp(new Date(2026, 2, 4, 23, 11, 0)),
        }),
      );
      expect(mockSendThresholdAlert).toHaveBeenCalledWith(
        'test@example.com',
        expect.objectContaining({ periodResetDate: '2026-03-05 00:00:00' }),
        undefined,
      );
    });

    it('skips email when already notified for this period', async () => {
      mockHasAlreadySent.mockResolvedValue(true);
      await service.checkLimits('tenant-1', 'my-agent');
      await new Promise((r) => setTimeout(r, 50));
      expect(mockSendThresholdAlert).not.toHaveBeenCalled();
    });

    it('logs notification even when no email is resolved', async () => {
      mockResolveRecipientEmail.mockResolvedValue(null);
      await service.checkLimits('tenant-1', 'my-agent');
      await new Promise((r) => setTimeout(r, 50));
      expect(mockSendThresholdAlert).not.toHaveBeenCalled();
      expect(mockInsertLog).toHaveBeenCalled();
    });

    it('logs notification even when email send fails', async () => {
      mockSendThresholdAlert.mockResolvedValue(false);
      mockResolveRecipientEmail.mockResolvedValue('test@example.com');
      await service.checkLimits('tenant-1', 'my-agent');
      await new Promise((r) => setTimeout(r, 50));
      expect(mockSendThresholdAlert).toHaveBeenCalled();
      expect(mockInsertLog).toHaveBeenCalled();
    });

    it('uses email provider config when available', async () => {
      const providerConfig = {
        provider: 'resend',
        apiKey: 'key',
        notificationEmail: 'custom@example.com',
      };
      mockGetFullConfig.mockResolvedValue(providerConfig);
      mockResolveRecipientEmail.mockResolvedValue('custom@example.com');
      await service.checkLimits('tenant-1', 'my-agent');
      await new Promise((r) => setTimeout(r, 50));
      expect(mockSendThresholdAlert).toHaveBeenCalledWith(
        'custom@example.com',
        expect.anything(),
        providerConfig,
      );
    });

    it('suppresses email when resolveRecipientEmail returns null', async () => {
      mockResolveRecipientEmail.mockResolvedValue(null);
      await service.checkLimits('tenant-1', 'my-agent');
      await new Promise((r) => setTimeout(r, 50));
      expect(mockSendThresholdAlert).not.toHaveBeenCalled();
    });

    it('catches and logs error in notifyLimitExceeded', async () => {
      const loggerSpy = jest.spyOn(service['logger'], 'error').mockImplementation();
      mockHasAlreadySent.mockRejectedValue(new Error('DB down'));
      await service.checkLimits('tenant-1', 'my-agent');
      await new Promise((r) => setTimeout(r, 50));
      expect(loggerSpy).toHaveBeenCalledWith(
        expect.stringContaining('Failed to send block notification'),
      );
      loggerSpy.mockRestore();
    });

    it('includes period field in returned LimitExceeded', async () => {
      const result = await service.checkLimits('tenant-1', 'my-agent');
      expect(result).not.toBeNull();
      expect(result!.period).toBe('day');
    });

    it('passes notificationEmail from provider config to resolveRecipientEmail', async () => {
      const providerConfig = { notificationEmail: 'local-user@real.com' };
      mockGetFullConfig.mockResolvedValue(providerConfig);
      mockResolveRecipientEmail.mockResolvedValue('local-user@real.com');

      await service.checkLimits('tenant-1', 'my-agent');
      await new Promise((r) => setTimeout(r, 50));

      expect(mockResolveRecipientEmail).toHaveBeenCalledWith('tenant-1', 'local-user@real.com');
      expect(mockSendThresholdAlert).toHaveBeenCalledWith(
        'local-user@real.com',
        expect.objectContaining({ target: { type: 'agent', agentName: 'my-agent' } }),
        providerConfig,
      );
    });
  });

  describe('tag limits (C6)', () => {
    const tagRule = {
      id: 'r-tag',
      tenant_id: 'tenant-1',
      target_type: 'tag',
      agent_id: null,
      agent_name: null,
      tag_name: 'project',
      tag_value: 'website',
      metric_type: 'cost',
      threshold: 0.01,
      period: 'month',
    };

    it('passes the key and the tags to the rule lookup', async () => {
      await service.checkLimits('tenant-1', 'my-agent', { project: 'website' });
      expect(mockGetActiveBlockRules).toHaveBeenCalledWith('tenant-1', 'my-agent', {
        project: 'website',
      });
    });

    it('blocks on the tag consumption, from any key, and names the tag', async () => {
      mockGetActiveBlockRules.mockResolvedValue([tagRule]);
      mockGetTagConsumption.mockResolvedValue(4.95);
      mockResolveRecipientEmail.mockResolvedValue('test@example.com');

      const result = await service.checkLimits('tenant-1', 'other-key', { project: 'website' });
      expect(result).toEqual({
        ruleId: 'r-tag',
        metricType: 'cost',
        threshold: 0.01,
        actual: 4.95,
        period: 'month',
        target: { type: 'tag', tagName: 'project', tagValue: 'website' },
      });
      expect(mockGetConsumption).not.toHaveBeenCalled();
      await new Promise((r) => setTimeout(r, 50));
      expect(mockInsertLog).toHaveBeenCalledWith(
        expect.objectContaining({
          ruleId: 'r-tag',
          agentName: null,
          targetTag: 'project: website',
        }),
      );
      expect(mockSendThresholdAlert).toHaveBeenCalledWith(
        'test@example.com',
        expect.objectContaining({
          target: { type: 'tag', tagName: 'project', tagValue: 'website' },
          targetUrl: 'http://localhost:3001/tags/project/website',
          alertType: 'hard',
        }),
        undefined,
      );
    });

    it('writes no target_tag for a key rule', async () => {
      mockGetActiveBlockRules.mockResolvedValue([
        {
          id: 'r1',
          tenant_id: 'tenant-1',
          target_type: 'agent',
          agent_name: 'my-agent',
          metric_type: 'tokens',
          threshold: 1,
          period: 'day',
        },
      ]);
      mockGetConsumption.mockResolvedValue(5);
      await service.checkLimits('tenant-1', 'my-agent');
      await new Promise((r) => setTimeout(r, 50));
      expect(mockInsertLog).toHaveBeenCalledWith(
        expect.objectContaining({ agentName: 'my-agent', targetTag: null }),
      );
    });

    it('computes each target consumption once and checks the next target', async () => {
      mockGetActiveBlockRules.mockResolvedValue([
        { ...tagRule, id: 'a', threshold: 100 },
        { ...tagRule, id: 'b', threshold: 50 },
        { ...tagRule, id: 'c', tag_value: 'mobile-app', threshold: 1 },
      ]);
      mockGetTagConsumption.mockImplementation(async (_t: string, _n: string, value: string) =>
        value === 'website' ? 10 : 2,
      );
      const result = await service.checkLimits('tenant-1', 'k', {
        project: 'website',
      });
      expect(result?.ruleId).toBe('c');
      expect(mockGetTagConsumption).toHaveBeenCalledTimes(2);
    });
  });
});
