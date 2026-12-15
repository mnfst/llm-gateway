import { ProviderService } from '../provider.service';
import { TenantProvider } from '../../../entities/tenant-provider.entity';
import { TierAssignment } from '../../../entities/tier-assignment.entity';
import { SpecificityAssignment } from '../../../entities/specificity-assignment.entity';
import { Agent } from '../../../entities/agent.entity';
import { HeaderTier } from '../../../entities/header-tier.entity';
import type { Repository } from 'typeorm';
import type { RoutingCacheService } from '../routing-cache.service';
import type { ModelPricingCacheService } from '../../../model-prices/model-pricing-cache.service';
import { encrypt, getEncryptionSecret } from '../../../common/utils/crypto.util';

jest.mock('../../qwen-region', () => {
  const actual = jest.requireActual('../../qwen-region');
  return { ...actual, detectQwenRegion: jest.fn() };
});

const { detectQwenRegion } = jest.requireMock('../../qwen-region') as {
  detectQwenRegion: jest.Mock;
};

const makeRepo = () => ({
  find: jest.fn().mockResolvedValue([]),
  findOne: jest.fn().mockResolvedValue(null),
  save: jest.fn().mockImplementation(async (rows) => rows),
  remove: jest.fn().mockResolvedValue(undefined),
  manager: { transaction: jest.fn() },
  createQueryBuilder: jest.fn().mockReturnValue({
    leftJoin: jest.fn().mockReturnThis(),
    where: jest.fn().mockReturnThis(),
    andWhere: jest.fn().mockReturnThis(),
    select: jest.fn().mockReturnThis(),
    getRawMany: jest.fn().mockResolvedValue([{ id: 'agent-1' }]),
  }),
});

describe('ProviderService — Qwen region resolution', () => {
  let svc: ProviderService;
  let originalSecret: string | undefined;

  beforeEach(() => {
    originalSecret = process.env.BETTER_AUTH_SECRET;
    process.env.BETTER_AUTH_SECRET = 'a'.repeat(48);
    detectQwenRegion.mockReset();
    svc = new ProviderService(
      makeRepo() as unknown as Repository<TenantProvider>,
      makeRepo() as unknown as Repository<TierAssignment>,
      makeRepo() as unknown as Repository<SpecificityAssignment>,
      makeRepo() as unknown as Repository<Agent>,
      makeRepo() as unknown as Repository<HeaderTier>,
      { getByModel: jest.fn() } as unknown as ModelPricingCacheService,
      {
        invalidateAgent: jest.fn(),
        invalidateTenant: jest.fn(),
      } as unknown as RoutingCacheService,
    );
  });

  afterEach(() => {
    if (originalSecret === undefined) delete process.env.BETTER_AUTH_SECRET;
    else process.env.BETTER_AUTH_SECRET = originalSecret;
  });

  const resolve = (
    region: string | undefined,
    apiKey: string | undefined,
    existing: Partial<TenantProvider> | null = null,
  ): Promise<string | null> =>
    (
      svc as unknown as {
        resolveProviderRegion: (
          p: string,
          a: string,
          r: string | undefined,
          k: string | undefined,
          e: TenantProvider | null,
        ) => Promise<string | null>;
      }
    ).resolveProviderRegion('qwen', 'api_key', region, apiKey, existing as TenantProvider | null);

  it('detects the region from a supplied api key when no region is requested', async () => {
    detectQwenRegion.mockResolvedValue('singapore');
    expect(await resolve(undefined, 'sk-xxx')).toBe('singapore');
  });

  it('keeps an existing resolved region when neither region nor key is given', async () => {
    expect(await resolve(undefined, undefined, { region: 'us' })).toBe('us');
    expect(
      await resolve(undefined, undefined, {
        region: 'https://workspace-123.eu-central-1.maas.aliyuncs.com/compatible-mode',
      }),
    ).toBe('https://workspace-123.eu-central-1.maas.aliyuncs.com/compatible-mode');
    expect(await resolve(undefined, undefined, null)).toBeNull();
  });

  it('rejects an invalid requested region', async () => {
    await expect(resolve('mars', undefined)).rejects.toThrow('Qwen region must be one of');
  });

  it('returns a concrete requested region unchanged', async () => {
    expect(await resolve('singapore', undefined)).toBe('singapore');
  });

  it('normalizes a valid Alibaba Model Studio base URL', async () => {
    await expect(
      resolve('https://workspace-123.eu-central-1.maas.aliyuncs.com/compatible-mode/v1', undefined),
    ).resolves.toBe('https://workspace-123.eu-central-1.maas.aliyuncs.com/compatible-mode');
  });

  it('auto-detects using a decrypted stored key', async () => {
    detectQwenRegion.mockResolvedValue('beijing');
    const encrypted = encrypt('stored-key', getEncryptionSecret());
    expect(await resolve('auto', undefined, { api_key_encrypted: encrypted })).toBe('beijing');
  });

  it('auto-detect falls back to the existing region when the stored key cannot be decrypted', async () => {
    expect(await resolve('auto', undefined, { region: 'us', api_key_encrypted: 'garbage' })).toBe(
      'us',
    );
  });

  it('throws when auto-detection yields no region', async () => {
    detectQwenRegion.mockResolvedValue(null);
    await expect(resolve('auto', 'sk-xxx')).rejects.toThrow('Could not auto-detect');
  });
});

describe('ProviderService — Vertex region resolution', () => {
  let svc: ProviderService;
  let providerRepo: ReturnType<typeof makeRepo>;

  beforeEach(() => {
    providerRepo = makeRepo();
    svc = new ProviderService(
      providerRepo as unknown as Repository<TenantProvider>,
      makeRepo() as unknown as Repository<TierAssignment>,
      makeRepo() as unknown as Repository<SpecificityAssignment>,
      makeRepo() as unknown as Repository<Agent>,
      makeRepo() as unknown as Repository<HeaderTier>,
      { getByModel: jest.fn() } as unknown as ModelPricingCacheService,
      {
        invalidateAgent: jest.fn(),
        invalidateTenant: jest.fn(),
      } as unknown as RoutingCacheService,
    );
  });

  const resolve = (
    region: string | undefined,
    existing: Partial<TenantProvider> | null = null,
    provider = 'vertex',
  ): Promise<string | null> =>
    (
      svc as unknown as {
        resolveProviderRegion: (
          p: string,
          a: string,
          r: string | undefined,
          k: string | undefined,
          e: TenantProvider | null,
        ) => Promise<string | null>;
      }
    ).resolveProviderRegion(
      provider,
      'api_key',
      region,
      'vertex-key',
      existing as TenantProvider | null,
    );

  it('stores a requested project/location region', async () => {
    expect(await resolve('my-project/us-central1')).toBe('my-project/us-central1');
    expect(await resolve(' my-project/global ')).toBe('my-project/global');
  });

  it('rejects a region that is not project/location', async () => {
    await expect(resolve('us-central1')).rejects.toThrow(
      'Google Vertex AI region must be project/location',
    );
  });

  it('keeps the stored region when the request does not set one', async () => {
    expect(await resolve(undefined, { region: 'my-project/europe-west4' })).toBe(
      'my-project/europe-west4',
    );
  });

  it('uses express mode when no valid region is requested or stored', async () => {
    expect(await resolve(undefined)).toBeNull();
    expect(await resolve(undefined, { region: 'garbage' })).toBeNull();
  });

  it('treats provider aliases such as google-vertex as Vertex', async () => {
    expect(await resolve('my-project/us-central1', null, 'google-vertex')).toBe(
      'my-project/us-central1',
    );
    expect(await resolve(undefined, { region: 'my-project/global' }, 'vertex-ai')).toBe(
      'my-project/global',
    );
  });

  it('keeps the region of the same-key row when that key reconnects under a new label', async () => {
    const originalSecret = process.env.BETTER_AUTH_SECRET;
    process.env.BETTER_AUTH_SECRET = 'a'.repeat(48);
    try {
      const sameKey = {
        id: 'p-same',
        provider: 'vertex',
        auth_type: 'api_key',
        label: 'Default',
        api_key_encrypted: encrypt('vertex-key', getEncryptionSecret()),
        region: 'my-project/europe-west4',
        is_active: true,
        priority: 0,
      } as unknown as TenantProvider;
      providerRepo.find.mockResolvedValue([sameKey]);
      jest
        .spyOn(
          svc as unknown as { afterProviderChange: () => Promise<void> },
          'afterProviderChange',
        )
        .mockResolvedValue(undefined);

      const { provider, isNew } = await svc.upsertProvider(
        'agent-1',
        'tenant-1',
        'vertex',
        'vertex-key',
        'api_key',
        undefined,
        'Key 2',
      );

      expect(isNew).toBe(false);
      expect(provider.id).toBe('p-same');
      expect(provider.region).toBe('my-project/europe-west4');
    } finally {
      if (originalSecret === undefined) delete process.env.BETTER_AUTH_SECRET;
      else process.env.BETTER_AUTH_SECRET = originalSecret;
    }
  });
});
