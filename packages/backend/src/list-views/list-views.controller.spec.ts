import { ListViewsController } from './list-views.controller';

describe('ListViewsController', () => {
  const ctx = { tenantId: 't1', userId: 'u1' };
  const noTenant = { tenantId: null, userId: 'u1' };
  const VIEW = { list: 'keys', customized: false, columns: [], hidden: [], saved: null };

  function setup() {
    const listViews = {
      get: jest.fn().mockResolvedValue(VIEW),
      apply: jest.fn().mockResolvedValue(VIEW),
      reset: jest.fn().mockResolvedValue(VIEW),
    };
    return { listViews, controller: new ListViewsController(listViews as never) };
  }

  it('reads the view of a list, with or without a tenant', async () => {
    const { controller, listViews } = setup();
    await expect(controller.getView(ctx, 'keys')).resolves.toBe(VIEW);
    expect(listViews.get).toHaveBeenCalledWith('t1', 'keys');
    await controller.getView(noTenant, 'requests');
    expect(listViews.get).toHaveBeenLastCalledWith(null, 'requests');
  });

  it('answers 404 for a list that does not exist', () => {
    const { controller } = setup();
    const body = { action: 'hide' as const, column: 'team' };
    expect(() => controller.getView(ctx, 'providers')).toThrow(
      'There is no list named "providers".',
    );
    expect(() => controller.changeView(ctx, 'providers', body)).toThrow(
      expect.objectContaining({ status: 404 }),
    );
    expect(() => controller.resetView(ctx, 'providers')).toThrow(
      expect.objectContaining({ status: 404 }),
    );
  });

  it('applies one change to the list', async () => {
    const { controller, listViews } = setup();
    const body = { action: 'move' as const, column: 'team', after: 'key' };
    await expect(controller.changeView(ctx, 'keys', body)).resolves.toBe(VIEW);
    expect(listViews.apply).toHaveBeenCalledWith('t1', 'keys', body);
  });

  it('refuses a change before the account has a tenant', () => {
    const { controller, listViews } = setup();
    expect(() => controller.changeView(noTenant, 'keys', { action: 'hide', column: 'x' })).toThrow(
      expect.objectContaining({ status: 400, message: 'Create a key before arranging a list.' }),
    );
    expect(listViews.apply).not.toHaveBeenCalled();
  });

  it('resets a list', async () => {
    const { controller, listViews } = setup();
    await expect(controller.resetView(ctx, 'keys')).resolves.toBe(VIEW);
    expect(listViews.reset).toHaveBeenCalledWith('t1', 'keys');
  });
});
