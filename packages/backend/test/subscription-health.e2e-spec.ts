/**
 * Real-Postgres e2e for the subscription health helpers.
 *
 * "Broken" is a comparison between two timestamps written by different code
 * paths (`credentials_failed_at` by the proxy, `updated_at` by every
 * credential write), so only a real database proves that a failed refresh
 * shows up, that a later credential write clears it, and that a connection
 * which fails on every request is written once.
 */
import { DataSource } from 'typeorm';
import { TenantProvider } from '../src/entities/tenant-provider.entity';
import {
  listBrokenSubscriptions,
  markSubscriptionFailed,
} from '../src/routing/routing-core/subscription-health';

const TENANT = 'subhealth-tenant-1';
const OTHER_TENANT = 'subhealth-tenant-2';

describe('subscription health — real Postgres (e2e)', () => {
  let ds: DataSource;

  const seed = async (over: {
    tenant?: string;
    provider?: string;
    label?: string;
    authType?: string;
    active?: boolean;
    updatedAt?: string;
  }): Promise<string> => {
    const rows = await ds.query(
      `INSERT INTO tenant_providers
         (id, tenant_id, provider, auth_type, label, is_active, updated_at)
       VALUES (gen_random_uuid(), $1, $2, $3, $4, $5, $6)
       RETURNING id`,
      [
        over.tenant ?? TENANT,
        over.provider ?? 'openai',
        over.authType ?? 'subscription',
        over.label ?? 'Default',
        over.active ?? true,
        over.updatedAt ?? '2027-01-01T00:00:00.000Z',
      ],
    );
    return rows[0].id;
  };

  const repo = () => ds.getRepository(TenantProvider);
  const broken = async (tenant = TENANT) =>
    (await listBrokenSubscriptions(repo(), tenant)).map((c) => c.id);

  beforeAll(async () => {
    ds = new DataSource({
      type: 'postgres',
      url:
        process.env['DATABASE_URL'] ?? 'postgresql://myuser:mypassword@localhost:5432/mydatabase',
      entities: ['src/entities/!(*.spec).ts'],
      migrations: ['src/database/migrations/!(*.spec).ts'],
      synchronize: false,
      dropSchema: true,
      logging: false,
    });
    await ds.initialize();
    await ds.runMigrations({ transaction: 'each' });
    for (const tenant of [TENANT, OTHER_TENANT]) {
      await ds.query(`INSERT INTO tenants (id, name, is_active) VALUES ($1,$1,true)`, [tenant]);
    }
  }, 120_000);

  afterAll(async () => {
    if (ds?.isInitialized) await ds.destroy();
  });

  beforeEach(async () => {
    await ds.query(`DELETE FROM tenant_providers WHERE tenant_id IN ($1, $2)`, [
      TENANT,
      OTHER_TENANT,
    ]);
  });

  it('lists a connection once its sign-in failed, with when it failed', async () => {
    const id = await seed({ label: 'Work' });
    expect(await broken()).toEqual([]);

    await markSubscriptionFailed(repo(), TENANT, id, new Date('2027-01-02T10:00:00.000Z'));

    expect(await listBrokenSubscriptions(repo(), TENANT)).toEqual([
      { id, provider: 'openai', label: 'Work', failed_at: '2027-01-02T10:00:00.000Z' },
    ]);
  });

  it('keeps the first failure while the connection keeps failing', async () => {
    const id = await seed({});
    await markSubscriptionFailed(repo(), TENANT, id, new Date('2027-01-02T10:00:00.000Z'));
    await markSubscriptionFailed(repo(), TENANT, id, new Date('2027-01-02T11:00:00.000Z'));

    const [connection] = await listBrokenSubscriptions(repo(), TENANT);
    expect(connection.failed_at).toBe('2027-01-02T10:00:00.000Z');
  });

  it('forgets the failure when the credential is written again, and sees the next one', async () => {
    const id = await seed({});
    await markSubscriptionFailed(repo(), TENANT, id, new Date('2027-01-02T10:00:00.000Z'));

    // A refresh that works, or a new sign-in: both move updated_at forward.
    await ds.query(`UPDATE tenant_providers SET updated_at = $2 WHERE id = $1`, [
      id,
      '2027-01-02T12:00:00.000Z',
    ]);
    expect(await broken()).toEqual([]);

    await markSubscriptionFailed(repo(), TENANT, id, new Date('2027-01-02T13:00:00.000Z'));
    const [connection] = await listBrokenSubscriptions(repo(), TENANT);
    expect(connection.failed_at).toBe('2027-01-02T13:00:00.000Z');
  });

  // The refresh started at 11:00 and failed, but the credential was written at
  // 12:00 (another request refreshed it, or someone signed in): it is not broken.
  it('does not stamp a connection whose credential was written after the refresh started', async () => {
    const id = await seed({ updatedAt: '2027-01-02T12:00:00.000Z' });

    const stamped = await markSubscriptionFailed(
      repo(),
      TENANT,
      id,
      new Date('2027-01-02T11:00:00.000Z'),
    );

    expect(stamped).toBe(false);
    expect(await broken()).toEqual([]);
  });

  it('says whether it stamped: once for a streak of failures', async () => {
    const id = await seed({});
    const first = await markSubscriptionFailed(
      repo(),
      TENANT,
      id,
      new Date('2027-01-02T10:00:00Z'),
    );
    const second = await markSubscriptionFailed(
      repo(),
      TENANT,
      id,
      new Date('2027-01-02T10:05:00Z'),
    );

    expect([first, second]).toEqual([true, false]);
  });

  it('leaves out disconnected connections and never stamps an API key connection', async () => {
    const disconnected = await seed({ label: 'Old', active: false });
    const apiKey = await seed({ provider: 'anthropic', authType: 'api_key' });
    const at = new Date('2027-01-02T10:00:00.000Z');
    await markSubscriptionFailed(repo(), TENANT, disconnected, at);
    await markSubscriptionFailed(repo(), TENANT, apiKey, at);

    expect(await broken()).toEqual([]);
    const rows = await ds.query(
      `SELECT credentials_failed_at FROM tenant_providers WHERE id = $1`,
      [apiKey],
    );
    expect(rows[0].credentials_failed_at).toBeNull();
  });

  it('only touches and lists the connections of the tenant it is given', async () => {
    const mine = await seed({});
    const theirs = await seed({ tenant: OTHER_TENANT });
    const at = new Date('2027-01-02T10:00:00.000Z');

    // The wrong tenant for this id: nothing is stamped.
    await markSubscriptionFailed(repo(), TENANT, theirs, at);
    expect(await broken(OTHER_TENANT)).toEqual([]);

    await markSubscriptionFailed(repo(), TENANT, mine, at);
    expect(await broken()).toEqual([mine]);
    expect(await broken(OTHER_TENANT)).toEqual([]);
  });

  it('orders the connections by how long they have been failing', async () => {
    const recent = await seed({ label: 'Recent' });
    const old = await seed({ label: 'Old', provider: 'anthropic' });
    await markSubscriptionFailed(repo(), TENANT, recent, new Date('2027-01-02T11:00:00.000Z'));
    await markSubscriptionFailed(repo(), TENANT, old, new Date('2027-01-02T09:00:00.000Z'));

    expect(await broken()).toEqual([old, recent]);
  });
});
