import type { TenantProvider } from '../../../entities/tenant-provider.entity';
import { decryptWithAny } from '../../../common/utils/crypto.util';
import { ProviderService } from '../provider.service';

/** Connecting a provider only the model catalog knows. */
describe('ProviderService: providers without gateway code', () => {
  const originalSecret = process.env.BETTER_AUTH_SECRET;
  let rows: TenantProvider[];
  let address: string;

  beforeEach(() => {
    process.env.BETTER_AUTH_SECRET = 'a'.repeat(48);
    rows = [];
    address = 'https://api.acme.ai/v1';
  });

  afterAll(() => {
    if (originalSecret === undefined) delete process.env.BETTER_AUTH_SECRET;
    else process.env.BETTER_AUTH_SECRET = originalSecret;
  });

  function service(withCatalog = true) {
    const providerRepo = {
      find: jest.fn(async () => rows),
      findOne: jest.fn(async ({ where }: { where: { label: string } }) =>
        rows.find((r) => r.label === where.label),
      ),
      insert: jest.fn(async (row: TenantProvider) => void rows.push(row)),
      save: jest.fn(),
    };
    const empty = { find: jest.fn(async () => []) };
    const query = {
      where: () => query,
      andWhere: () => query,
      select: () => query,
      getRawMany: async () => [],
    };
    const agentRepo = { createQueryBuilder: () => query };
    const catalog = {
      compatibleEndpoint: (id: string) =>
        id === 'acme' ? { kind: 'openai', baseUrl: address } : null,
    };
    return new ProviderService(
      providerRepo as never,
      empty as never,
      empty as never,
      agentRepo as never,
      empty as never,
      {} as never,
      { invalidateAgent: jest.fn(), invalidateTenant: jest.fn() } as never,
      null,
      (withCatalog ? catalog : null) as never,
    );
  }

  const connect = (svc: ProviderService, key?: string, label?: string) =>
    svc.upsertProvider(null, 't1', 'acme', key, 'api_key', undefined, label);

  it('saves the address the catalog gives, and takes several keys', async () => {
    const svc = service();
    await connect(svc, 'acme-key-1');
    await connect(svc, 'acme-key-2', 'Work');
    expect(rows.map((r) => [r.provider, r.label, r.region])).toEqual([
      ['acme', 'Default', 'openai:https://api.acme.ai/v1'],
      ['acme', 'Work', 'openai:https://api.acme.ai/v1'],
    ]);
    const secret = [process.env.BETTER_AUTH_SECRET!];
    expect(decryptWithAny(rows[1]!.api_key_encrypted!, secret).plaintext).toBe('acme-key-2');
  });

  it('sends a saved key to the address it was given for, and a new key to the current one', async () => {
    const svc = service();
    await connect(svc, 'acme-key-1');
    address = 'https://api.acme.com/v1';
    await connect(svc);
    expect(rows[0]!.region).toBe('openai:https://api.acme.ai/v1');
    await connect(svc, 'acme-key-3');
    expect(rows[0]!.region).toBe('openai:https://api.acme.com/v1');
    // The catalog dropped the provider since: the connection stays as it is.
    await connect(service(false), 'acme-key-4');
    expect(rows[0]!.region).toBe('openai:https://api.acme.com/v1');
  });

  it('refuses a provider neither the gateway nor the catalog knows', async () => {
    const attempt = service().upsertProvider(null, 't1', 'nobody', 'key', 'api_key');
    await expect(attempt).rejects.toThrow('Unknown provider: nobody');
    const plan = service().upsertProvider(null, 't1', 'acme', 'key', 'subscription');
    await expect(plan).rejects.toThrow('Unknown provider: acme');
    expect(rows).toEqual([]);
  });
});
