import { BadRequestException, Logger } from '@nestjs/common';
import {
  createDefaultWorkflow,
  createInferenceNode,
  createTierWorkflow,
  workflowTierIds,
  type WorkflowConditionNode,
  type WorkflowDefinition,
} from 'manifest-shared';
import { tierRef } from '../workflow-tier-sync';
import { NOW, rowOf, tierOf, workflowServiceOnMocks } from './workflow.service.helpers';

/** The workflow worked out from these tiers: one branch per tier, then the default route. */
const routedBy = (...ids: string[]): WorkflowDefinition =>
  createTierWorkflow(ids.map((id) => tierRef(tierOf(id))));

/** The same workflow, the branch of a tier checking another header. */
const retriggered = (
  definition: WorkflowDefinition,
  label: string,
  key: string,
  value: string,
) => ({
  ...definition,
  nodes: definition.nodes.map((node) =>
    node.type === 'condition'
      ? {
          ...node,
          rules: node.rules.map((rule) => (rule.label === label ? { ...rule, key, value } : rule)),
        }
      : node,
  ),
});

describe('WorkflowService and the custom tiers of a key', () => {
  let m: ReturnType<typeof workflowServiceOnMocks>;

  beforeEach(() => {
    jest.useFakeTimers().setSystemTime(new Date(NOW));
    m = workflowServiceOnMocks();
  });
  afterEach(() => jest.useRealTimers());

  describe('getState of a key that never saved a workflow', () => {
    // A workflow holds a limited number of steps. A key with more custom tiers than fit is
    // still served by its routing: the picture is short, and the log says by how many.
    it('says in the log when the workflow cannot hold every tier', async () => {
      const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
      const tiers = Array.from({ length: 60 }, (_, i) => tierOf(`tier-${i}`, { sort_order: i }));
      m.tierFind.mockResolvedValue(tiers);
      const state = await m.service.getState('agent-1', 'tenant-1');

      const placed = workflowTierIds(state.definition).length;
      expect(placed).toBeGreaterThan(0);
      expect(placed).toBeLessThan(60);
      expect(warn).toHaveBeenCalledWith(
        `Worked-out workflow of agent=agent-1 leaves out ${60 - placed} of 60 custom tiers`,
      );
      warn.mockRestore();
    });

    it('logs nothing when every tier has its branch', async () => {
      const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
      m.tierFind.mockResolvedValue([tierOf('premium')]);
      await m.service.getState('agent-1', 'tenant-1');
      expect(warn).not.toHaveBeenCalled();
      warn.mockRestore();
    });

    // Good test: the canvas of such a key shows what its routing does today: one branch per
    // custom tier that is switched on, in the order the tiers are checked.
    it('works the workflow out from the tiers that are switched on, in their order', async () => {
      m.tierFind.mockResolvedValue([
        tierOf('premium', { sort_order: 0 }),
        tierOf('paused', { sort_order: 1, enabled: false }),
        tierOf('batch', { sort_order: 2, header_key: 'x-job', header_value: 'nightly' }),
      ]);
      const state = await m.service.getState('agent-1', 'tenant-1');

      expect(m.tierFind).toHaveBeenCalledWith({
        where: { agent_id: 'agent-1' },
        order: { sort_order: 'ASC' },
      });
      expect(state).toMatchObject({ saved: false, issues: [], updated_at: null });
      const step = state.definition.nodes.find(
        (node): node is WorkflowConditionNode => node.type === 'condition',
      );
      expect(step?.rules).toEqual([
        expect.objectContaining({
          label: 'premium',
          source: 'header',
          key: 'x-manifest-tier',
          operator: 'equals',
          value: 'premium',
        }),
        expect.objectContaining({ label: 'batch', key: 'x-job', value: 'nightly' }),
      ]);
      const models = state.definition.nodes.filter((node) => node.type === 'inference');
      expect(models.map((node) => (node.type === 'inference' ? node.tier : ''))).toEqual([
        null,
        'premium',
        'batch',
      ]);
      // Nothing is written: the key is still served by its routing.
      expect(m.upsert).not.toHaveBeenCalled();
    });
  });

  describe('getState of a saved workflow', () => {
    // Good test: a tier deleted from under the workflow sends its requests to the default
    // route. The workflow must say which step, not look healthy.
    it('reports the model step whose custom tier is gone', async () => {
      m.findOne.mockResolvedValue(rowOf({ definition: routedBy('premium', 'batch') }));
      m.tierFind.mockResolvedValue([tierOf('premium')]);
      const state = await m.service.getState('agent-1', 'tenant-1');
      expect(m.tierFind).toHaveBeenCalledWith({ where: { agent_id: 'agent-1' } });
      expect(state.issues).toEqual([
        {
          nodeId: 'tier-2',
          port: null,
          code: 'missing_model',
          message: 'batch: this route no longer exists. Choose another one.',
        },
      ]);
    });

    it('reports nothing while every tier a step names is there', async () => {
      m.findOne.mockResolvedValue(rowOf({ definition: routedBy('premium') }));
      m.tierFind.mockResolvedValue([tierOf('premium'), tierOf('other')]);
      expect((await m.service.getState('agent-1', 'tenant-1')).issues).toEqual([]);
    });
  });

  describe('save', () => {
    it.each([
      ['Fast lane', 'Fast lane'],
      ['', 'Model'],
    ])(
      'refuses a model step labelled "%s" whose tier is not one of the key',
      async (label, name) => {
        const base = createDefaultWorkflow();
        const nodes = base.nodes.map((node) =>
          node.type === 'inference'
            ? { ...createInferenceNode('model', 'tier-of-another-key'), label }
            : node,
        );
        m.tierFind.mockResolvedValue([tierOf('premium')]);
        const failure = m.service.save('agent-1', 'tenant-1', { ...base, nodes });
        await expect(failure).rejects.toBeInstanceOf(BadRequestException);
        await expect(failure).rejects.toThrow(
          `${name}: this route no longer exists. Choose another one.`,
        );
        expect(m.upsert).not.toHaveBeenCalled();
        expect(m.tierUpdate).not.toHaveBeenCalled();
        expect(m.invalidateAgent).not.toHaveBeenCalled();
      },
    );

    it('writes no tier when the workflow says what the tiers already say', async () => {
      m.tierFind.mockResolvedValue([tierOf('premium'), tierOf('batch')]);
      await m.service.save('agent-1', 'tenant-1', routedBy('premium', 'batch'));
      expect(m.upsert).toHaveBeenCalledTimes(1);
      expect(m.tierUpdate).not.toHaveBeenCalled();
    });

    // Good test: once a workflow is saved, a tier routes requests when a model step uses it
    // and only then. The tier list, the deprecation notes and a later reset read the flag.
    it('switches on the tiers a model step uses, and off the ones none uses', async () => {
      m.tierFind.mockResolvedValue([
        tierOf('premium', { enabled: false }),
        tierOf('batch'),
        tierOf('unused'),
        tierOf('idle', { enabled: false }),
      ]);
      await m.service.save('agent-1', 'tenant-1', routedBy('premium', 'batch'));
      expect(m.tierUpdate.mock.calls).toEqual([
        [{ id: 'premium' }, { enabled: true, updated_at: NOW }],
        [{ id: 'unused' }, { enabled: false, updated_at: NOW }],
      ]);
      expect(m.upsert.mock.invocationCallOrder[0]).toBeLessThan(
        m.tierUpdate.mock.invocationCallOrder[0],
      );
    });

    it('gives a tier the header its branch checks', async () => {
      m.tierFind.mockResolvedValue([tierOf('premium'), tierOf('batch')]);
      const definition = retriggered(routedBy('premium', 'batch'), 'batch', 'x-job', 'nightly');
      await m.service.save('agent-1', 'tenant-1', definition);
      expect(m.tierUpdate.mock.calls).toEqual([
        [
          { id: 'batch' },
          { enabled: true, header_key: 'x-job', header_value: 'nightly', updated_at: NOW },
        ],
      ]);
    });

    it('leaves the header of a tier alone when another tier already has that pair', async () => {
      m.tierFind.mockResolvedValue([
        tierOf('premium'),
        tierOf('batch'),
        tierOf('spare', { header_key: 'x-job', header_value: 'nightly' }),
      ]);
      const definition = retriggered(routedBy('premium', 'batch'), 'batch', 'x-job', 'nightly');
      await m.service.save('agent-1', 'tenant-1', definition);
      // `spare` is not in the workflow: it is switched off, and `batch` keeps its header.
      expect(m.tierUpdate.mock.calls).toEqual([
        [{ id: 'spare' }, { enabled: false, updated_at: NOW }],
      ]);
    });

    it('leaves the header of a tier alone when its branch checks a header that carries a credential', async () => {
      m.tierFind.mockResolvedValue([tierOf('premium')]);
      const definition = retriggered(routedBy('premium'), 'premium', 'authorization', 'Bearer x');
      await m.service.save('agent-1', 'tenant-1', definition);
      expect(m.tierUpdate).not.toHaveBeenCalled();
    });

    it('keeps the cached routing and the answer back when a tier cannot be written', async () => {
      m.tierFind.mockResolvedValue([tierOf('unused')]);
      m.tierUpdate.mockRejectedValue(new Error('connection lost'));
      await expect(m.service.save('agent-1', 'tenant-1', createDefaultWorkflow())).rejects.toThrow(
        'connection lost',
      );
      expect(m.invalidateAgent).not.toHaveBeenCalled();
    });
  });

  describe('reset', () => {
    it('deletes the saved workflow of the key, inside its tenant, and drops its cached routing', async () => {
      m.tierFind.mockResolvedValue([tierOf('premium')]);
      const state = await m.service.reset('agent-1', 'tenant-1');
      expect(m.remove).toHaveBeenCalledWith({ agent_id: 'agent-1', tenant_id: 'tenant-1' });
      expect(m.invalidateAgent).toHaveBeenCalledWith('agent-1');
      // What comes back is what the routing of the key does again.
      expect(state).toEqual({
        saved: false,
        definition: routedBy('premium'),
        issues: [],
        updated_at: null,
      });
      expect(m.remove.mock.invocationCallOrder[0]).toBeLessThan(
        m.invalidateAgent.mock.invocationCallOrder[0],
      );
    });

    it('keeps the cached routing when the delete fails', async () => {
      m.remove.mockRejectedValue(new Error('connection lost'));
      await expect(m.service.reset('agent-1', 'tenant-1')).rejects.toThrow('connection lost');
      expect(m.invalidateAgent).not.toHaveBeenCalled();
    });
  });
});
