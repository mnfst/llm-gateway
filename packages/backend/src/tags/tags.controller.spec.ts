import { TagsController } from './tags.controller';

describe('TagsController', () => {
  function setup() {
    const tenantTags = {
      list: jest.fn().mockResolvedValue([{ name: 'team', values: [] }]),
      getPair: jest.fn().mockResolvedValue(null),
    };
    const agentTags = { bulkUpdate: jest.fn().mockResolvedValue({ updated: 2 }) };
    const agentListCache = { invalidate: jest.fn().mockResolvedValue(undefined) };
    const eventBus = { emit: jest.fn() };
    const controller = new TagsController(
      tenantTags as never,
      agentTags as never,
      agentListCache as never,
      eventBus as never,
    );
    return { controller, tenantTags, agentTags, agentListCache, eventBus };
  }

  it('lists the tenant tags', async () => {
    const { controller, tenantTags } = setup();
    await expect(controller.listTags({ tenantId: 't1', userId: 'u1' })).resolves.toEqual([
      { name: 'team', values: [] },
    ]);
    expect(tenantTags.list).toHaveBeenCalledWith('t1');
  });

  it('bulk-tags keys, then refreshes the key list and notifies the dashboard', async () => {
    const { controller, agentTags, agentListCache, eventBus } = setup();
    const body = { agents: ['a', 'b'], set: { project: 'x' } };
    await expect(controller.bulkUpdate({ tenantId: 't1', userId: 'u1' }, body)).resolves.toEqual({
      updated: 2,
    });
    expect(agentTags.bulkUpdate).toHaveBeenCalledWith('t1', body);
    expect(agentListCache.invalidate).toHaveBeenCalledWith('t1');
    expect(eventBus.emit).toHaveBeenCalledWith('t1', 'agent', 'u1');
  });

  it('skips the cache and event without a tenant', async () => {
    const { controller, agentListCache, eventBus } = setup();
    await controller.bulkUpdate({ tenantId: null, userId: 'u1' }, { agents: ['a'] });
    expect(agentListCache.invalidate).not.toHaveBeenCalled();
    expect(eventBus.emit).not.toHaveBeenCalled();
  });

  describe('getTagValue', () => {
    const ctx = { tenantId: 't1', userId: 'u1' };

    it('returns the pair detail', async () => {
      const { controller, tenantTags } = setup();
      const detail = { name: 'project', value: 'Acme Corp', key_count: 0, keys: [] };
      tenantTags.getPair.mockResolvedValueOnce(detail);
      await expect(controller.getTagValue(ctx, 'project', 'Acme Corp')).resolves.toBe(detail);
      expect(tenantTags.getPair).toHaveBeenCalledWith('t1', 'project', 'Acme Corp');
    });

    it('looks the value up trimmed, as it was validated and as keys store it', async () => {
      const { controller, tenantTags } = setup();
      await expect(controller.getTagValue(ctx, 'project', '  acme ')).rejects.toMatchObject({
        status: 404,
        message: 'No request or key uses project: acme yet.',
      });
      expect(tenantTags.getPair).toHaveBeenCalledWith('t1', 'project', 'acme');
    });

    it('answers 404 with the page sentence for a pair never seen', async () => {
      const { controller } = setup();
      await expect(controller.getTagValue(ctx, 'project', 'nope')).rejects.toMatchObject({
        status: 404,
        message: 'No request or key uses project: nope yet.',
      });
    });

    it.each([
      ['Project', 'x', 'The tag name "Project" has uppercase letters, use lowercase.'],
      ['__proto__', 'x', 'The tag name "__proto__" is reserved.'],
      ['project', '   ', 'The value of "project" is empty.'],
      ['project', 'a,b', 'The value of "project" contains a comma.'],
      ['@platform', 'openclaw', expect.stringContaining('The tag name "@platform" can only use')],
      ['project', 'a'.repeat(101), 'The value of "project" is longer than 100 characters.'],
    ])('answers 400 for %s: %s', async (tagName, tagValue, message) => {
      const { controller, tenantTags } = setup();
      await expect(controller.getTagValue(ctx, tagName, tagValue)).rejects.toMatchObject({
        status: 400,
        message,
      });
      expect(tenantTags.getPair).not.toHaveBeenCalled();
    });
  });
});
