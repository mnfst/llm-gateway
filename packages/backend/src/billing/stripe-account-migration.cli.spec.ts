const initialize = jest.fn();
const destroy = jest.fn();
const dsQuery = jest.fn();
const DataSourceMock = jest.fn().mockImplementation(() => ({
  initialize,
  destroy,
  query: dsQuery,
}));
jest.mock('typeorm', () => ({ DataSource: DataSourceMock }));

import { main, resolveDatabaseUrl } from './stripe-account-migration.cli';

function fakeDb(planRows: unknown[][]) {
  const query = jest.fn();
  for (const rows of planRows) query.mockResolvedValueOnce(rows);
  const close = jest.fn().mockResolvedValue(undefined);
  return { query, close, connect: async () => ({ query, close }) as never };
}

const PAID = [
  {
    id: 's1',
    referenceId: 'u1',
    email: 'a@example.com',
    stripeCustomerId: 'cus_a',
    status: 'active',
    plan: 'pro',
    periodEnd: '2099-01-01',
  },
];

describe('stripe-account-migration CLI', () => {
  beforeEach(() => jest.clearAllMocks());

  it('prefers MIGRATION_DATABASE_URL and fails without any URL', () => {
    expect(resolveDatabaseUrl({ MIGRATION_DATABASE_URL: ' m ', DATABASE_URL: 'd' })).toBe('m');
    expect(resolveDatabaseUrl({ DATABASE_URL: 'd' })).toBe('d');
    expect(() => resolveDatabaseUrl({})).toThrow('Set MIGRATION_DATABASE_URL or DATABASE_URL');
  });

  it('prints the preview, writes nothing and closes the connection', async () => {
    const db = fakeDb([PAID, [{ n: 1 }], [{ n: 2 }]]);
    const log = jest.fn();
    await main({ env: { DATABASE_URL: 'postgres://x' }, logger: { log }, connect: db.connect });

    expect(db.query).toHaveBeenCalledTimes(3);
    expect(db.query.mock.calls.every(([sql]) => /^\s*SELECT/.test(sql))).toBe(true);
    expect(log).toHaveBeenCalledWith('Stripe account migration (preview, nothing is written)');
    expect(log).toHaveBeenCalledWith('  - a@example.com cus_a (pro, active): Pro until 2099-01-01');
    expect(db.close).toHaveBeenCalled();
  });

  it('connects through TypeORM by default and closes the connection', async () => {
    dsQuery
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([{ n: 0 }])
      .mockResolvedValueOnce([{ n: 0 }]);

    await main({ env: { DATABASE_URL: 'postgres://x' }, logger: { log: jest.fn() } });

    expect(DataSourceMock).toHaveBeenCalledWith({
      type: 'postgres',
      url: 'postgres://x',
      extra: { max: 1 },
    });
    expect(initialize).toHaveBeenCalled();
    expect(dsQuery).toHaveBeenCalledTimes(3);
    expect(destroy).toHaveBeenCalled();
  });

  it('falls back to process env and console', async () => {
    const db = fakeDb([[], [{ n: 0 }], [{ n: 0 }]]);
    const logSpy = jest.spyOn(console, 'log').mockImplementation(() => undefined);
    const prev = process.env['DATABASE_URL'];
    process.env['DATABASE_URL'] = 'postgres://env';
    try {
      await main({ connect: db.connect });
      expect(logSpy).toHaveBeenCalledWith('Stripe account migration (preview, nothing is written)');
    } finally {
      if (prev === undefined) delete process.env['DATABASE_URL'];
      else process.env['DATABASE_URL'] = prev;
      logSpy.mockRestore();
    }
  });

  it('closes the connection when a query fails', async () => {
    const db = fakeDb([]);
    db.query.mockRejectedValueOnce(new Error('boom'));
    await expect(
      main({
        env: { DATABASE_URL: 'postgres://x' },
        logger: { log: jest.fn() },
        connect: db.connect,
      }),
    ).rejects.toThrow('boom');
    expect(db.close).toHaveBeenCalled();
  });
});
