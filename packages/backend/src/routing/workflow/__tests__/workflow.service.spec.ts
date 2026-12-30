import { BadRequestException, Logger } from '@nestjs/common';
import {
  createDefaultWorkflow,
  createMaskingWorkflow,
  type WorkflowDefinition,
} from 'manifest-shared';
import { storedTimestampToIso } from '../workflow.service';
import {
  NOW,
  UNREADABLE,
  masking,
  rowOf,
  twoIssues,
  workflowServiceOnMocks,
} from './workflow.service.helpers';

describe('storedTimestampToIso', () => {
  it.each([[null], [undefined]])('answers null for %s', (value) => {
    expect(storedTimestampToIso(value)).toBeNull();
  });

  it.each([
    ['2026-01-02 03:04:05.006', '2026-01-02T03:04:05.006Z'],
    ['2026-01-02T03:04:05', '2026-01-02T03:04:05.000Z'],
    ['2026-01-02T03:04:05.006Z', '2026-01-02T03:04:05.006Z'],
    ['2026-01-02 03:04:05+02:00', '2026-01-02T01:04:05.000Z'],
    ['2026-01-02 03:04:05-0130', '2026-01-02T04:34:05.000Z'],
  ])('reads the text %s as the instant %s', (value, iso) => {
    expect(storedTimestampToIso(value)).toBe(iso);
  });

  it('answers null for a text that is not a date', () => {
    expect(storedTimestampToIso('yesterday')).toBeNull();
  });

  it.each([
    ['east of UTC', -120, '2026-01-02T01:04:05.006Z'],
    ['west of UTC', 300, '2026-01-02T08:04:05.006Z'],
    ['in UTC', 0, '2026-01-02T03:04:05.006Z'],
  ])('undoes the local-time reading of the driver on a server %s', (_, offset, read) => {
    // The driver read the UTC wall-clock 03:04:05.006 as a local time.
    const value = new Date(read);
    jest.spyOn(value, 'getTimezoneOffset').mockReturnValue(offset);
    expect(storedTimestampToIso(value)).toBe('2026-01-02T03:04:05.006Z');
  });
});

describe('WorkflowService', () => {
  let m: ReturnType<typeof workflowServiceOnMocks>;
  let warn: jest.SpyInstance;

  beforeEach(() => {
    jest.useFakeTimers().setSystemTime(new Date(NOW));
    warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    m = workflowServiceOnMocks();
  });
  afterEach(() => {
    jest.useRealTimers();
    jest.restoreAllMocks();
  });

  describe('getState', () => {
    it('answers the plainest workflow, not saved, for a key without a custom tier', async () => {
      expect(await m.service.getState('agent-1', 'tenant-1')).toEqual({
        saved: false,
        definition: createDefaultWorkflow(),
        issues: [],
        updated_at: null,
      });
      expect(m.findOne).toHaveBeenCalledWith({
        where: { agent_id: 'agent-1', tenant_id: 'tenant-1' },
      });
    });

    it('answers the saved workflow, with the instant it was saved', async () => {
      m.findOne.mockResolvedValue(rowOf({}));
      expect(await m.service.getState('agent-1', 'tenant-1')).toEqual({
        saved: true,
        definition: masking(),
        issues: [],
        updated_at: '2026-01-02T03:04:05.006Z',
      });
      // No model step names a custom tier: the tiers are not read.
      expect(m.tierFind).not.toHaveBeenCalled();
    });

    it('lists what is left to fix in a saved workflow', async () => {
      m.findOne.mockResolvedValue(rowOf({ definition: twoIssues }));
      const state = await m.service.getState('agent-1', 'tenant-1');
      expect(state.issues).toEqual([
        {
          nodeId: 'check',
          port: null,
          code: 'missing_decision',
          message: 'Decision: choose the decision model that answers',
        },
        {
          nodeId: 'check',
          port: 'yes',
          code: 'dangling_output',
          message: 'Decision: connect the "yes" branch',
        },
      ]);
    });

    it('says that saved steps cannot be read, and gives the default to start again from', async () => {
      const definition = { version: 99 } as unknown as WorkflowDefinition;
      m.findOne.mockResolvedValue(rowOf({ definition }));
      // Saved: the proxy stops the requests of that key.
      expect(await m.service.getState('agent-1', 'tenant-1')).toEqual({
        saved: true,
        definition: createDefaultWorkflow(),
        issues: [],
        updated_at: '2026-01-02T03:04:05.006Z',
        problem: UNREADABLE,
      });
    });

    it('names no problem for a workflow it can read, and logs the one it cannot', async () => {
      m.findOne.mockResolvedValue(rowOf({}));
      expect(await m.service.getState('agent-1', 'tenant-1')).not.toHaveProperty('problem');
      expect(warn).not.toHaveBeenCalled();

      const definition = { version: 99 } as unknown as WorkflowDefinition;
      m.findOne.mockResolvedValue(rowOf({ definition }));
      await m.service.getState('agent-1', 'tenant-1');
      expect(warn).toHaveBeenCalledWith(
        expect.stringContaining('Stored workflow of agent=agent-1 is unreadable: '),
      );
    });
  });

  describe('prepare', () => {
    it('refuses a draft that is not a workflow, with the reason', async () => {
      const failure = m.service.prepare('agent-1', 'tenant-1', { version: 99 });
      await expect(failure).rejects.toBeInstanceOf(BadRequestException);
      await expect(failure).rejects.toThrow(/\w/);
      expect(m.list).not.toHaveBeenCalled();
    });

    it('answers a clean copy of a draft, without reading the custom tiers of the key', async () => {
      const draft = { ...masking(), extra: 'dropped' };
      expect(await m.service.prepare('agent-1', 'tenant-1', draft)).toEqual(masking());
      expect(m.tierFind).not.toHaveBeenCalled();
    });
  });

  describe('getStored', () => {
    it('answers the saved steps of the key, read inside its tenant', async () => {
      m.findOne.mockResolvedValue(rowOf({}));
      expect(await m.service.getStored('agent-1', 'tenant-1')).toEqual(masking());
      expect(m.findOne).toHaveBeenCalledWith({
        where: { agent_id: 'agent-1', tenant_id: 'tenant-1' },
      });
    });

    it('answers null for a key without a saved workflow', async () => {
      expect(await m.service.getStored('agent-1', 'tenant-1')).toBeNull();
    });

    it('answers null when the saved steps cannot be read', async () => {
      m.findOne.mockResolvedValue(rowOf({ definition: [] as unknown as WorkflowDefinition }));
      expect(await m.service.getStored('agent-1', 'tenant-1')).toBeNull();
      expect(warn).toHaveBeenCalledTimes(1);
    });
  });

  describe('getActive', () => {
    it('answers the steps of a saved workflow: a saved workflow runs', async () => {
      m.findOne.mockResolvedValue(rowOf({}));
      expect(await m.service.getActive('agent-1')).toEqual({ definition: masking() });
      expect(m.findOne).toHaveBeenCalledWith({ where: { agent_id: 'agent-1' } });
    });

    it('answers null for a key that has no saved workflow', async () => {
      expect(await m.service.getActive('agent-1')).toBeNull();
    });

    it('answers a problem, not null, when the steps of a saved workflow are unreadable', async () => {
      const definition = { version: 99 } as unknown as WorkflowDefinition;
      m.findOne.mockResolvedValue(rowOf({ definition }));
      expect(await m.service.getActive('agent-1')).toEqual({ problem: UNREADABLE });
    });

    it('answers the first thing to fix when a saved workflow is incomplete', async () => {
      m.findOne.mockResolvedValue(rowOf({ definition: twoIssues }));
      expect(await m.service.getActive('agent-1')).toEqual({
        problem: 'Decision: choose the decision model that answers',
      });
      expect(warn).toHaveBeenCalledWith(
        'Workflow of agent=agent-1 is incomplete ' +
          '(Decision: choose the decision model that answers); its requests are stopped',
      );
    });

    // Good test: a workflow saved when the gateway had patterns of its own has nothing
    // to check with any more. Its requests must stop, not go to the model unchecked.
    it('stops the requests of a saved workflow that relied on the patterns of the gateway', async () => {
      const template = createMaskingWorkflow();
      const nodes = template.nodes.map((node) =>
        node.type === 'guard' ? { ...node, detectors: ['email'], terms: ['Jane'], ai: null } : node,
      );
      const definition = { ...template, nodes } as WorkflowDefinition;
      m.findOne.mockResolvedValue(rowOf({ definition }));
      expect(await m.service.getActive('agent-1')).toEqual({
        problem: 'Mask personal data: choose the guardrail that checks',
      });
      const state = await m.service.getState('agent-1', 'tenant-1');
      expect(state).toMatchObject({ saved: true, definition: createMaskingWorkflow() });
      expect(state.issues.map((issue) => issue.code)).toEqual(['missing_guardrail']);
    });

    it('reads the row once per key, also for a key without a workflow', async () => {
      m.findOne.mockResolvedValueOnce(rowOf({})).mockResolvedValueOnce(null);
      const first = await m.service.getActive('agent-1');
      expect(await m.service.getActive('agent-1')).toBe(first);
      expect(await m.service.getActive('agent-2')).toBeNull();
      expect(await m.service.getActive('agent-2')).toBeNull();
      expect(m.findOne).toHaveBeenCalledTimes(2);
    });

    it('reads the row again once the routing of the key is invalidated, for that key only', async () => {
      m.findOne.mockResolvedValue(rowOf({}));
      await m.service.getActive('agent-1');
      await m.service.getActive('agent-2');
      m.findOne.mockResolvedValue(null);

      m.dropCached('agent-1');
      expect(await m.service.getActive('agent-1')).toBeNull();
      expect(await m.service.getActive('agent-2')).toEqual({ definition: masking() });
      expect(m.findOne).toHaveBeenCalledTimes(3);
    });

    it('reads the row again after two minutes', async () => {
      m.findOne.mockResolvedValue(rowOf({}));
      await m.service.getActive('agent-1');
      jest.advanceTimersByTime(119_000);
      await m.service.getActive('agent-1');
      expect(m.findOne).toHaveBeenCalledTimes(1);
      jest.advanceTimersByTime(1_000);
      await m.service.getActive('agent-1');
      expect(m.findOne).toHaveBeenCalledTimes(2);
    });
  });
});
