import { BadRequestException, ConflictException } from '@nestjs/common';
import { createDefaultWorkflow } from 'manifest-shared';
import { WORKFLOW_CHANGED } from '../workflow.service';
import {
  NOW,
  masking,
  oneIssue,
  rowOf,
  twoIssues,
  workflowServiceOnMocks,
} from './workflow.service.helpers';

/** What the row carries in the API: its stored `updated_at`, read as UTC. */
const LOADED = '2026-01-02T03:04:05.006Z';

describe('WorkflowService.save', () => {
  let m: ReturnType<typeof workflowServiceOnMocks>;
  /** The values of the upsert, by the column or the guard they fill. */
  const written = () => {
    const [agentId, tenantId, enabled, definition, at, guarded, loadedAt] = m.upsert.mock
      .calls[0][1] as [string, string, boolean, string, string, boolean, string | null];
    return {
      agentId,
      tenantId,
      enabled,
      definition: JSON.parse(definition),
      at,
      guarded,
      loadedAt,
    };
  };

  beforeEach(() => {
    jest.useFakeTimers().setSystemTime(new Date(NOW));
    m = workflowServiceOnMocks();
  });
  afterEach(() => jest.useRealTimers());

  it('writes the row of the key, switched off, and drops its cached routing', async () => {
    const state = await m.service.save('agent-1', 'tenant-1', masking());
    expect(state).toEqual({
      enabled: false,
      saved: true,
      definition: masking(),
      issues: [],
      updated_at: NOW,
    });
    expect(m.findOne).toHaveBeenCalledWith({
      where: { agent_id: 'agent-1', tenant_id: 'tenant-1' },
    });
    expect(m.upsert).toHaveBeenCalledTimes(1);
    expect(written()).toEqual({
      agentId: 'agent-1',
      tenantId: 'tenant-1',
      enabled: false,
      definition: masking(),
      at: NOW,
      guarded: false,
      loadedAt: null,
    });
    expect(m.invalidateAgent).toHaveBeenCalledWith('agent-1');
    expect(m.upsert.mock.invocationCallOrder[0]).toBeLessThan(
      m.invalidateAgent.mock.invocationCallOrder[0],
    );
  });

  it('writes in one statement, so two first saves of a key never meet on its primary key', async () => {
    await m.service.save('agent-1', 'tenant-1', masking());
    const sql = (m.upsert.mock.calls[0][0] as string).replace(/\s+/g, ' ');
    expect(sql).toContain('INSERT INTO "agent_workflows"');
    expect(sql).toContain('ON CONFLICT ("agent_id") DO UPDATE SET');
    // An update keeps the day the row was created, and never crosses tenants.
    expect(sql).not.toMatch(/SET[^;]*"created_at" = EXCLUDED/);
    expect(sql).toContain('WHERE "agent_workflows"."tenant_id" = EXCLUDED."tenant_id"');
    expect(sql).toContain(
      `AND (NOT $6::boolean OR date_trunc('milliseconds', "agent_workflows"."updated_at") = $7::timestamp)`,
    );
  });

  it('keeps the switch of a key that already has a workflow where it is', async () => {
    m.findOne.mockResolvedValue(rowOf({ enabled: true, definition: createDefaultWorkflow() }));
    const state = await m.service.save('agent-1', 'tenant-1', masking());
    expect(written()).toMatchObject({ enabled: true, definition: masking() });
    expect(state).toMatchObject({ enabled: true, saved: true, updated_at: NOW });
  });

  it.each([
    ['on', false, true],
    ['off', true, false],
  ])('switches the workflow %s when asked to', async (_, was, enabled) => {
    m.findOne.mockResolvedValue(rowOf({ enabled: was }));
    const state = await m.service.save('agent-1', 'tenant-1', masking(), enabled);
    expect(state.enabled).toBe(enabled);
    expect(written().enabled).toBe(enabled);
  });

  it('saves an unfinished draft while the workflow is off, and says what is left', async () => {
    const state = await m.service.save('agent-1', 'tenant-1', twoIssues, false);
    expect(state.enabled).toBe(false);
    expect(state.issues.map((issue) => issue.code)).toEqual([
      'missing_decision',
      'dangling_output',
    ]);
    expect(m.upsert).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['one', oneIssue, 'If: choose which metadata to check.'],
    ['several', twoIssues, 'Decision: choose the decision model that answers (and 1 more).'],
  ])('refuses to switch on a workflow with %s thing(s) to fix', async (_, draft, problem) => {
    const failure = m.service.save('agent-1', 'tenant-1', draft, true);
    await expect(failure).rejects.toBeInstanceOf(BadRequestException);
    await expect(failure).rejects.toThrow(`Fix this before switching the workflow on: ${problem}`);
    expect(m.upsert).not.toHaveBeenCalled();
    expect(m.invalidateAgent).not.toHaveBeenCalled();
  });

  it('refuses an unfinished draft on a workflow that is on: the one that runs is kept', async () => {
    m.findOne.mockResolvedValue(rowOf({ enabled: true }));
    await expect(m.service.save('agent-1', 'tenant-1', oneIssue)).rejects.toThrow(
      'Fix this before switching the workflow on',
    );
    expect(m.upsert).not.toHaveBeenCalled();
    expect(m.invalidateAgent).not.toHaveBeenCalled();
  });

  it('refuses a draft that is not a workflow before it reads the row', async () => {
    await expect(m.service.save('agent-1', 'tenant-1', 'nope', true)).rejects.toBeInstanceOf(
      BadRequestException,
    );
    expect(m.findOne).not.toHaveBeenCalled();
    expect(m.upsert).not.toHaveBeenCalled();
  });

  it('keeps the cached routing when the write fails', async () => {
    m.upsert.mockRejectedValue(new Error('connection lost'));
    await expect(m.service.save('agent-1', 'tenant-1', masking())).rejects.toThrow(
      'connection lost',
    );
    expect(m.invalidateAgent).not.toHaveBeenCalled();
  });

  describe('with the updated_at the caller loaded', () => {
    it('saves over the row the caller loaded, and has the write check it again', async () => {
      m.findOne.mockResolvedValue(rowOf({ enabled: true }));
      const state = await m.service.save('agent-1', 'tenant-1', masking(), undefined, LOADED);
      expect(state.updated_at).toBe(NOW);
      expect(written()).toMatchObject({ guarded: true, loadedAt: LOADED });
    });

    it('saves a first workflow for a caller that saw none', async () => {
      await m.service.save('agent-1', 'tenant-1', masking(), false, null);
      expect(written()).toMatchObject({ guarded: true, loadedAt: null });
      expect(m.invalidateAgent).toHaveBeenCalledWith('agent-1');
    });

    it.each([
      ['an older save', rowOf({}), '2026-01-01T00:00:00.000Z'],
      ['no workflow, and one was saved since', rowOf({}), null],
      ['a workflow that is gone', null, LOADED],
    ])('answers 409 to a caller that loaded %s, and writes nothing', async (_, row, loadedAt) => {
      m.findOne.mockResolvedValue(row);
      const failure = m.service.save('agent-1', 'tenant-1', masking(), true, loadedAt);
      await expect(failure).rejects.toBeInstanceOf(ConflictException);
      await expect(failure).rejects.toThrow(
        'This workflow was changed since you opened it. Reload it and apply your changes again.',
      );
      expect(m.upsert).not.toHaveBeenCalled();
      expect(m.invalidateAgent).not.toHaveBeenCalled();
    });

    it('says the workflow changed before it says what is left to fix in the draft', async () => {
      m.findOne.mockResolvedValue(rowOf({ enabled: true }));
      await expect(
        m.service.save('agent-1', 'tenant-1', oneIssue, true, '2026-01-01T00:00:00.000Z'),
      ).rejects.toThrow(WORKFLOW_CHANGED);
    });

    it('answers 409 when someone saves between its read and its write', async () => {
      m.findOne.mockResolvedValue(rowOf({}));
      // The guard of the statement found another updated_at: no row was written.
      m.upsert.mockResolvedValue([]);
      const failure = m.service.save('agent-1', 'tenant-1', masking(), undefined, LOADED);
      await expect(failure).rejects.toBeInstanceOf(ConflictException);
      await expect(failure).rejects.toThrow(WORKFLOW_CHANGED);
      expect(m.invalidateAgent).not.toHaveBeenCalled();
    });
  });
});
