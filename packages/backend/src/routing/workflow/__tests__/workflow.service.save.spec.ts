import { BadRequestException } from '@nestjs/common';
import { createDefaultWorkflow, createMaskingWorkflow } from 'manifest-shared';
import { AgentWorkflow } from '../../../entities/agent-workflow.entity';
import {
  NOW,
  oneIssue,
  rowOf,
  twoIssues,
  workflowServiceOnMocks,
} from './workflow.service.helpers';

describe('WorkflowService.save', () => {
  let m: ReturnType<typeof workflowServiceOnMocks>;

  beforeEach(() => {
    jest.useFakeTimers().setSystemTime(new Date(NOW));
    m = workflowServiceOnMocks();
  });
  afterEach(() => jest.useRealTimers());

  it('creates the row of the key, switched off, and drops its cached routing', async () => {
    const state = await m.service.save('agent-1', 'tenant-1', createMaskingWorkflow());
    expect(state).toEqual({
      enabled: false,
      saved: true,
      definition: createMaskingWorkflow(),
      issues: [],
      updated_at: NOW,
    });
    expect(m.findOne).toHaveBeenCalledWith({
      where: { agent_id: 'agent-1', tenant_id: 'tenant-1' },
    });
    expect(m.saveRow).toHaveBeenCalledTimes(1);
    const row = m.saveRow.mock.calls[0][0];
    expect(row).toBeInstanceOf(AgentWorkflow);
    expect(row).toEqual({
      agent_id: 'agent-1',
      tenant_id: 'tenant-1',
      enabled: false,
      definition: createMaskingWorkflow(),
      created_at: NOW,
      updated_at: NOW,
    });
    expect(m.invalidateAgent).toHaveBeenCalledWith('agent-1');
    expect(m.saveRow.mock.invocationCallOrder[0]).toBeLessThan(
      m.invalidateAgent.mock.invocationCallOrder[0],
    );
  });

  it('updates the row a key already has, and keeps the day it was created', async () => {
    const existing = rowOf({ enabled: true, definition: createDefaultWorkflow() });
    m.findOne.mockResolvedValue(existing);
    const state = await m.service.save('agent-1', 'tenant-1', createMaskingWorkflow());
    expect(m.saveRow.mock.calls[0][0]).toBe(existing);
    expect(existing).toMatchObject({
      enabled: true,
      definition: createMaskingWorkflow(),
      created_at: '2026-01-01 00:00:00.000',
      updated_at: NOW,
    });
    expect(state).toMatchObject({ enabled: true, saved: true, updated_at: NOW });
  });

  it.each([
    ['on', false, true],
    ['off', true, false],
  ])('switches the workflow %s when asked to', async (_, was, enabled) => {
    m.findOne.mockResolvedValue(rowOf({ enabled: was }));
    const state = await m.service.save('agent-1', 'tenant-1', createMaskingWorkflow(), enabled);
    expect(state.enabled).toBe(enabled);
    expect(m.saveRow.mock.calls[0][0].enabled).toBe(enabled);
  });

  it('saves an unfinished draft while the workflow is off, and says what is left', async () => {
    const state = await m.service.save('agent-1', 'tenant-1', twoIssues, false);
    expect(state.enabled).toBe(false);
    expect(state.issues.map((issue) => issue.code)).toEqual([
      'missing_decision',
      'dangling_output',
    ]);
    expect(m.saveRow).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['one', oneIssue, 'If: choose which metadata to check.'],
    ['several', twoIssues, 'Decision: choose the decision model that answers (and 1 more).'],
  ])('refuses to switch on a workflow with %s thing(s) to fix', async (_, draft, problem) => {
    const failure = m.service.save('agent-1', 'tenant-1', draft, true);
    await expect(failure).rejects.toBeInstanceOf(BadRequestException);
    await expect(failure).rejects.toThrow(`Fix this before switching the workflow on: ${problem}`);
    expect(m.saveRow).not.toHaveBeenCalled();
    expect(m.invalidateAgent).not.toHaveBeenCalled();
  });

  it('refuses an unfinished draft on a workflow that is on: the one that runs is kept', async () => {
    const existing = rowOf({ enabled: true });
    m.findOne.mockResolvedValue(existing);
    await expect(m.service.save('agent-1', 'tenant-1', oneIssue)).rejects.toThrow(
      'Fix this before switching the workflow on',
    );
    expect(existing.definition).toEqual(createMaskingWorkflow());
    expect(m.saveRow).not.toHaveBeenCalled();
    expect(m.invalidateAgent).not.toHaveBeenCalled();
  });

  it('refuses a draft that is not a workflow before it reads the row', async () => {
    await expect(m.service.save('agent-1', 'tenant-1', 'nope', true)).rejects.toBeInstanceOf(
      BadRequestException,
    );
    expect(m.findOne).not.toHaveBeenCalled();
    expect(m.saveRow).not.toHaveBeenCalled();
  });

  it('keeps the cached routing when the write fails', async () => {
    m.saveRow.mockRejectedValue(new Error('connection lost'));
    await expect(m.service.save('agent-1', 'tenant-1', createMaskingWorkflow())).rejects.toThrow(
      'connection lost',
    );
    expect(m.invalidateAgent).not.toHaveBeenCalled();
  });
});
