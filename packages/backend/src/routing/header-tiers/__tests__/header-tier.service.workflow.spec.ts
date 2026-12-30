import { ConflictException } from '@nestjs/common';
import type { Repository } from 'typeorm';
import type { TierColor } from 'manifest-shared';
import { HeaderTierService } from '../header-tier.service';
import type { HeaderTier } from '../../../entities/header-tier.entity';
import type { RoutingCacheService } from '../../routing-core/routing-cache.service';
import type { ModelDiscoveryService } from '../../../model-discovery/model-discovery.service';
import type { WorkflowTierService } from '../../workflow/workflow-tier.service';

const validInput = (overrides: Partial<Parameters<HeaderTierService['create']>[2]> = {}) => ({
  name: 'Premium',
  header_key: 'x-tier',
  header_value: 'premium',
  badge_color: 'red' as TierColor,
  ...overrides,
});

const makeRepo = () => ({
  find: jest.fn().mockResolvedValue([]),
  findOne: jest.fn().mockResolvedValue(null),
  insert: jest.fn().mockResolvedValue(undefined),
  save: jest.fn().mockImplementation(async (row) => row),
  delete: jest.fn().mockResolvedValue(undefined),
});

// A key with a saved workflow is routed by its If steps: a tier that is created, changed or
// removed through the API takes its branch along, in the transaction that writes the tier.
describe('HeaderTierService and the saved workflow of the key', () => {
  let repo: ReturnType<typeof makeRepo>;
  /** The table of the tiers as the transaction reaches it. */
  let inTransaction: ReturnType<typeof makeRepo>;
  /** The saved workflow of the key: it follows the tiers, in the transaction of their write. */
  let workflowTiers: { apply: jest.Mock };
  let routingCache: { invalidateAgent: jest.Mock };
  let svc: HeaderTierService;

  beforeEach(() => {
    repo = makeRepo();
    inTransaction = makeRepo();
    workflowTiers = {
      apply: jest.fn((_agentId, _change, write) => write({ getRepository: () => inTransaction })),
    };
    routingCache = { invalidateAgent: jest.fn() };
    svc = new HeaderTierService(
      repo as unknown as Repository<HeaderTier>,
      routingCache as unknown as RoutingCacheService,
      {} as ModelDiscoveryService,
      workflowTiers as unknown as WorkflowTierService,
    );
  });

  const tierRow = (over: Partial<HeaderTier> = {}) =>
    ({
      id: 'h1',
      agent_id: 'agent-1',
      name: 'Premium',
      header_key: 'x-tier',
      header_value: 'premium',
      badge_color: 'red' as TierColor,
      enabled: true,
      ...over,
    }) as HeaderTier;
  const refOf = (row: HeaderTier) => ({
    id: row.id,
    name: row.name,
    header_key: row.header_key,
    header_value: row.header_value,
  });

  describe('create', () => {
    it('gives a new tier its branch, in the transaction that inserts it', async () => {
      const created = await svc.create('agent-1', 'tenant-1', validInput());
      expect(workflowTiers.apply).toHaveBeenCalledWith(
        'agent-1',
        { kind: 'add', tier: refOf(created) },
        expect.any(Function),
      );
      expect(inTransaction.insert).toHaveBeenCalledWith(created);
      expect(repo.insert).not.toHaveBeenCalled();
    });

    // Good test: a tier that says it routes requests and has no branch never would.
    it('creates nothing when the tier cannot be placed in the workflow', async () => {
      workflowTiers.apply.mockRejectedValue(new ConflictException('cannot be placed'));
      await expect(svc.create('agent-1', 'tenant-1', validInput())).rejects.toBeInstanceOf(
        ConflictException,
      );
      expect(inTransaction.insert).not.toHaveBeenCalled();
      expect(repo.insert).not.toHaveBeenCalled();
      expect(routingCache.invalidateAgent).not.toHaveBeenCalled();
    });

    it('only creates the row of a tier that is created switched off', async () => {
      const created = await svc.create('agent-1', 'tenant-1', validInput({ enabled: false }));
      expect(created.enabled).toBe(false);
      expect(workflowTiers.apply).not.toHaveBeenCalled();
      expect(repo.insert).toHaveBeenCalledWith(created);
      expect(routingCache.invalidateAgent).toHaveBeenCalledWith('agent-1');
    });

    it.each([['yes'], [1], [null]])('rejects enabled=%p', async (enabled) => {
      const input = validInput({ enabled: enabled as unknown as boolean });
      await expect(svc.create('agent-1', 'tenant-1', input)).rejects.toThrow(
        'enabled must be true or false',
      );
      expect(repo.find).not.toHaveBeenCalled();
    });
  });

  describe('update', () => {
    it.each([
      ['header_key', { header_key: 'x-band' }, { header_key: 'x-band', header_value: 'premium' }],
      ['header_value', { header_value: 'gold' }, { header_key: 'x-tier', header_value: 'gold' }],
    ])('moves the branch when %s changes', async (_, patch, trigger) => {
      const row = tierRow();
      repo.findOne.mockResolvedValue(row);
      repo.find.mockResolvedValue([row]);
      await svc.update('agent-1', 'h1', patch);
      expect(workflowTiers.apply).toHaveBeenCalledWith(
        'agent-1',
        { kind: 'trigger', tier: { id: 'h1', name: 'Premium', ...trigger } },
        expect.any(Function),
      );
      expect(inTransaction.save).toHaveBeenCalledWith(row);
      expect(repo.save).not.toHaveBeenCalled();
    });

    it.each([
      ['its name and its colour', { name: 'Gold', badge_color: 'blue' as TierColor }],
      ['the header it already has', { header_key: 'X-Tier', header_value: ' premium ' }],
    ])('leaves the workflow alone when a tier only changes %s', async (_, patch) => {
      const row = tierRow();
      repo.findOne.mockResolvedValue(row);
      repo.find.mockResolvedValue([row]);
      await svc.update('agent-1', 'h1', patch);
      expect(workflowTiers.apply).not.toHaveBeenCalled();
      expect(repo.save).toHaveBeenCalledWith(row);
    });
  });

  describe('setEnabled', () => {
    it('gives a tier that is switched on its branch', async () => {
      const row = tierRow({ enabled: false });
      repo.findOne.mockResolvedValue(row);
      await svc.setEnabled('agent-1', 'h1', true);
      expect(workflowTiers.apply).toHaveBeenCalledWith(
        'agent-1',
        { kind: 'add', tier: refOf(row) },
        expect.any(Function),
      );
    });

    it('leaves a tier switched off when it cannot be placed in the workflow', async () => {
      repo.findOne.mockResolvedValue(tierRow({ enabled: false }));
      workflowTiers.apply.mockRejectedValue(new ConflictException('cannot be placed'));
      await expect(svc.setEnabled('agent-1', 'h1', true)).rejects.toBeInstanceOf(ConflictException);
      expect(inTransaction.save).not.toHaveBeenCalled();
      expect(routingCache.invalidateAgent).not.toHaveBeenCalled();
    });

    it('takes the branch of a tier that is switched off', async () => {
      const row = tierRow();
      repo.findOne.mockResolvedValue(row);
      const result = await svc.setEnabled('agent-1', 'h1', false);
      expect(result.enabled).toBe(false);
      expect(workflowTiers.apply).toHaveBeenCalledWith(
        'agent-1',
        { kind: 'remove', tierId: 'h1' },
        expect.any(Function),
      );
      expect(inTransaction.save).toHaveBeenCalledWith(row);
    });
  });

  describe('delete', () => {
    it('takes the branch of a tier that is deleted, in the transaction that deletes it', async () => {
      repo.findOne.mockResolvedValue(tierRow());
      await svc.delete('agent-1', 'h1');
      expect(workflowTiers.apply).toHaveBeenCalledWith(
        'agent-1',
        { kind: 'remove', tierId: 'h1' },
        expect.any(Function),
      );
      expect(inTransaction.delete).toHaveBeenCalledWith({ id: 'h1' });
      expect(repo.delete).not.toHaveBeenCalled();
    });
  });
});
