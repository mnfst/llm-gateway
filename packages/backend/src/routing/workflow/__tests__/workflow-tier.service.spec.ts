import { ConflictException } from '@nestjs/common';
import {
  createDefaultWorkflow,
  createInferenceNode,
  createTierWorkflow,
  workflowTierIds,
  workflowTierTriggers,
  type WorkflowConditionNode,
  type WorkflowDefinition,
  type WorkflowTierRef,
} from 'manifest-shared';
import type { Repository } from 'typeorm';
import { AgentWorkflow } from '../../../entities/agent-workflow.entity';
import { utcNow } from '../../../common/utils/postgres-sql';
import { TIER_NOT_PLACED, WorkflowTierService } from '../workflow-tier.service';
import { LOCK_SQL } from './workflow.service.helpers';

const tier = (id: string, over: Partial<WorkflowTierRef> = {}): WorkflowTierRef => ({
  id,
  name: id,
  header_key: 'x-manifest-tier',
  header_value: id,
  ...over,
});
/** A saved workflow that routes by these tiers: one branch each, then the default route. */
const routedBy = (...ids: string[]): WorkflowDefinition =>
  createTierWorkflow(ids.map((id) => tier(id)));
const rulesOf = (definition: WorkflowDefinition) =>
  definition.nodes.find((node): node is WorkflowConditionNode => node.type === 'condition')
    ?.rules ?? [];

describe('WorkflowTierService', () => {
  const findOne = jest.fn();
  const update = jest.fn();
  const lock = jest.fn();
  const write = jest.fn();
  const manager = { query: lock, getRepository: () => ({ findOne, update }) };
  const transaction = jest.fn((run: (m: typeof manager) => Promise<unknown>) => run(manager));
  const service = new WorkflowTierService({
    manager: { transaction },
  } as unknown as Repository<AgentWorkflow>);
  const saved = (definition: unknown) =>
    findOne.mockResolvedValue(
      Object.assign(new AgentWorkflow(), { agent_id: 'agent-1', definition }),
    );
  /** The definition the service wrote over the saved one. */
  const rewritten = (): WorkflowDefinition => update.mock.calls[0][1].definition;

  beforeEach(() => {
    jest.clearAllMocks();
    findOne.mockResolvedValue(null);
    write.mockResolvedValue('written');
  });

  describe('a key without a saved workflow', () => {
    it.each([
      ['add', { kind: 'add' as const, tier: tier('premium') }],
      ['trigger', { kind: 'trigger' as const, tier: tier('premium') }],
      ['remove', { kind: 'remove' as const, tierId: 'premium' }],
    ])('only writes the tier on "%s"', async (_, change) => {
      expect(await service.apply('agent-1', change, write)).toBe('written');
      expect(findOne).toHaveBeenCalledWith({ where: { agent_id: 'agent-1' } });
      expect(write).toHaveBeenCalledWith(manager);
      expect(update).not.toHaveBeenCalled();
    });

    // Good test: a save of the workflow and a change to a tier of the same key touch the
    // same two tables. They take the same lock, so one always sees what the other wrote.
    it('runs in one transaction, under the lock of the key', async () => {
      await service.apply('agent-1', { kind: 'remove', tierId: 'premium' }, write);
      expect(transaction).toHaveBeenCalledTimes(1);
      expect(lock).toHaveBeenCalledWith(LOCK_SQL, ['workflow:agent-1']);
      expect(lock.mock.invocationCallOrder[0]).toBeLessThan(findOne.mock.invocationCallOrder[0]);
    });
  });

  describe('a tier that starts routing requests', () => {
    it('gets its branch in the saved workflow, written before the tier', async () => {
      saved(routedBy('premium'));
      await service.apply('agent-1', { kind: 'add', tier: tier('batch') }, write);

      expect(update).toHaveBeenCalledTimes(1);
      expect(update.mock.calls[0][0]).toEqual({ agent_id: 'agent-1' });
      // Dated by the database in UTC, so an open canvas learns its copy is stale.
      expect(update.mock.calls[0][1].updated_at).toBe(utcNow);
      expect(workflowTierIds(rewritten())).toEqual(['premium', 'batch']);
      expect(workflowTierTriggers(rewritten()).get('batch')).toEqual({
        header_key: 'x-manifest-tier',
        header_value: 'batch',
      });
      expect(update.mock.invocationCallOrder[0]).toBeLessThan(write.mock.invocationCallOrder[0]);
    });

    it('is written without a change to a workflow that already uses it', async () => {
      saved(routedBy('premium'));
      await service.apply('agent-1', { kind: 'add', tier: tier('premium') }, write);
      expect(update).not.toHaveBeenCalled();
      expect(write).toHaveBeenCalledTimes(1);
    });

    // Good test: a tier that says it routes requests and has no branch would never get one.
    // The caller is told, and nothing is created or switched on.
    it.each([
      [
        'no model step uses the default route',
        {
          ...createDefaultWorkflow(),
          nodes: createDefaultWorkflow().nodes.map((node) =>
            node.type === 'inference' ? createInferenceNode('model', 'premium') : node,
          ),
        },
        tier('batch'),
      ],
      ['the saved steps cannot be read', { version: 99 }, tier('batch')],
      // 65 characters: more than a branch of an If step may check.
      [
        'its header could not be read back',
        routedBy('premium'),
        tier('batch', { header_key: 'x'.repeat(65) }),
      ],
      [
        'its branch would have something left to fix',
        routedBy('premium'),
        tier('batch', { header_key: '' }),
      ],
    ])('is refused with 409 when %s, and nothing is written', async (_, definition, added) => {
      saved(definition);
      const failure = service.apply('agent-1', { kind: 'add', tier: added }, write);
      await expect(failure).rejects.toBeInstanceOf(ConflictException);
      await expect(failure).rejects.toThrow(TIER_NOT_PLACED);
      expect(update).not.toHaveBeenCalled();
      expect(write).not.toHaveBeenCalled();
    });
  });

  describe('a tier whose header changes', () => {
    it('moves the branch that checks it', async () => {
      saved(routedBy('premium', 'batch'));
      const moved = tier('batch', { header_key: 'X-Job', header_value: 'nightly' });
      await service.apply('agent-1', { kind: 'trigger', tier: moved }, write);
      expect(rulesOf(rewritten()).map((rule) => `${rule.key}=${rule.value}`)).toEqual([
        'x-manifest-tier=premium',
        'x-job=nightly',
      ]);
      expect(write).toHaveBeenCalledTimes(1);
    });

    it('leaves the workflow and its date alone when no branch follows', async () => {
      // The branch already checks this header: the stored steps would not change.
      saved(routedBy('premium'));
      await service.apply('agent-1', { kind: 'trigger', tier: tier('premium') }, write);
      expect(update).not.toHaveBeenCalled();
      expect(write).toHaveBeenCalledTimes(1);
    });

    it.each([
      ['the saved steps cannot be read', { version: 99 }, tier('premium', { header_value: 'x' })],
      [
        'the new header could not be read back',
        routedBy('premium'),
        tier('premium', { header_key: 'x'.repeat(65) }),
      ],
    ])('still writes the tier when %s', async (_, definition, moved) => {
      saved(definition);
      await service.apply('agent-1', { kind: 'trigger', tier: moved }, write);
      expect(update).not.toHaveBeenCalled();
      expect(write).toHaveBeenCalledTimes(1);
    });
  });

  describe('a tier that stops routing requests', () => {
    it('loses its branch, and the other tiers keep theirs', async () => {
      saved(routedBy('premium', 'batch'));
      await service.apply('agent-1', { kind: 'remove', tierId: 'premium' }, write);
      expect(workflowTierIds(rewritten())).toEqual(['batch']);
      expect(rulesOf(rewritten()).map((rule) => rule.label)).toEqual(['batch']);
      expect(write).toHaveBeenCalledTimes(1);
    });

    it('leaves a workflow that does not use it alone', async () => {
      saved(routedBy('premium'));
      await service.apply('agent-1', { kind: 'remove', tierId: 'batch' }, write);
      expect(update).not.toHaveBeenCalled();
      expect(write).toHaveBeenCalledTimes(1);
    });
  });

  it('lets a failed tier write leave the transaction, which undoes the workflow change', async () => {
    saved(routedBy('premium'));
    write.mockRejectedValue(new Error('connection lost'));
    // The error leaves the transaction, which undoes the change to the workflow.
    await expect(
      service.apply('agent-1', { kind: 'remove', tierId: 'premium' }, write),
    ).rejects.toThrow('connection lost');
  });
});
