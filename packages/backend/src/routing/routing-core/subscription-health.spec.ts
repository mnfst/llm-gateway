import type { Repository } from 'typeorm';
import { TenantProvider } from '../../entities/tenant-provider.entity';
import { listBrokenSubscriptions, markSubscriptionFailed } from './subscription-health';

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
  it('stamps the tenant connection, only when it is not already marked as failing', async () => {
    const qb = builder({ affected: 1 });
    const now = new Date('2027-01-02T10:00:00.000Z');

    await markSubscriptionFailed(repoWith(qb), 'tenant-1', 'conn-1', now);

    expect(qb['update']).toHaveBeenCalledWith(TenantProvider);
    expect(qb['set']).toHaveBeenCalledWith({ credentials_failed_at: '2027-01-02T10:00:00.000Z' });
    expect(qb['where']).toHaveBeenCalledWith('id = :id AND tenant_id = :tenantId', {
      id: 'conn-1',
      tenantId: 'tenant-1',
    });
    const conditions = qb['andWhere'].mock.calls.map((call) => call[0]);
    expect(conditions).toContain(`auth_type = 'subscription'`);
    expect(conditions).toContain(
      '(credentials_failed_at IS NULL OR credentials_failed_at <= updated_at)',
    );
    expect(qb['execute']).toHaveBeenCalledTimes(1);
  });

  it('uses the current time by default', async () => {
    const qb = builder({ affected: 1 });
    const before = Date.now();

    await markSubscriptionFailed(repoWith(qb), 'tenant-1', 'conn-1');

    const stamped = Date.parse(qb['set'].mock.calls[0][0].credentials_failed_at);
    expect(stamped).toBeGreaterThanOrEqual(before);
    expect(stamped).toBeLessThanOrEqual(Date.now());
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
  });
});
