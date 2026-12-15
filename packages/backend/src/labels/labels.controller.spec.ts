import { LabelsController } from './labels.controller';

describe('LabelsController', () => {
  function setup() {
    const tenantLabels = {
      list: jest.fn().mockResolvedValue([{ name: 'team', values: [] }]),
      getPair: jest.fn().mockResolvedValue(null),
    };
    const agentLabels = { bulkUpdate: jest.fn().mockResolvedValue({ updated: 2 }) };
    const agentListCache = { invalidate: jest.fn().mockResolvedValue(undefined) };
    const eventBus = { emit: jest.fn() };
    const controller = new LabelsController(
      tenantLabels as never,
      agentLabels as never,
      agentListCache as never,
      eventBus as never,
    );
    return { controller, tenantLabels, agentLabels, agentListCache, eventBus };
  }

  it('lists the tenant labels', async () => {
    const { controller, tenantLabels } = setup();
    await expect(controller.listLabels({ tenantId: 't1', userId: 'u1' })).resolves.toEqual([
      { name: 'team', values: [] },
    ]);
    expect(tenantLabels.list).toHaveBeenCalledWith('t1');
  });

  it('bulk-labels keys, then refreshes the key list and notifies the dashboard', async () => {
    const { controller, agentLabels, agentListCache, eventBus } = setup();
    const body = { agents: ['a', 'b'], set: { project: 'x' } };
    await expect(controller.bulkUpdate({ tenantId: 't1', userId: 'u1' }, body)).resolves.toEqual({
      updated: 2,
    });
    expect(agentLabels.bulkUpdate).toHaveBeenCalledWith('t1', body);
    expect(agentListCache.invalidate).toHaveBeenCalledWith('t1');
    expect(eventBus.emit).toHaveBeenCalledWith('t1', 'agent', 'u1');
  });

  it('skips the cache and event without a tenant', async () => {
    const { controller, agentListCache, eventBus } = setup();
    await controller.bulkUpdate({ tenantId: null, userId: 'u1' }, { agents: ['a'] });
    expect(agentListCache.invalidate).not.toHaveBeenCalled();
    expect(eventBus.emit).not.toHaveBeenCalled();
  });

  describe('getLabelValue', () => {
    const ctx = { tenantId: 't1', userId: 'u1' };

    it('returns the pair detail', async () => {
      const { controller, tenantLabels } = setup();
      const detail = { name: 'project', value: 'a,b', key_count: 0, keys: [] };
      tenantLabels.getPair.mockResolvedValueOnce(detail);
      await expect(controller.getLabelValue(ctx, 'project', 'a,b')).resolves.toBe(detail);
      expect(tenantLabels.getPair).toHaveBeenCalledWith('t1', 'project', 'a,b');
    });

    it('answers 404 with the page sentence for a pair never seen', async () => {
      const { controller } = setup();
      await expect(controller.getLabelValue(ctx, 'project', 'nope')).rejects.toMatchObject({
        status: 404,
        message: 'No request or key uses project: nope yet.',
      });
    });

    it.each([
      ['Project', 'x', 'The label name "Project" has uppercase letters, use lowercase.'],
      ['__proto__', 'x', 'The label name "__proto__" is reserved.'],
      ['project', '   ', 'The value of "project" is empty.'],
      ['project', 'a'.repeat(101), 'The value of "project" is longer than 100 characters.'],
    ])('answers 400 for %s: %s', async (labelName, labelValue, message) => {
      const { controller, tenantLabels } = setup();
      await expect(controller.getLabelValue(ctx, labelName, labelValue)).rejects.toMatchObject({
        status: 400,
        message,
      });
      expect(tenantLabels.getPair).not.toHaveBeenCalled();
    });
  });
});
