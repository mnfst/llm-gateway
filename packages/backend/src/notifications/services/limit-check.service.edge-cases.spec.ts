/**
 * Edge-case tests for LimitCheckService — complements limit-check.service.spec.ts.
 *
 * Covers:
 *   1. insertLog() failure leaving the dedup guard unset
 *   2. Graceful degradation when resolveUserEmail returns null
 *   3. Very large numeric consumption values (overflow / precision)
 *
 * Split out from limit-check.service.spec.ts to keep each file under the 300-line cap.
 */
import { LimitCheckService } from './limit-check.service';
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

const TENANT = 'tenant-1';
const AGENT = 'my-agent';

const BLOCK_RULE = {
  id: 'r1',
  tenant_id: TENANT,
  agent_name: AGENT,
  metric_type: 'tokens' as const,
  threshold: 50000,
  period: 'day' as const,
};

describe('LimitCheckService — edge cases', () => {
  let service: LimitCheckService;
  let mockGetActiveBlockRules: jest.Mock;
  let mockGetConsumption: jest.Mock;
  let mockSendThresholdAlert: jest.Mock;
  let mockGetFullConfig: jest.Mock;
  let mockHasAlreadySent: jest.Mock;
  let mockInsertLog: jest.Mock;
  let mockResolveRecipientEmail: jest.Mock;

  beforeEach(() => {
    mockGetActiveBlockRules = jest.fn().mockResolvedValue([BLOCK_RULE]);
    mockGetConsumption = jest.fn().mockResolvedValue(60000);

    const rulesService = {
      getActiveBlockRules: mockGetActiveBlockRules,
      getConsumption: mockGetConsumption,
    } as unknown as NotificationRulesService;

    mockSendThresholdAlert = jest.fn().mockResolvedValue(true);
    const emailService = {
      sendThresholdAlert: mockSendThresholdAlert,
    } as unknown as NotificationEmailService;

    mockGetFullConfig = jest.fn().mockResolvedValue(null);
    const emailProviderConfig = {
      getFullConfig: mockGetFullConfig,
    } as unknown as EmailProviderConfigService;

    const runtime = {
      getAuthBaseUrl: jest.fn().mockReturnValue('http://localhost:3001'),
    } as unknown as ManifestRuntimeService;

    mockHasAlreadySent = jest.fn().mockResolvedValue(false);
    mockInsertLog = jest.fn().mockResolvedValue(undefined);
    mockResolveRecipientEmail = jest.fn().mockResolvedValue(null);
    const notificationLog = {
      hasAlreadySent: mockHasAlreadySent,
      insertLog: mockInsertLog,
      resolveRecipientEmail: mockResolveRecipientEmail,
    } as unknown as NotificationLogService;

    service = new LimitCheckService(
      rulesService,
      emailService,
      emailProviderConfig,
      runtime,
      notificationLog,
      directConsumption(rulesService),
    );
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  /* ── 1. insertLog failure → dedup guard not updated ──────────── */

  describe('email notification on block — insertLog failure', () => {
    it('re-evaluates rule on next invocation if insertLog throws', async () => {
      // Silence the error logger so the test output stays clean.
      const loggerSpy = jest.spyOn(service['logger'], 'error').mockImplementation(() => undefined);

      mockResolveRecipientEmail.mockResolvedValue('test@example.com');

      // First call: insertLog fails.
      mockInsertLog.mockRejectedValueOnce(new Error('DB connection lost'));
      await service.checkLimits(TENANT, AGENT);
      await new Promise((r) => setTimeout(r, 50));

      // insertLog was attempted once and failed.
      expect(mockInsertLog).toHaveBeenCalledTimes(1);
      // Dedup guard was consulted once.
      expect(mockHasAlreadySent).toHaveBeenCalledTimes(1);
      // No alert email since insertLog throws before sendThresholdAlert.
      expect(mockSendThresholdAlert).not.toHaveBeenCalled();
      // Error was surfaced via the logger.
      expect(loggerSpy).toHaveBeenCalledWith(
        expect.stringContaining('Failed to send block notification for rule r1'),
      );

      // Second call: insertLog succeeds.
      mockInsertLog.mockResolvedValueOnce(undefined);
      mockHasAlreadySent.mockResolvedValueOnce(false);
      await service.checkLimits(TENANT, AGENT);
      await new Promise((r) => setTimeout(r, 50));

      // Both insertLog attempts were made (one fail, one succeed).
      expect(mockInsertLog).toHaveBeenCalledTimes(2);
      // Rule was re-evaluated: hasAlreadySent called twice total.
      expect(mockHasAlreadySent).toHaveBeenCalledTimes(2);
      // Second attempt makes it to the email send.
      expect(mockSendThresholdAlert).toHaveBeenCalledTimes(1);
    });
  });

  /* ── 2. Graceful degradation: config exists but email is null ── */

  describe('email notification on block — null email fallback', () => {
    it('skips email but still logs when notificationEmail is null and user has no email', async () => {
      // Provider config exists but provides no override.
      mockGetFullConfig.mockResolvedValue({
        provider: 'resend',
        apiKey: 'key',
        notificationEmail: null,
      });
      // User row exists but has no email either.
      mockResolveRecipientEmail.mockResolvedValue(null);

      const result = await service.checkLimits(TENANT, AGENT);
      await new Promise((r) => setTimeout(r, 50));

      // Rule still triggers the block.
      expect(result).not.toBeNull();

      // No email was sent — nothing to send to.
      expect(mockSendThresholdAlert).not.toHaveBeenCalled();

      // But the log row IS recorded so we don't retry every cron tick.
      expect(mockInsertLog).toHaveBeenCalledTimes(1);
      expect(mockInsertLog).toHaveBeenCalledWith(
        expect.objectContaining({
          ruleId: 'r1',
          actualValue: 60000,
          thresholdValue: 50000,
          metricType: 'tokens',
          agentName: AGENT,
        }),
      );

      // resolveUserEmail was invoked with the null override, exercising the
      // full fallback path inside notification-log.service.
      expect(mockResolveRecipientEmail).toHaveBeenCalledWith(TENANT, null);
    });
  });

  /* ── 3. Very large numeric consumption values ────────────────── */

  describe('numeric edge cases for consumption / threshold comparison', () => {
    it('does not trigger when consumption is just below threshold (boundary)', async () => {
      mockGetActiveBlockRules.mockResolvedValue([
        { ...BLOCK_RULE, threshold: Number.MAX_SAFE_INTEGER },
      ]);
      mockGetConsumption.mockResolvedValue(Number.MAX_SAFE_INTEGER - 1);

      const result = await service.checkLimits(TENANT, AGENT);
      await new Promise((r) => setTimeout(r, 50));

      expect(result).toBeNull();
      expect(mockSendThresholdAlert).not.toHaveBeenCalled();
      expect(mockInsertLog).not.toHaveBeenCalled();
    });
  });
});
