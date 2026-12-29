import type { CallHandler, ExecutionContext } from '@nestjs/common';
import { defer, lastValueFrom } from 'rxjs';
import { DashboardCappedPool } from '../../database/dashboard-capped-pool';
import { DashboardReadInterceptor } from './dashboard-read.interceptor';

describe('DashboardReadInterceptor', () => {
  const contextFor = (method: string) =>
    ({ switchToHttp: () => ({ getRequest: () => ({ method }) }) }) as unknown as ExecutionContext;

  it.each([
    ['GET', 1],
    ['POST', 2],
  ])('caps the connections a %s takes when its handler runs late', async (method, held) => {
    const pool = new DashboardCappedPool({ max: 2 });
    let connected = 0;
    jest
      .spyOn(Object.getPrototypeOf(DashboardCappedPool.prototype), 'connect')
      .mockImplementation(() => void connected++);
    const next: CallHandler = {
      handle: () =>
        defer(async () => {
          await Promise.resolve();
          pool.connect(() => undefined);
          pool.connect(() => undefined);
          return 'body';
        }),
    };

    const body = new DashboardReadInterceptor().intercept(contextFor(method), next);

    await expect(lastValueFrom(body)).resolves.toBe('body');
    expect(connected).toBe(held);
    jest.restoreAllMocks();
  });
});
