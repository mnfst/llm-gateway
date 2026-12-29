import { PageLayout } from '../entities/page-layout.entity';
import { PageLayoutsService } from './page-layouts.service';

describe('PageLayoutsService', () => {
  const DEFAULT_ORDER = ['stats', 'chart', 'recent_requests', 'model_usage', 'providers', 'keys'];

  function setup(row: { blocks: unknown[]; hidden: string[] } | null = null) {
    const manager = {
      query: jest.fn().mockResolvedValue([]),
      findOne: jest.fn().mockResolvedValue(row),
      upsert: jest.fn().mockResolvedValue(undefined),
      delete: jest.fn().mockResolvedValue(undefined),
    };
    const dataSource = {
      manager,
      transaction: jest.fn((run: (m: typeof manager) => unknown) => run(manager)),
    };
    return { manager, dataSource, service: new PageLayoutsService(dataSource as never) };
  }
  const ids = (blocks: Array<{ id: string }>) => blocks.map((block) => block.id);

  it('answers the default layout, without a query, for an account that has no tenant', async () => {
    const { service, manager } = setup();
    const layout = await service.get(null, 'overview');
    expect(layout).toMatchObject({
      page: 'overview',
      customized: false,
      columns: 12,
      hidden: [],
      saved: null,
    });
    expect(ids(layout.blocks)).toEqual(DEFAULT_ORDER);
    expect(layout.blocks[1]).toEqual({ id: 'chart', label: 'Usage chart', span: 12 });
    expect(manager.findOne).not.toHaveBeenCalled();
  });

  it('reads the saved arrangement, with the name and the width of every block', async () => {
    const saved = {
      blocks: [
        { id: 'chart', span: 8 },
        { id: 'stats', span: 4 },
        { id: 'recent_requests', span: 12 },
        { id: 'model_usage', span: 12 },
        { id: 'providers', span: 12 },
        { id: 'keys', span: 12 },
      ],
      hidden: ['keys'],
    };
    const { service, manager } = setup(saved);
    const layout = await service.get('t1', 'overview');
    expect(manager.findOne).toHaveBeenCalledWith(PageLayout, {
      where: { tenant_id: 't1', page: 'overview' },
    });
    expect(layout.customized).toBe(true);
    expect(layout.saved).toEqual(saved);
    expect(layout.blocks.slice(0, 2)).toEqual([
      { id: 'chart', label: 'Usage chart', span: 8 },
      { id: 'stats', label: 'Reliability figures', span: 4 },
    ]);
    expect(layout.hidden).toEqual([{ id: 'keys', label: 'Keys', span: 12 }]);
  });

  it('saves a whole layout under a lock and answers it', async () => {
    const { service, manager, dataSource } = setup();
    const layout = await service.replace('t1', 'overview', {
      blocks: [
        { id: 'keys', span: 6 },
        { id: 'chart', span: 6 },
      ],
      hidden: ['providers'],
    });
    expect(dataSource.transaction).toHaveBeenCalledTimes(1);
    expect(manager.query).toHaveBeenNthCalledWith(1, expect.stringContaining('pg_advisory'), [
      'page_layout:t1:overview',
    ]);
    expect(manager.upsert).toHaveBeenCalledWith(
      PageLayout,
      expect.objectContaining({
        tenant_id: 't1',
        page: 'overview',
        hidden: ['providers'],
        updated_at: expect.any(String),
      }),
      ['tenant_id', 'page'],
    );
    // A block the body left out keeps its default place, so every block is stored.
    const stored = manager.upsert.mock.calls[0]![1] as { blocks: Array<{ id: string }> };
    expect(ids(stored.blocks).sort()).toEqual([...DEFAULT_ORDER].sort());
    expect(layout.customized).toBe(true);
    expect(layout.blocks).toContainEqual({ id: 'keys', label: 'Keys', span: 6 });
    expect(ids(layout.hidden)).toEqual(['providers']);
  });

  it.each([
    ['not a layout', 'nope', 'A layout is { blocks: [{ id, span }], hidden: [id] }.'],
    [
      'an unknown block',
      { blocks: [{ id: 'nope', span: 6 }] },
      'There is no block "nope" on this page.',
    ],
    [
      'a width the block cannot take',
      { blocks: [{ id: 'chart', span: 2 }] },
      'The "Usage chart" block is 6 to 12 columns wide.',
    ],
  ])('refuses to save %s, without a write', async (_case, body, message) => {
    const { service, manager, dataSource } = setup();
    await expect(service.replace('t1', 'overview', body)).rejects.toMatchObject({
      status: 400,
      message,
    });
    expect(dataSource.transaction).not.toHaveBeenCalled();
    expect(manager.upsert).not.toHaveBeenCalled();
  });

  it('hides a block named as a person would, under a lock, and answers the new layout', async () => {
    const { service, manager, dataSource } = setup();
    const layout = await service.apply('t1', 'overview', { action: 'hide', block: 'usage chart' });
    expect(dataSource.transaction).toHaveBeenCalledTimes(1);
    expect(manager.query).toHaveBeenNthCalledWith(1, expect.stringContaining('pg_advisory'), [
      'page_layout:t1:overview',
    ]);
    expect(ids(layout.blocks)).not.toContain('chart');
    expect(ids(layout.hidden)).toEqual(['chart']);
    expect(layout.customized).toBe(true);
    expect(manager.upsert).toHaveBeenCalledWith(
      PageLayout,
      expect.objectContaining({ tenant_id: 't1', page: 'overview', hidden: ['chart'] }),
      ['tenant_id', 'page'],
    );
  });

  it('shows, resizes and moves blocks', async () => {
    const { service } = setup({ blocks: [], hidden: ['keys'] });
    const shown = await service.apply('t1', 'overview', { action: 'show', block: 'keys' });
    expect(shown.hidden).toEqual([]);

    const resized = await service.apply('t1', 'overview', {
      action: 'resize',
      block: 'Model usage',
      span: 6,
    });
    expect(resized.blocks).toContainEqual({ id: 'model_usage', label: 'Model usage', span: 6 });

    const before = await service.apply('t1', 'overview', {
      action: 'move',
      block: 'providers',
      before: 'Reliability figures',
    });
    expect(ids([...before.blocks, ...before.hidden])).toContain('providers');
    expect(ids(before.blocks)[0]).toBe('providers');
    const after = await service.apply('t1', 'overview', {
      action: 'move',
      block: 'stats',
      after: 'chart',
    });
    expect(ids(after.blocks).indexOf('stats')).toBe(ids(after.blocks).indexOf('chart') + 1);
    const last = await service.apply('t1', 'overview', {
      action: 'move',
      block: 'stats',
      position: 'last',
    });
    expect(ids(last.blocks).at(-1)).toBe('stats');
  });

  it('writes nothing when a change leaves the layout as it is', async () => {
    const { service, manager } = setup();
    const layout = await service.apply('t1', 'overview', { action: 'show', block: 'chart' });
    expect(layout.customized).toBe(false);
    expect(manager.upsert).not.toHaveBeenCalled();
  });

  it('refuses a block the page does not have and names the ones it has', async () => {
    const { service, manager, dataSource } = setup();
    await expect(
      service.apply('t1', 'overview', { action: 'hide', block: 'nope' }),
    ).rejects.toMatchObject({
      status: 400,
      message:
        'There is no block "nope" on the overview page. Its blocks: stats, chart, recent_requests, model_usage, providers, keys.',
    });
    await expect(
      service.apply('t1', 'overview', { action: 'move', block: 'chart', after: 'nope' }),
    ).rejects.toMatchObject({ status: 400, message: expect.stringContaining('"nope"') });
    expect(dataSource.transaction).not.toHaveBeenCalled();
    expect(manager.upsert).not.toHaveBeenCalled();
  });

  it('refuses a resize without a width, and a width or a move the rules refuse', async () => {
    const { service, manager } = setup();
    await expect(
      service.apply('t1', 'overview', { action: 'resize', block: 'chart' }),
    ).rejects.toMatchObject({
      status: 400,
      message: 'A resize needs a span: the width in columns out of 12.',
    });
    await expect(
      service.apply('t1', 'overview', { action: 'resize', block: 'chart', span: 3 }),
    ).rejects.toMatchObject({
      status: 400,
      message: 'The "Usage chart" block is 6 to 12 columns wide.',
    });
    await expect(
      service.apply('t1', 'overview', { action: 'move', block: 'chart' }),
    ).rejects.toMatchObject({ status: 400, message: expect.stringContaining('exactly one') });
    expect(manager.upsert).not.toHaveBeenCalled();
  });

  it('resets a page by deleting its row, under the lock a change takes', async () => {
    const { service, manager, dataSource } = setup();
    const layout = await service.reset('t1', 'overview');
    expect(dataSource.transaction).toHaveBeenCalledTimes(1);
    expect(manager.query).toHaveBeenNthCalledWith(1, expect.stringContaining('pg_advisory'), [
      'page_layout:t1:overview',
    ]);
    expect(manager.delete).toHaveBeenCalledWith(PageLayout, {
      tenant_id: 't1',
      page: 'overview',
    });
    expect(layout.page).toBe('overview');
    await service.reset(null, 'overview');
    expect(manager.delete).toHaveBeenCalledTimes(1);
  });
});
