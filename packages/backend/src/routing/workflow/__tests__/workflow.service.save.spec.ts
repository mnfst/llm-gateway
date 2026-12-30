import { BadRequestException, ConflictException } from '@nestjs/common';
import { WORKFLOW_CHANGED } from '../workflow.service';
import {
  LOCK_SQL,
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
    const [agentId, tenantId, definition, at, guarded, loadedAt] = m.upsert.mock.calls[0][1] as [
      string,
      string,
      string,
      string,
      boolean,
      string | null,
    ];
    return { agentId, tenantId, definition: JSON.parse(definition), at, guarded, loadedAt };
  };

  beforeEach(() => {
    jest.useFakeTimers().setSystemTime(new Date(NOW));
    m = workflowServiceOnMocks();
  });
  afterEach(() => jest.useRealTimers());

  it('writes the row of the key and drops its cached routing', async () => {
    const state = await m.service.save('agent-1', 'tenant-1', masking());
    expect(state).toEqual({ saved: true, definition: masking(), issues: [], updated_at: NOW });
    expect(m.upsert).toHaveBeenCalledTimes(1);
    expect(written()).toEqual({
      agentId: 'agent-1',
      tenantId: 'tenant-1',
      definition: masking(),
      at: NOW,
      guarded: false,
      loadedAt: null,
    });
    // A save that sent no updated_at does not read the row first: the last save wins.
    expect(m.findOne).not.toHaveBeenCalled();
    expect(m.invalidateAgent).toHaveBeenCalledWith('agent-1');
    expect(m.upsert.mock.invocationCallOrder[0]).toBeLessThan(
      m.invalidateAgent.mock.invocationCallOrder[0],
    );
  });

  // Good test: the workflow and the custom tiers of a key are written together. Two writers
  // of one key (a save, a tier created through the API) must go one after the other.
  it('writes in one transaction, under the lock of the key', async () => {
    await m.service.save('agent-1', 'tenant-1', masking());
    expect(m.transaction).toHaveBeenCalledTimes(1);
    expect(m.lock).toHaveBeenCalledWith(LOCK_SQL, ['workflow:agent-1']);
    expect(m.lock.mock.invocationCallOrder[0]).toBeLessThan(m.upsert.mock.invocationCallOrder[0]);
  });

  it('writes in one statement, so two first saves of a key never meet on its primary key', async () => {
    await m.service.save('agent-1', 'tenant-1', masking());
    const sql = (m.upsert.mock.calls[0][0] as string).replace(/\s+/g, ' ');
    expect(sql).toContain('INSERT INTO "agent_workflows"');
    expect(sql).toContain('ON CONFLICT ("agent_id") DO UPDATE SET');
    // An update keeps the day the row was created, and never crosses tenants.
    expect(sql).not.toMatch(/SET[^;]*"created_at" = EXCLUDED/);
    expect(sql).toContain('WHERE "agent_workflows"."tenant_id" = EXCLUDED."tenant_id"');
    // There is no switch: a row is a workflow that runs.
    expect(sql).not.toContain('enabled');
    expect(sql).toContain(
      `AND (NOT $5::boolean OR date_trunc('milliseconds', "agent_workflows"."updated_at") = $6::timestamp)`,
    );
  });

  // Good test: a saved workflow runs. One with something left to fix would stop every
  // request of the key, so it is never written, whether the key had a workflow or not.
  it.each([
    ['one', oneIssue, 'If: choose which header to check.'],
    ['several', twoIssues, 'Decision: choose the decision model that answers (and 1 more).'],
  ])('refuses to save a workflow with %s thing(s) to fix', async (_, draft, problem) => {
    const failure = m.service.save('agent-1', 'tenant-1', draft);
    await expect(failure).rejects.toBeInstanceOf(BadRequestException);
    await expect(failure).rejects.toThrow(`Fix this before saving: ${problem}`);
    expect(m.upsert).not.toHaveBeenCalled();
    expect(m.tierUpdate).not.toHaveBeenCalled();
    expect(m.invalidateAgent).not.toHaveBeenCalled();
  });

  it('keeps the workflow that runs when the draft sent over it has something to fix', async () => {
    m.findOne.mockResolvedValue(rowOf({}));
    await expect(m.service.save('agent-1', 'tenant-1', oneIssue)).rejects.toThrow(
      'Fix this before saving',
    );
    expect(m.upsert).not.toHaveBeenCalled();
    expect(m.invalidateAgent).not.toHaveBeenCalled();
  });

  it('refuses a draft that is not a workflow before it reads the row', async () => {
    await expect(m.service.save('agent-1', 'tenant-1', 'nope', null)).rejects.toBeInstanceOf(
      BadRequestException,
    );
    expect(m.transaction).not.toHaveBeenCalled();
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
      m.findOne.mockResolvedValue(rowOf({}));
      const state = await m.service.save('agent-1', 'tenant-1', masking(), LOADED);
      expect(state.updated_at).toBe(NOW);
      expect(m.findOne).toHaveBeenCalledWith({
        where: { agent_id: 'agent-1', tenant_id: 'tenant-1' },
      });
      expect(written()).toMatchObject({ guarded: true, loadedAt: LOADED });
    });

    it('saves a first workflow for a caller that saw none', async () => {
      await m.service.save('agent-1', 'tenant-1', masking(), null);
      expect(written()).toMatchObject({ guarded: true, loadedAt: null });
      expect(m.invalidateAgent).toHaveBeenCalledWith('agent-1');
    });

    it.each([
      ['an older save', rowOf({}), '2026-01-01T00:00:00.000Z'],
      ['no workflow, and one was saved since', rowOf({}), null],
      ['a workflow that is gone', null, LOADED],
    ])('answers 409 to a caller that loaded %s, and writes nothing', async (_, row, loadedAt) => {
      m.findOne.mockResolvedValue(row);
      const failure = m.service.save('agent-1', 'tenant-1', masking(), loadedAt);
      await expect(failure).rejects.toBeInstanceOf(ConflictException);
      await expect(failure).rejects.toThrow(
        'This workflow was changed since you opened it. Reload it and apply your changes again.',
      );
      expect(m.upsert).not.toHaveBeenCalled();
      expect(m.invalidateAgent).not.toHaveBeenCalled();
    });

    it('says the workflow changed before it says what is left to fix in the draft', async () => {
      m.findOne.mockResolvedValue(rowOf({}));
      await expect(
        m.service.save('agent-1', 'tenant-1', oneIssue, '2026-01-01T00:00:00.000Z'),
      ).rejects.toThrow(WORKFLOW_CHANGED);
    });

    it('answers 409 when someone saves between its read and its write', async () => {
      m.findOne.mockResolvedValue(rowOf({}));
      // The guard of the statement found another updated_at: no row was written.
      m.upsert.mockResolvedValue([]);
      const failure = m.service.save('agent-1', 'tenant-1', masking(), LOADED);
      await expect(failure).rejects.toBeInstanceOf(ConflictException);
      await expect(failure).rejects.toThrow(WORKFLOW_CHANGED);
      expect(m.invalidateAgent).not.toHaveBeenCalled();
    });
  });
});
