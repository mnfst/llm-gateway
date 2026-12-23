import { PageLayoutsController } from './page-layouts.controller';

describe('PageLayoutsController', () => {
  const ctx = { tenantId: 't1', userId: 'u1' };
  const noTenant = { tenantId: null, userId: 'u1' };
  const LAYOUT = {
    page: 'overview',
    customized: false,
    columns: 12,
    blocks: [],
    hidden: [],
    saved: null,
  };

  function setup() {
    const pageLayouts = {
      get: jest.fn().mockResolvedValue(LAYOUT),
      replace: jest.fn().mockResolvedValue(LAYOUT),
      apply: jest.fn().mockResolvedValue(LAYOUT),
      reset: jest.fn().mockResolvedValue(LAYOUT),
    };
    return { pageLayouts, controller: new PageLayoutsController(pageLayouts as never) };
  }

  it('reads the layout of a page, with or without a tenant', async () => {
    const { controller, pageLayouts } = setup();
    await expect(controller.getLayout(ctx, 'overview')).resolves.toBe(LAYOUT);
    expect(pageLayouts.get).toHaveBeenCalledWith('t1', 'overview');
    await controller.getLayout(noTenant, 'overview');
    expect(pageLayouts.get).toHaveBeenLastCalledWith(null, 'overview');
  });

  it('answers 404 for a page that does not exist', () => {
    const { controller } = setup();
    const body = { action: 'hide' as const, block: 'chart' };
    expect(() => controller.getLayout(ctx, 'keys')).toThrow('There is no page named "keys".');
    expect(() => controller.replaceLayout(noTenant, 'keys', { blocks: [] })).toThrow(
      expect.objectContaining({ status: 404 }),
    );
    expect(() => controller.changeLayout(noTenant, 'keys', body)).toThrow(
      expect.objectContaining({ status: 404 }),
    );
    expect(() => controller.resetLayout(ctx, 'keys')).toThrow(
      expect.objectContaining({ status: 404 }),
    );
  });

  it('saves a whole layout', async () => {
    const { controller, pageLayouts } = setup();
    const body = { blocks: [{ id: 'chart', span: 6 }], hidden: ['keys'] };
    await expect(controller.replaceLayout(ctx, 'overview', body)).resolves.toBe(LAYOUT);
    expect(pageLayouts.replace).toHaveBeenCalledWith('t1', 'overview', body);
  });

  it('applies one change to the page', async () => {
    const { controller, pageLayouts } = setup();
    const body = { action: 'move' as const, block: 'keys', after: 'stats' };
    await expect(controller.changeLayout(ctx, 'overview', body)).resolves.toBe(LAYOUT);
    expect(pageLayouts.apply).toHaveBeenCalledWith('t1', 'overview', body);
  });

  it('refuses a save or a change before the account has a tenant', () => {
    const { controller, pageLayouts } = setup();
    const refusal = expect.objectContaining({
      status: 400,
      message: 'Create a key before arranging a page.',
    });
    expect(() => controller.replaceLayout(noTenant, 'overview', { blocks: [] })).toThrow(refusal);
    expect(() =>
      controller.changeLayout(noTenant, 'overview', { action: 'hide', block: 'chart' }),
    ).toThrow(refusal);
    expect(pageLayouts.replace).not.toHaveBeenCalled();
    expect(pageLayouts.apply).not.toHaveBeenCalled();
  });

  it('resets a page', async () => {
    const { controller, pageLayouts } = setup();
    await expect(controller.resetLayout(ctx, 'overview')).resolves.toBe(LAYOUT);
    expect(pageLayouts.reset).toHaveBeenCalledWith('t1', 'overview');
  });
});
