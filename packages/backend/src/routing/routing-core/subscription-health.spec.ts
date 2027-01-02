import type { Repository } from 'typeorm';
import { TenantProvider } from '../../entities/tenant-provider.entity';
import {
  FAILED_STAMP_WINDOW_MS,
  FailedStampThrottle,
  listBrokenSubscriptions,
  markSubscriptionFailed,
} from './subscription-health';

/** A query builder whose chained calls are recorded and whose last call resolves `result`. */
function builder(result: unknown) {
  const qb: Record<string, jest.Mock> = {};
  for (const name of ['update', 'set', 'select', 'where', 'andWhere', 'orderBy', 'addOrderBy']) {
    qb[name] = jest.fn().mockReturnValue(qb);
  }
  qb['execute'] = jest.fn().mockResolvedValue(result);
  qb['getMany'] = jest.fn().mockResolvedValue(result);
  return qb;
}

const repoWith = (qb: Record<string, jest.Mock>) =>
  ({ createQueryBuilder: jest.fn().mockReturnValue(qb) }) as unknown as Repository<TenantProvider>;

describe('markSubscriptionFailed', () => {
  const failedAt = new Date('2027-01-02T10:00:00.000Z');

  it('stamps the tenant connection with when the refresh started', async () => {
    const qb = builder({ affected: 1 });

    await expect(
      markSubscriptionFailed(repoWith(qb), 'tenant-1', 'conn-1', failedAt),
    ).resolves.toBe(true);

    expect(qb['update']).toHaveBeenCalledWith(TenantProvider);
    expect(qb['set']).toHaveBeenCalledWith({ credentials_failed_at: '2027-01-02T10:00:00.000Z' });
    expect(qb['where']).toHaveBeenCalledWith('id = :id AND tenant_id = :tenantId', {
      id: 'conn-1',
      tenantId: 'tenant-1',
    });
    expect(qb['andWhere'].mock.calls).toEqual([
      [`auth_type = 'subscription'`],
      // A credential written since the refresh started wins over the failure.
      ['updated_at < :at', { at: '2027-01-02T10:00:00.000Z' }],
      // The first failure of a streak is kept.
      ['(credentials_failed_at IS NULL OR credentials_failed_at <= updated_at)'],
    ]);
    expect(qb['execute']).toHaveBeenCalledTimes(1);
  });

  it.each([{ affected: 0 }, {}])('answers false when nothing was stamped (%j)', async (result) => {
    const qb = builder(result);

    await expect(
      markSubscriptionFailed(repoWith(qb), 'tenant-1', 'conn-1', failedAt),
    ).resolves.toBe(false);
  });
});

describe('FailedStampThrottle', () => {
  it('lets a connection through once per window', () => {
    const throttle = new FailedStampThrottle();

    expect(throttle.shouldTry('conn-1', 1_000)).toBe(true);
    expect(throttle.shouldTry('conn-1', 1_000 + FAILED_STAMP_WINDOW_MS - 1)).toBe(false);
    expect(throttle.shouldTry('conn-2', 1_500)).toBe(true);
    expect(throttle.shouldTry('conn-1', 1_000 + FAILED_STAMP_WINDOW_MS)).toBe(true);
  });

  it('uses the current time by default', () => {
    const throttle = new FailedStampThrottle();

    expect(throttle.shouldTry('conn-1')).toBe(true);
    expect(throttle.shouldTry('conn-1')).toBe(false);
  });

  it('forgets the connection tried longest ago once it tracks too many', () => {
    const throttle = new FailedStampThrottle();
    for (let i = 0; i <= 1000; i++) throttle.shouldTry(`conn-${i}`, 1_000);

    // conn-0 was dropped to make room, so it is let through again; conn-1000 is still tracked.
    expect(throttle.shouldTry('conn-1000', 1_001)).toBe(false);
    expect(throttle.shouldTry('conn-0', 1_001)).toBe(true);
  });
});

describe('listBrokenSubscriptions', () => {
  it('reads the active subscription connections of the tenant that failed after their last credential write', async () => {
    const qb = builder([
      {
        id: 'conn-1',
        provider: 'openai',
        label: 'Default',
        credentials_failed_at: new Date('2027-01-01T08:00:00.000Z'),
      },
      {
        id: 'conn-2',
        provider: 'anthropic',
        label: 'Work',
        credentials_failed_at: '2027-01-02T09:30:00.000Z',
      },
    ]);

    await expect(listBrokenSubscriptions(repoWith(qb), 'tenant-1')).resolves.toEqual([
      { id: 'conn-1', provider: 'openai', label: 'Default', failed_at: '2027-01-01T08:00:00.000Z' },
      { id: 'conn-2', provider: 'anthropic', label: 'Work', failed_at: '2027-01-02T09:30:00.000Z' },
    ]);

    expect(qb['where']).toHaveBeenCalledWith('tp.tenant_id = :tenantId', { tenantId: 'tenant-1' });
    const conditions = qb['andWhere'].mock.calls.map((call) => call[0]);
    expect(conditions).toEqual([
      'tp.is_active = true',
      `tp.auth_type = 'subscription'`,
      'tp.credentials_failed_at IS NOT NULL AND tp.credentials_failed_at > tp.updated_at',
    ]);
    expect(qb['orderBy']).toHaveBeenCalledWith('tp.credentials_failed_at', 'ASC');
    expect(qb['addOrderBy']).toHaveBeenCalledWith('tp.id', 'ASC');
  });
});
