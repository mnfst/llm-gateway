import { HttpException, HttpStatus } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import type { PlanService } from '../billing/plan.service';
import { PlaygroundPlanGate } from './playground-plan-gate';

describe('PlaygroundPlanGate', () => {
  const ctx = { tenantId: 'tenant-1', userId: 'user-1' };

  function build(assertWithinRequestLimit: jest.Mock) {
    const config = {
      get: jest.fn((key: string) =>
        key === 'app.betterAuthUrl' ? 'https://app.manifest.build' : undefined,
      ),
    };
    return new PlaygroundPlanGate(
      { assertWithinRequestLimit } as unknown as PlanService,
      config as unknown as ConfigService,
    );
  }

  it('lets the run go on when the plan has requests left', async () => {
    const assertWithinRequestLimit = jest.fn().mockResolvedValue(undefined);

    await expect(build(assertWithinRequestLimit).refusal(ctx)).resolves.toBeNull();
    expect(assertWithinRequestLimit).toHaveBeenCalledWith(ctx);
  });

  it('answers the M204 message with the upgrade link when the plan has none', async () => {
    const overLimit = new HttpException(
      { statusCode: 402, code: 'PLAN_LIMIT_REQUESTS', limit: 0, used: 0 },
      HttpStatus.PAYMENT_REQUIRED,
    );

    const message = await build(jest.fn().mockRejectedValue(overLimit)).refusal(ctx);

    expect(message).toContain('Manifest M204');
    expect(message).toContain('https://app.manifest.build/upgrade?reason=requests');
  });

  it('passes on any other failure', async () => {
    const broken = new Error('database is down');

    await expect(build(jest.fn().mockRejectedValue(broken)).refusal(ctx)).rejects.toBe(broken);
  });

  it('passes on an HTTP error that is not a plan refusal', async () => {
    const forbidden = new HttpException('Forbidden', HttpStatus.FORBIDDEN);

    await expect(build(jest.fn().mockRejectedValue(forbidden)).refusal(ctx)).rejects.toBe(
      forbidden,
    );
  });
});
