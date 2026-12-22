import { ListViewsController } from './list-views.controller';

describe('ListViewsController', () => {
  const ctx = { tenantId: 't1', userId: 'u1' };
  const noTenant = { tenantId: null, userId: 'u1' };

  function setup() {
    const listViews = {
      get: jest.fn().mockResolvedValue(null),
      save: jest.fn().mockResolvedValue(undefined),
      reset: jest.fn().mockResolvedValue(undefined),
    };
    return { listViews, controller: new ListViewsController(listViews as never) };
  }

  it('reads the saved columns of a list', async () => {
    const { controller, listViews } = setup();
    listViews.get.mockResolvedValueOnce([{ id: 'key' }]);
    await expect(controller.getView(ctx, 'keys')).resolves.toEqual({
      list: 'keys',
      columns: [{ id: 'key' }],
    });
    expect(listViews.get).toHaveBeenCalledWith('t1', 'keys');
  });

  it('reads the default view without a tenant, and without a query', async () => {
    const { controller, listViews } = setup();
    await expect(controller.getView(noTenant, 'requests')).resolves.toEqual({
      list: 'requests',
      columns: null,
    });
    expect(listViews.get).not.toHaveBeenCalled();
  });

  it('answers 404 for a list that does not exist', async () => {
    const { controller } = setup();
    await expect(controller.getView(ctx, 'models')).rejects.toMatchObject({ status: 404 });
    await expect(controller.saveView(ctx, 'models', { columns: [] })).rejects.toMatchObject({
      status: 404,
    });
    await expect(controller.resetView(ctx, 'models')).rejects.toMatchObject({ status: 404 });
  });

  it('saves the columns with their headings trimmed', async () => {
    const { controller, listViews } = setup();
    const body = { columns: [{ id: 'key' }, { id: 'tag:team', label: ' Team ' }] };
    const saved = [{ id: 'key' }, { id: 'tag:team', label: 'Team' }];
    await expect(controller.saveView(ctx, 'keys', body)).resolves.toEqual({
      list: 'keys',
      columns: saved,
    });
    expect(listViews.save).toHaveBeenCalledWith('t1', 'keys', saved);
  });

  it('refuses invalid columns and saves nothing', async () => {
    const { controller, listViews } = setup();
    await expect(
      controller.saveView(ctx, 'keys', { columns: [{ id: 'key' }, { id: 'key' }] }),
    ).rejects.toMatchObject({ status: 400, message: 'The column "key" is listed twice.' });
    expect(listViews.save).not.toHaveBeenCalled();
  });

  it('refuses to save a view before the account has a tenant', async () => {
    const { controller, listViews } = setup();
    await expect(
      controller.saveView(noTenant, 'keys', { columns: [{ id: 'key' }] }),
    ).rejects.toMatchObject({ status: 400 });
    expect(listViews.save).not.toHaveBeenCalled();
  });

  it('resets a list to its default columns', async () => {
    const { controller, listViews } = setup();
    await expect(controller.resetView(ctx, 'keys')).resolves.toEqual({
      list: 'keys',
      columns: null,
    });
    expect(listViews.reset).toHaveBeenCalledWith('t1', 'keys');
    await controller.resetView(noTenant, 'keys');
    expect(listViews.reset).toHaveBeenCalledTimes(1);
  });
});
