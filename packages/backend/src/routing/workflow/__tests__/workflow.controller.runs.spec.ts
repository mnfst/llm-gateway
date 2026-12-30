import { NotFoundException } from '@nestjs/common';
import type { ServiceCallGate } from '../../../guardrails/service-call-gate';
import type { ResolveAgentService } from '../../routing-core/resolve-agent.service';
import type { WorkflowRuntimeService } from '../../proxy/workflow-runtime.service';
import { WorkflowController } from '../workflow.controller';
import type { WorkflowRunService } from '../workflow-run.service';
import type { WorkflowService } from '../workflow.service';

const ctx = { tenantId: 'tenant-1', userId: 'user-1' };
const agent = { id: 'agent-1', tenant_id: 'tenant-1', name: 'demo' };

describe('WorkflowController: the runs of a workflow', () => {
  const list = jest.fn();
  const findByRequest = jest.fn();
  const resolve = jest.fn();
  const controller = new WorkflowController(
    {} as WorkflowService,
    { list, findByRequest } as unknown as WorkflowRunService,
    {} as WorkflowRuntimeService,
    { resolve } as unknown as ResolveAgentService,
    {} as ServiceCallGate,
  );

  beforeEach(() => {
    jest.resetAllMocks();
    resolve.mockResolvedValue(agent);
  });

  describe('GET workflow/runs', () => {
    it.each([
      ['no limit', undefined, undefined],
      ['a limit', '5', 5],
    ])('lists the runs of the key with %s', async (_, limit, expected) => {
      list.mockResolvedValue([{ id: 'run-1' }]);
      expect(await controller.runs(ctx, 'demo', limit)).toEqual([{ id: 'run-1' }]);
      expect(resolve).toHaveBeenCalledWith('tenant-1', 'demo');
      expect(list).toHaveBeenCalledWith('agent-1', expected);
    });

    it('leaves a limit that is not a number to the service, which uses its default', async () => {
      await controller.runs(ctx, 'demo', 'many');
      expect(list.mock.calls[0][1]).toBeNaN();
    });

    it('lists nothing for a key the tenant does not have', async () => {
      resolve.mockRejectedValue(new NotFoundException('Key "other" not found'));
      await expect(controller.runs(ctx, 'other')).rejects.toThrow(NotFoundException);
      expect(list).not.toHaveBeenCalled();
    });
  });

  describe('GET workflow-runs/by-request', () => {
    it('reads the run of a request inside the tenant of the caller', async () => {
      const run = { id: 'run-1', request_id: 'req-1' };
      findByRequest.mockResolvedValue(run);
      expect(await controller.runOfRequest(ctx, 'req-1')).toEqual({ run });
      expect(findByRequest).toHaveBeenCalledWith('tenant-1', 'req-1');
    });

    it('answers no run when no workflow ran for the request', async () => {
      findByRequest.mockResolvedValue(null);
      expect(await controller.runOfRequest(ctx, 'req-2')).toEqual({ run: null });
    });

    it('answers no run, without a query, for an account that has no tenant yet', async () => {
      const noTenant = { tenantId: null, userId: 'user-1' };
      expect(await controller.runOfRequest(noTenant, 'req-1')).toEqual({ run: null });
      expect(findByRequest).not.toHaveBeenCalled();
    });
  });
});
