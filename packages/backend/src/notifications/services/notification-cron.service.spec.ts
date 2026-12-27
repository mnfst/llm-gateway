import { Test, TestingModule } from '@nestjs/testing';
import { toSqlTimestamp } from '../../common/utils/postgres-sql';
import { NotificationCronService } from './notification-cron.service';
import { NotificationRulesService } from './notification-rules.service';
import { NotificationEmailService } from './notification-email.service';
import { EmailProviderConfigService } from './email-provider-config.service';
import { NotificationLogService } from './notification-log.service';
import { ManifestRuntimeService } from '../../common/services/manifest-runtime.service';

const activeRule = {
  id: 'rule-1',
  tenant_id: 'tenant-1',
  agent_name: 'my-agent',
  metric_type: 'tokens' as const,
  threshold: 100000,
  period: 'day' as const,
};

describe('NotificationCronService', () => {
  let service: NotificationCronService;
  let mockGetAllActiveRules: jest.Mock;
  let mockGetConsumption: jest.Mock;
  let mockGetTagConsumption: jest.Mock;
  let mockSendThresholdAlert: jest.Mock;
  let mockHasAlreadySent: jest.Mock;
  let mockInsertLog: jest.Mock;
  let mockRecordFailedEmail: jest.Mock;
  let mockGetDueEmails: jest.Mock;
  let mockClaimDueEmail: jest.Mock;
  let mockGetRule: jest.Mock;
  let mockResolveRecipientEmail: jest.Mock;
  let mockGetFullConfig: jest.Mock;
  let mockRuntime: { getAuthBaseUrl: jest.Mock };

  beforeEach(async () => {
    mockGetAllActiveRules = jest.fn();
    mockGetConsumption = jest.fn();
    mockGetTagConsumption = jest.fn();
    mockSendThresholdAlert = jest.fn().mockResolvedValue(true);
    mockHasAlreadySent = jest.fn().mockResolvedValue(false);
    mockInsertLog = jest.fn().mockResolvedValue('log-1');
    mockRecordFailedEmail = jest.fn().mockResolvedValue(undefined);
    mockGetDueEmails = jest.fn();
    mockClaimDueEmail = jest.fn().mockResolvedValue(true);
    mockGetRule = jest.fn();
    mockResolveRecipientEmail = jest.fn().mockResolvedValue(null);
    mockGetFullConfig = jest.fn().mockResolvedValue(null);
    mockRuntime = {
      getAuthBaseUrl: jest.fn().mockReturnValue('http://localhost:3001'),
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        NotificationCronService,
        {
          provide: NotificationRulesService,
          useValue: {
            getAllActiveRules: mockGetAllActiveRules,
            getActiveRulesForTenant: jest.fn().mockResolvedValue([]),
            getConsumption: mockGetConsumption,
            getRule: mockGetRule,
            getTagConsumption: mockGetTagConsumption,
          },
        },
        {
          provide: NotificationEmailService,
          useValue: { sendThresholdAlert: mockSendThresholdAlert },
        },
        {
          provide: EmailProviderConfigService,
          useValue: { getFullConfig: mockGetFullConfig },
        },
        {
          provide: NotificationLogService,
          useValue: {
            hasAlreadySent: mockHasAlreadySent,
            insertLog: mockInsertLog,
            recordFailedEmail: mockRecordFailedEmail,
            getDueEmails: mockGetDueEmails,
            claimDueEmail: mockClaimDueEmail,
            resolveRecipientEmail: mockResolveRecipientEmail,
          },
        },
        { provide: ManifestRuntimeService, useValue: mockRuntime },
      ],
    }).compile();

    service = module.get(NotificationCronService);
  });

  it('returns 0 when no active rules', async () => {
    mockGetAllActiveRules.mockResolvedValue([]);
    const result = await service.checkThresholds();
    expect(result).toBe(0);
  });

  it('onModuleInit calls checkThresholds for startup catch-up', async () => {
    mockGetAllActiveRules.mockResolvedValue([]);
    const spy = jest.spyOn(service, 'checkThresholds');
    await service.onModuleInit();
    expect(spy).toHaveBeenCalled();
  });

  it('onModuleInit does not throw on error', async () => {
    mockGetAllActiveRules.mockRejectedValue(new Error('DB not ready'));
    await expect(service.onModuleInit()).resolves.not.toThrow();
  });

  it('onModuleInit logs startup catch-up count when triggers occur', async () => {
    mockGetAllActiveRules.mockResolvedValue([activeRule]);
    mockGetConsumption.mockResolvedValue(200000);
    mockResolveRecipientEmail.mockResolvedValue('user@test.com');

    const loggerSpy = jest.spyOn(service['logger'], 'log').mockImplementation();
    await service.onModuleInit();

    expect(loggerSpy).toHaveBeenCalledWith(
      expect.stringContaining('Startup catch-up: 1 notification(s) triggered'),
    );
    loggerSpy.mockRestore();
  });

  it('skips rule when consumption fetch fails', async () => {
    mockGetAllActiveRules.mockResolvedValue([activeRule]);
    mockGetConsumption.mockRejectedValue(new Error('DB timeout'));

    const loggerSpy = jest.spyOn(service['logger'], 'error').mockImplementation();
    const result = await service.checkThresholds();
    expect(result).toBe(0);
    expect(loggerSpy).toHaveBeenCalledWith(expect.stringContaining('Error fetching consumption'));
    loggerSpy.mockRestore();
  });

  it('skips rule when already notified for current period (dedup)', async () => {
    mockGetAllActiveRules.mockResolvedValue([activeRule]);
    mockGetConsumption.mockResolvedValue(200000);
    mockHasAlreadySent.mockResolvedValue(true);

    const result = await service.checkThresholds();
    expect(result).toBe(0);
  });

  it('does not trigger when consumption is below threshold', async () => {
    mockGetAllActiveRules.mockResolvedValue([activeRule]);
    mockGetConsumption.mockResolvedValue(50000);

    const result = await service.checkThresholds();
    expect(result).toBe(0);
    expect(mockSendThresholdAlert).not.toHaveBeenCalled();
  });

  it('triggers notification when consumption exceeds threshold', async () => {
    mockGetAllActiveRules.mockResolvedValue([activeRule]);
    mockGetConsumption.mockResolvedValue(150000);
    mockResolveRecipientEmail.mockResolvedValue('user@test.com');

    const result = await service.checkThresholds();
    expect(result).toBe(1);
    expect(mockInsertLog).toHaveBeenCalledWith(
      expect.objectContaining({
        ruleId: 'rule-1',
        actualValue: 150000,
        thresholdValue: 100000,
        metricType: 'tokens',
        agentName: 'my-agent',
      }),
    );
    expect(mockSendThresholdAlert).toHaveBeenCalledWith(
      'user@test.com',
      expect.objectContaining({
        target: { type: 'agent', agentName: 'my-agent' },
        metricType: 'tokens',
        threshold: 100000,
        actualValue: 150000,
        alertType: 'soft',
      }),
      undefined,
    );
  });

  it('alerts on a tag rule with the tag consumption, target_tag and the tag page', async () => {
    const tagRule = {
      ...activeRule,
      id: 'rule-tag',
      target_type: 'tag',
      agent_id: null,
      agent_name: null,
      tag_name: 'project',
      tag_value: 'mobile-app',
      metric_type: 'cost',
      threshold: 0.01,
      period: 'month',
    };
    mockGetAllActiveRules.mockResolvedValue([tagRule, { ...tagRule, id: 'rule-tag-2' }]);
    mockGetTagConsumption.mockResolvedValue(1.5);
    mockResolveRecipientEmail.mockResolvedValue('user@test.com');

    const result = await service.checkThresholds();
    expect(result).toBe(2);
    // Two rules on the same (tenant, target, period): one consumption query.
    expect(mockGetTagConsumption).toHaveBeenCalledTimes(1);
    expect(mockGetTagConsumption).toHaveBeenCalledWith(
      tagRule.tenant_id,
      'project',
      'mobile-app',
      'cost',
      expect.any(String),
      expect.any(String),
    );
    expect(mockGetConsumption).not.toHaveBeenCalled();
    expect(mockInsertLog).toHaveBeenCalledWith(
      expect.objectContaining({
        ruleId: 'rule-tag',
        agentName: null,
        targetTag: 'project: mobile-app',
      }),
    );
    expect(mockSendThresholdAlert).toHaveBeenCalledWith(
      'user@test.com',
      expect.objectContaining({
        target: { type: 'tag', tagName: 'project', tagValue: 'mobile-app' },
        targetUrl: 'http://localhost:3001/tags/project/mobile-app',
        alertType: 'soft',
      }),
      undefined,
    );
  });

  it('still records log when user email not found', async () => {
    mockGetAllActiveRules.mockResolvedValue([activeRule]);
    mockGetConsumption.mockResolvedValue(200000);
    mockResolveRecipientEmail.mockResolvedValue(null);

    const result = await service.checkThresholds();
    expect(result).toBe(1);
    expect(mockSendThresholdAlert).not.toHaveBeenCalled();
    expect(mockInsertLog).toHaveBeenCalled();
  });

  it('records log even when email send fails', async () => {
    mockGetAllActiveRules.mockResolvedValue([activeRule]);
    mockGetConsumption.mockResolvedValue(200000);
    mockResolveRecipientEmail.mockResolvedValue('user@test.com');
    mockSendThresholdAlert.mockResolvedValue(false);

    const result = await service.checkThresholds();
    expect(result).toBe(1);
    expect(mockInsertLog).toHaveBeenCalled();
  });

  it('handles multiple rules and counts only triggered ones', async () => {
    const rule2 = { ...activeRule, id: 'rule-2', threshold: 500000 };
    mockGetAllActiveRules.mockResolvedValue([activeRule, rule2]);
    mockGetConsumption.mockResolvedValueOnce(150000);
    mockResolveRecipientEmail.mockResolvedValue('user@test.com');

    const result = await service.checkThresholds();
    expect(result).toBe(1);
  });

  it('triggers notification for hourly period', async () => {
    const hourlyRule = { ...activeRule, id: 'rule-hour', period: 'hour' as const };
    mockGetAllActiveRules.mockResolvedValue([hourlyRule]);
    mockGetConsumption.mockResolvedValue(150000);
    mockResolveRecipientEmail.mockResolvedValue('user@test.com');

    const result = await service.checkThresholds();
    expect(result).toBe(1);
    expect(mockSendThresholdAlert).toHaveBeenCalled();
  });

  it('reads the hour that just ended for an hourly rule, and logs when it reset', async () => {
    jest.useFakeTimers({ doNotFake: ['nextTick', 'setImmediate'] });
    // A late run (startup catch-up): the window still stops at the top of the hour.
    jest.setSystemTime(new Date(2026, 2, 4, 14, 40, 5));
    const hourlyRule = { ...activeRule, id: 'rule-hour', period: 'hour' as const };
    mockGetAllActiveRules.mockResolvedValue([hourlyRule]);
    mockGetConsumption.mockResolvedValue(150000);

    try {
      await service.checkThresholds();
    } finally {
      jest.useRealTimers();
    }

    expect(mockGetConsumption).toHaveBeenCalledWith(
      hourlyRule.tenant_id,
      hourlyRule.agent_name,
      hourlyRule.metric_type,
      '2026-03-04 13:00:00',
      '2026-03-04 14:00:00',
    );
    expect(mockHasAlreadySent).toHaveBeenCalledWith('rule-hour', '2026-03-04 13:00:00');
    expect(mockInsertLog).toHaveBeenCalledWith(
      expect.objectContaining({
        periodStart: '2026-03-04 13:00:00',
        periodEnd: '2026-03-04 14:00:00',
        // sent_at stays UTC, as every existing row stores it.
        sentAt: toSqlTimestamp(new Date(2026, 2, 4, 14, 40, 5)),
      }),
    );
  });

  it('triggers notification for weekly period', async () => {
    const weeklyRule = { ...activeRule, id: 'rule-week', period: 'week' as const };
    mockGetAllActiveRules.mockResolvedValue([weeklyRule]);
    mockGetConsumption.mockResolvedValue(150000);
    mockResolveRecipientEmail.mockResolvedValue('user@test.com');

    const result = await service.checkThresholds();
    expect(result).toBe(1);
  });

  it('triggers notification for monthly period', async () => {
    const monthlyRule = { ...activeRule, id: 'rule-month', period: 'month' as const };
    mockGetAllActiveRules.mockResolvedValue([monthlyRule]);
    mockGetConsumption.mockResolvedValue(150000);
    mockResolveRecipientEmail.mockResolvedValue('user@test.com');

    const result = await service.checkThresholds();
    expect(result).toBe(1);
  });

  it('continues processing remaining rules when one throws', async () => {
    const rule2 = { ...activeRule, id: 'rule-2' };
    mockGetAllActiveRules.mockResolvedValue([activeRule, rule2]);
    mockGetConsumption.mockResolvedValueOnce(200000);
    mockResolveRecipientEmail.mockResolvedValue('user@test.com');

    mockHasAlreadySent.mockRejectedValueOnce(new Error('DB down')).mockResolvedValueOnce(false);

    const result = await service.checkThresholds();
    expect(result).toBe(1);
  });

  it('passes provider config notificationEmail to resolveRecipientEmail', async () => {
    const providerConfig = { notificationEmail: 'custom@test.com' };
    mockGetFullConfig.mockResolvedValue(providerConfig);
    mockGetAllActiveRules.mockResolvedValue([activeRule]);
    mockGetConsumption.mockResolvedValue(200000);
    mockResolveRecipientEmail.mockResolvedValue('custom@test.com');

    await service.checkThresholds();
    expect(mockResolveRecipientEmail).toHaveBeenCalledWith('tenant-1', 'custom@test.com');
  });

  it('plans a retry only when the email was not sent', async () => {
    mockGetAllActiveRules.mockResolvedValue([activeRule]);
    mockGetConsumption.mockResolvedValue(200000);
    mockResolveRecipientEmail.mockResolvedValue('user@test.com');

    await service.checkThresholds();
    expect(mockRecordFailedEmail).not.toHaveBeenCalled();

    mockSendThresholdAlert.mockResolvedValue(false);
    await service.checkThresholds();
    expect(mockRecordFailedEmail.mock.calls).toEqual([['log-1', 'rule-1']]);
  });

  it('warns when no email found for tenant', async () => {
    mockGetAllActiveRules.mockResolvedValue([activeRule]);
    mockGetConsumption.mockResolvedValue(200000);
    mockResolveRecipientEmail.mockResolvedValue(null);

    const loggerSpy = jest.spyOn(service['logger'], 'warn').mockImplementation();
    await service.checkThresholds();
    expect(loggerSpy).toHaveBeenCalledWith(expect.stringContaining('No email found for tenant'));
    loggerSpy.mockRestore();
  });

  describe('retryFailedEmails', () => {
    // At 14:20 an hourly alert is about 13:00 to 14:00, an hourly block about 14:00 to 15:00.
    const ENDED_HOUR = '2026-03-04 13:00:00';
    const CURRENT_HOUR = '2026-03-04 14:00:00';
    const rule = { ...activeRule, period: 'hour', action: 'notify', is_active: true };
    const due = (period_start: string, id = 'log-1') => ({ id, rule_id: 'rule-1', period_start });

    beforeEach(() => {
      jest.useFakeTimers({ now: new Date(2026, 2, 4, 14, 20, 0) });
      mockGetDueEmails.mockResolvedValue([due(ENDED_HOUR)]);
      mockGetRule.mockResolvedValue(rule);
      mockGetConsumption.mockResolvedValue(150000);
      mockResolveRecipientEmail.mockResolvedValue('user@test.com');
    });
    afterEach(() => jest.useRealTimers());

    it('sends an hourly alert again during the next hour', async () => {
      await service.retryFailedEmails();
      expect(mockClaimDueEmail).toHaveBeenCalledWith('log-1');
      expect(mockSendThresholdAlert).toHaveBeenCalledWith(
        'user@test.com',
        expect.objectContaining({ alertType: 'soft', actualValue: 150000, threshold: 100000 }),
        undefined,
      );
      expect(mockRecordFailedEmail).not.toHaveBeenCalled();
    });

    it('records another failure', async () => {
      mockSendThresholdAlert.mockResolvedValue(false);
      await service.retryFailedEmails();
      expect(mockRecordFailedEmail).toHaveBeenCalledWith('log-1', 'rule-1');
    });

    it.each(['block', 'both'])('says that a %s limit blocks requests now', async (action) => {
      mockGetRule.mockResolvedValue({ ...rule, action });
      mockGetDueEmails.mockResolvedValue([due(CURRENT_HOUR)]);
      await service.retryFailedEmails();
      expect(mockSendThresholdAlert).toHaveBeenCalledWith(
        'user@test.com',
        expect.objectContaining({ alertType: 'hard', periodResetDate: '2026-03-04 15:00:00' }),
        undefined,
      );
    });

    it.each([
      ['the rule is gone', undefined, ENDED_HOUR],
      ['its hour is over', rule, '2026-03-04 12:00:00'],
      ['the block has cleared', { ...rule, action: 'block' }, ENDED_HOUR],
      ['the rule changed period', { ...rule, period: 'day' }, ENDED_HOUR],
    ])('drops the email when %s', async (_case, current, periodStart) => {
      mockGetRule.mockResolvedValue(current);
      mockGetDueEmails.mockResolvedValue([due(periodStart)]);
      await service.retryFailedEmails();
      expect(mockClaimDueEmail).toHaveBeenCalledWith('log-1');
      expect(mockSendThresholdAlert).not.toHaveBeenCalled();
    });

    it.each([
      ['the rule is paused', () => mockGetRule.mockResolvedValue({ ...rule, is_active: false })],
      ['the usage is under the limit', () => mockGetConsumption.mockResolvedValue(99999)],
      ['nobody can receive it', () => mockResolveRecipientEmail.mockResolvedValue(null)],
    ])('keeps the email for later while %s', async (_case, given) => {
      given();
      await service.retryFailedEmails();
      expect(mockClaimDueEmail).not.toHaveBeenCalled();
      expect(mockSendThresholdAlert).not.toHaveBeenCalled();
    });

    it('sends nothing when another replica claimed the email', async () => {
      mockClaimDueEmail.mockResolvedValue(false);
      await service.retryFailedEmails();
      expect(mockSendThresholdAlert).not.toHaveBeenCalled();
    });

    it('goes on with the next email when one fails', async () => {
      const error = jest.spyOn(service['logger'], 'error').mockImplementation();
      mockGetDueEmails.mockResolvedValue([due(ENDED_HOUR), due(ENDED_HOUR, 'log-2')]);
      mockGetConsumption.mockRejectedValueOnce(new Error('DB timeout'));
      await service.retryFailedEmails();
      expect(error).toHaveBeenCalledWith(expect.stringContaining('DB timeout'));
      expect(mockClaimDueEmail.mock.calls).toEqual([['log-2']]);
    });
  });
});
