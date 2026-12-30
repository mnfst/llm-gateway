import { BadRequestException } from '@nestjs/common';
import {
  createDefaultWorkflow,
  createGuardNode,
  type WorkflowDefinition,
  type WorkflowGuardNode,
} from 'manifest-shared';
import type { Repository } from 'typeorm';
import type { AgentWorkflow } from '../../../entities/agent-workflow.entity';
import type { GuardrailsService } from '../../../guardrails/guardrails.service';
import type { ModelDiscoveryService } from '../../../model-discovery/model-discovery.service';
import type { RoutingCacheService } from '../../routing-core/routing-cache.service';
import { WorkflowService } from '../workflow.service';

const withGuard = (over: Partial<WorkflowGuardNode>): WorkflowDefinition => {
  const base = createDefaultWorkflow();
  const guard = { ...createGuardNode('g'), ...over, outputs: { next: 'model' } };
  const nodes = base.nodes.map((node) =>
    node.type === 'start' ? { ...node, outputs: { next: 'g' } } : node,
  );
  return { ...base, nodes: [...nodes, guard] };
};
const ref = {
  id: 'conn-1',
  provider: 'llama_guard' as const,
  timeoutMs: 5000,
  onError: 'block' as const,
};

describe('WorkflowService.prepare with connected guardrails', () => {
  const list = jest.fn();
  const getModelsForAgent = jest.fn();
  const service = new WorkflowService(
    {} as Repository<AgentWorkflow>,
    { addInvalidationListener: jest.fn() } as unknown as RoutingCacheService,
    { getModelsForAgent } as unknown as ModelDiscoveryService,
    { list } as unknown as GuardrailsService,
  );
  const prepare = (raw: unknown) => service.prepare('agent-1', 'tenant-1', raw);

  beforeEach(() => jest.resetAllMocks());

  it('does not read the connections when no step names one', async () => {
    const definition = await prepare(withGuard({ guardrail: null }));
    expect(definition.nodes).toHaveLength(createDefaultWorkflow().nodes.length + 1);
    expect(list).not.toHaveBeenCalled();
  });

  it('stamps the provider the connection really has, and keeps the rest of the step', async () => {
    list.mockResolvedValue([
      { id: 'conn-0', provider: 'lakera_guard' },
      { id: 'conn-1', provider: 'presidio' },
    ]);
    const definition = await prepare(withGuard({ guardrail: ref }));
    expect(list).toHaveBeenCalledWith('tenant-1');
    expect(definition.nodes.find((node) => node.id === 'g')).toMatchObject({
      label: 'Mask personal data',
      guardrail: { ...ref, provider: 'presidio' },
    });
    expect(getModelsForAgent).not.toHaveBeenCalled();
  });

  it.each([
    ['Safety', 'Safety'],
    ['', 'Guardrail'],
  ])('refuses a step labelled "%s" whose connection is gone', async (label, name) => {
    list.mockResolvedValue([{ id: 'other', provider: 'llama_guard' }]);
    const failure = prepare(withGuard({ label, guardrail: ref }));
    await expect(failure).rejects.toBeInstanceOf(BadRequestException);
    await expect(failure).rejects.toThrow(
      `${name}: this guardrail is no longer connected. Choose another one.`,
    );
  });
});

describe('WorkflowService.getState with connected guardrails', () => {
  const list = jest.fn();
  const findOne = jest.fn();
  const service = new WorkflowService(
    { findOne } as unknown as Repository<AgentWorkflow>,
    { addInvalidationListener: jest.fn() } as unknown as RoutingCacheService,
    {} as ModelDiscoveryService,
    { list } as unknown as GuardrailsService,
  );
  const stored = (definition: WorkflowDefinition) =>
    findOne.mockResolvedValue({ enabled: true, definition, updated_at: '2026-12-30 10:00:00' });

  const gone = (issue: { message: string }) => issue.message.includes('no longer connected');

  beforeEach(() => jest.resetAllMocks());

  // Good test: a connection deleted from under a saved workflow stops every request; the
  // workflow must say which step, not look healthy.
  it('reports the step whose guardrail is no longer connected', async () => {
    stored(withGuard({ guardrail: ref, message: 'Stopped.' }));
    list.mockResolvedValue([{ id: 'other', provider: 'presidio' }]);
    const state = await service.getState('agent-1', 'tenant-1');
    expect(list).toHaveBeenCalledWith('tenant-1');
    expect(state.issues.filter(gone)).toEqual([
      {
        nodeId: 'g',
        port: null,
        code: 'missing_guardrail',
        message: 'Mask personal data: this guardrail is no longer connected. Choose another one.',
      },
    ]);
  });

  it('reports nothing when the connection is there, and reads none for steps without one', async () => {
    stored(withGuard({ guardrail: ref, message: 'Stopped.' }));
    list.mockResolvedValue([{ id: 'conn-1', provider: 'presidio' }]);
    expect((await service.getState('agent-1', 'tenant-1')).issues.filter(gone)).toEqual([]);

    list.mockClear();
    stored(createDefaultWorkflow());
    expect((await service.getState('agent-1', 'tenant-1')).issues).toEqual([]);
    expect(list).not.toHaveBeenCalled();
  });
});
