import { HttpException } from '@nestjs/common';
import { ManifestError } from '../../common/errors/manifest-error';
import { ServiceCallGate } from '../service-call-gate';

const CTX = { tenantId: 't1', userId: 'u1' };

describe('ServiceCallGate', () => {
  function setup() {
    const plans = { assertWithinRequestLimit: jest.fn().mockResolvedValue(undefined) };
    const config = { get: jest.fn().mockReturnValue('https://app.test') };
    return { plans, gate: new ServiceCallGate(plans as never, config as never) };
  }

  it('lets through an account that may route requests', async () => {
    const { gate, plans } = setup();
    await expect(gate.assertAllowed(CTX)).resolves.toBeUndefined();
    expect(plans.assertWithinRequestLimit).toHaveBeenCalledWith(CTX);
  });

  it('refuses an account over its plan with M204 (a 402) and where to subscribe', async () => {
    const { gate, plans } = setup();
    plans.assertWithinRequestLimit.mockRejectedValue(
      new HttpException({ statusCode: 402, code: 'PLAN_LIMIT_REQUESTS', limit: 0, used: 0 }, 402),
    );
    const error = (await gate
      .assertAllowed(CTX)
      .catch((thrown: unknown) => thrown)) as ManifestError;
    expect(error).toBeInstanceOf(ManifestError);
    expect(error.code).toBe('M204');
    expect(error.getStatus()).toBe(402);
    expect(error.getResponse()).toEqual(expect.stringContaining('M204'));
    expect(error.getResponse()).toEqual(
      expect.stringContaining('https://app.test/upgrade?reason=requests'),
    );
  });

  it('lets any other failure of the plan check through, as it is', async () => {
    const { gate, plans } = setup();
    const forbidden = new HttpException('Forbidden', 403);
    plans.assertWithinRequestLimit.mockRejectedValue(forbidden);
    await expect(gate.assertAllowed(CTX)).rejects.toBe(forbidden);
    const down = new Error('database down');
    plans.assertWithinRequestLimit.mockRejectedValue(down);
    await expect(gate.assertAllowed(CTX)).rejects.toBe(down);
  });
});
