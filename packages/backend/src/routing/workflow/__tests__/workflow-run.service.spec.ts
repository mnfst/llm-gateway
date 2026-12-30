import { Logger } from '@nestjs/common';
import type { WorkflowRunResult } from 'manifest-shared';
import type { Repository } from 'typeorm';
import type { WorkflowRun } from '../../../entities/workflow-run.entity';
import {
  WORKFLOW_RUNS_KEPT,
  WORKFLOW_RUNS_LIST_DEFAULT,
  WORKFLOW_RUNS_LIST_MAX,
  WorkflowRunService,
} from '../workflow-run.service';

const result = { outcome: 'model', steps: [], masked: 2 } as unknown as WorkflowRunResult;
const stored = { id: 'run-1', request_id: 'req-1', result, created_at: '2026-01-02T03:04:05.006Z' };

describe('WorkflowRunService', () => {
  const insert = jest.fn();
  const find = jest.fn();
  const remove = jest.fn();
  const query = {
    select: jest.fn(),
    addSelect: jest.fn(),
    where: jest.fn(),
    andWhere: jest.fn(),
    orderBy: jest.fn(),
    limit: jest.fn(),
    getRawMany: jest.fn(),
    getRawOne: jest.fn(),
  };
  const createQueryBuilder = jest.fn();
  const service = new WorkflowRunService({
    insert,
    find,
    delete: remove,
    createQueryBuilder,
  } as unknown as Repository<WorkflowRun>);
  let warn: jest.SpyInstance;

  beforeEach(() => {
    jest.resetAllMocks();
    for (const step of [query.select, query.addSelect, query.where, query.andWhere]) {
      step.mockReturnValue(query);
    }
    query.orderBy.mockReturnValue(query);
    query.limit.mockReturnValue(query);
    createQueryBuilder.mockReturnValue(query);
    find.mockResolvedValue([]);
    warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
  });
  afterEach(() => jest.restoreAllMocks());

  describe('record', () => {
    it('stores the run under its tenant, agent and request, dated now in UTC', async () => {
      jest.useFakeTimers().setSystemTime(new Date('2026-03-04T05:06:07.008Z'));
      try {
        await service.record('tenant-1', 'agent-1', 'req-1', result);
      } finally {
        jest.useRealTimers();
      }
      expect(insert).toHaveBeenCalledTimes(1);
      expect(insert).toHaveBeenCalledWith({
        id: expect.stringMatching(/^[0-9a-f-]{36}$/),
        tenant_id: 'tenant-1',
        agent_id: 'agent-1',
        request_id: 'req-1',
        result,
        created_at: '2026-03-04T05:06:07.008Z',
      });
    });

    it('stores a run without a request (a null id), each under its own id', async () => {
      await service.record('tenant-1', 'agent-1', undefined, result);
      await service.record('tenant-1', 'agent-1', null, result);
      const [first, second] = insert.mock.calls.map(([row]) => row);
      expect(first.request_id).toBeNull();
      expect(second.request_id).toBeNull();
      expect(first.id).not.toBe(second.id);
    });

    it('deletes the runs of this agent beyond the newest ones it keeps', async () => {
      find.mockResolvedValue([{ id: 'old-1' }, { id: 'old-2' }]);
      await service.record('tenant-1', 'agent-1', 'req-1', result);
      expect(find).toHaveBeenCalledWith({
        select: { id: true },
        where: { agent_id: 'agent-1' },
        order: { created_at: 'DESC' },
        skip: WORKFLOW_RUNS_KEPT,
        take: WORKFLOW_RUNS_LIST_MAX,
      });
      expect(remove).toHaveBeenCalledWith(['old-1', 'old-2']);
      expect(insert.mock.invocationCallOrder[0]).toBeLessThan(find.mock.invocationCallOrder[0]);
    });

    it('deletes nothing while the agent has fewer runs than it keeps', async () => {
      await service.record('tenant-1', 'agent-1', 'req-1', result);
      expect(remove).not.toHaveBeenCalled();
      expect(warn).not.toHaveBeenCalled();
    });

    it('never fails the request when the write fails, and does not prune', async () => {
      insert.mockRejectedValue(new Error('connection lost'));
      await expect(service.record('tenant-1', 'agent-1', 'req-1', result)).resolves.toBeUndefined();
      expect(find).not.toHaveBeenCalled();
      expect(warn).toHaveBeenCalledWith(
        'Failed to record workflow run for agent=agent-1: Error: connection lost',
      );
    });

    it('never fails the request when pruning fails: the run stays recorded', async () => {
      find.mockResolvedValue([{ id: 'old-1' }]);
      remove.mockRejectedValue(new Error('deadlock'));
      await expect(service.record('tenant-1', 'agent-1', 'req-1', result)).resolves.toBeUndefined();
      expect(insert).toHaveBeenCalledTimes(1);
      expect(warn).toHaveBeenCalledWith(expect.stringContaining('agent=agent-1: Error: deadlock'));
    });
  });

  describe('list', () => {
    it('answers the newest runs of one agent, with their date labelled UTC', async () => {
      query.getRawMany.mockResolvedValue([stored]);
      expect(await service.list('agent-1')).toEqual([stored]);
      expect(createQueryBuilder).toHaveBeenCalledWith('run');
      expect(query.where).toHaveBeenCalledWith('run.agent_id = :agentId', { agentId: 'agent-1' });
      expect(query.orderBy).toHaveBeenCalledWith('run.created_at', 'DESC');
      expect(query.select).toHaveBeenCalledWith('run.id', 'id');
      expect(query.addSelect.mock.calls).toEqual([
        ['run.request_id', 'request_id'],
        ['run.result', 'result'],
        [`to_char(run.created_at, 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')`, 'created_at'],
      ]);
    });

    it.each([
      ['no limit', undefined, WORKFLOW_RUNS_LIST_DEFAULT],
      ['a limit that is not a number', Number.NaN, WORKFLOW_RUNS_LIST_DEFAULT],
      ['a limit of zero', 0, WORKFLOW_RUNS_LIST_DEFAULT],
      ['a negative limit', -3, WORKFLOW_RUNS_LIST_DEFAULT],
      ['a limit below one', 0.9, WORKFLOW_RUNS_LIST_DEFAULT],
      ['an infinite limit', Number.POSITIVE_INFINITY, WORKFLOW_RUNS_LIST_DEFAULT],
      ['a limit with decimals', 7.9, 7],
      ['the largest limit', WORKFLOW_RUNS_LIST_MAX, WORKFLOW_RUNS_LIST_MAX],
      ['a limit above the largest', 5000, WORKFLOW_RUNS_LIST_MAX],
    ])('with %s, reads %s → %s rows', async (_, limit, take) => {
      query.getRawMany.mockResolvedValue([]);
      await service.list('agent-1', limit);
      expect(query.limit).toHaveBeenCalledWith(take);
    });
  });

  describe('findByRequest', () => {
    it('reads the run of a request inside the tenant only', async () => {
      query.getRawOne.mockResolvedValue(stored);
      expect(await service.findByRequest('tenant-1', 'req-1')).toEqual(stored);
      expect(query.where).toHaveBeenCalledWith('run.tenant_id = :tenantId', {
        tenantId: 'tenant-1',
      });
      expect(query.andWhere).toHaveBeenCalledWith('run.request_id = :requestId', {
        requestId: 'req-1',
      });
      expect(query.limit).toHaveBeenCalledWith(1);
    });

    it('answers null when no workflow ran for the request', async () => {
      query.getRawOne.mockResolvedValue(undefined);
      expect(await service.findByRequest('tenant-1', 'req-2')).toBeNull();
    });
  });
});
