import { LabelsController } from './labels.controller';

describe('LabelsController', () => {
  function setup() {
    const tenantLabels = { list: jest.fn().mockResolvedValue([{ name: 'team', values: [] }]) };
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
});
