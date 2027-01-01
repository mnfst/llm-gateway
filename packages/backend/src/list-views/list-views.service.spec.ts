import { ListView } from '../entities/list-view.entity';
import { ListViewsService } from './list-views.service';

describe('ListViewsService', () => {
  function setup(
    row: { columns: unknown[]; hidden: string[] } | null = null,
    context = { key_names: ['team', 'client'], tenant_names: ['old'], has_platform: true },
  ) {
    const manager = {
      query: jest.fn(async (sql: string) => (sql.includes('pg_advisory') ? [] : [context])),
      findOne: jest.fn().mockResolvedValue(row),
      upsert: jest.fn().mockResolvedValue(undefined),
      delete: jest.fn().mockResolvedValue(undefined),
    };
    const dataSource = {
      manager,
      transaction: jest.fn((run: (m: typeof manager) => unknown) => run(manager)),
    };
    return { manager, dataSource, service: new ListViewsService(dataSource as never) };
  }
  const ids = (columns: Array<{ id: string }>) => columns.map((column) => column.id);

  it('answers the default columns, without a query, for an account that has no tenant', async () => {
    const { service, manager } = setup();
    const view = await service.get(null, 'keys');
    expect(view).toMatchObject({ list: 'keys', customized: false, saved: null });
    expect(ids(view.columns)).toEqual(['key', 'requests', 'tokens', 'cost', 'last_active']);
    expect(view.hidden).toEqual([]);
    expect(manager.query).not.toHaveBeenCalled();
  });

  it('gives the Keys list a column per tag name a key carries, and the platform', async () => {
    const { service, manager } = setup();
    const view = await service.get('t1', 'keys');
    expect(ids(view.columns)).toEqual([
      'key',
      'platform',
      'tag:client',
      'tag:team',
      'requests',
      'tokens',
      'cost',
      'last_active',
    ]);
    expect(view.columns[2]).toEqual({ id: 'tag:client', label: 'client' });
    expect(manager.query).toHaveBeenCalledWith(expect.stringContaining('"tenant_tags"'), ['t1']);
    expect(manager.findOne).toHaveBeenCalledWith(ListView, {
      where: { tenant_id: 't1', list: 'keys' },
    });
  });

  it('gives the Requests log the names only past requests hold too', async () => {
    const { service } = setup();
    const view = await service.get('t1', 'requests');
    expect(ids(view.columns)).toEqual(
      expect.arrayContaining(['tag:client', 'tag:old', 'tag:team']),
    );
    expect(ids((await service.get('t1', 'keys')).columns)).not.toContain('tag:old');
  });

  it('gives the Models page its built-in columns only, with no tag to read', async () => {
    const { service, manager } = setup();
    const view = await service.get('t1', 'models');
    expect(ids(view.columns)).toEqual([
      'model',
      'provider',
      'connection',
      'payment',
      'price',
      'usage',
      'keys',
      'context',
      'features',
      'action',
    ]);
    expect(manager.query).not.toHaveBeenCalledWith(expect.stringContaining('"tenant_tags"'), [
      't1',
    ]);
  });

  it('reads the saved arrangement with its headings', async () => {
    const saved = { columns: [{ id: 'tag:team', label: 'Team' }, { id: 'key' }], hidden: ['cost'] };
    const { service } = setup(saved);
    const view = await service.get('t1', 'keys');
    expect(view.customized).toBe(true);
    expect(view.saved).toEqual(saved);
    expect(view.columns[0]).toEqual({ id: 'tag:team', label: 'Team' });
    expect(view.columns).toContainEqual({ id: 'key', label: 'Key' });
    expect(view.hidden).toEqual([{ id: 'cost', label: 'Cost' }]);
  });

  it('hides a column named by its tag, under a lock, and answers the new view', async () => {
    const { service, manager, dataSource } = setup();
    const view = await service.apply('t1', 'keys', { action: 'hide', column: 'client' });
    expect(dataSource.transaction).toHaveBeenCalledTimes(1);
    expect(manager.query).toHaveBeenNthCalledWith(1, expect.stringContaining('pg_advisory'), [
      'list_view:t1:keys',
    ]);
    expect(ids(view.columns)).not.toContain('tag:client');
    expect(view.customized).toBe(true);
    expect(manager.upsert).toHaveBeenCalledWith(
      ListView,
      expect.objectContaining({
        tenant_id: 't1',
        list: 'keys',
        hidden: ['tag:client'],
        updated_at: expect.any(String),
      }),
      ['tenant_id', 'list'],
    );
  });

  it('renames and moves columns named as a person would', async () => {
    const { service, manager } = setup();
    const renamed = await service.apply('t1', 'keys', {
      action: 'rename',
      column: 'team',
      label: 'Squad',
    });
    expect(renamed.columns).toContainEqual({ id: 'tag:team', label: 'Squad' });
    // A rename without a label restores the default heading: nothing to change here.
    await service.apply('t1', 'keys', { action: 'rename', column: 'team' });
    expect(manager.upsert).toHaveBeenCalledTimes(1);

    const before = await service.apply('t1', 'keys', {
      action: 'move',
      column: 'Last active',
      before: 'key',
    });
    expect(ids(before.columns)[0]).toBe('last_active');
    const after = await service.apply('t1', 'keys', {
      action: 'move',
      column: 'cost',
      after: 'team',
    });
    expect(ids(after.columns).indexOf('cost')).toBe(ids(after.columns).indexOf('tag:team') + 1);
    const last = await service.apply('t1', 'keys', {
      action: 'move',
      column: 'key',
      position: 'last',
    });
    expect(ids(last.columns).at(-1)).toBe('key');
  });

  it('writes nothing when a change leaves the view as it is', async () => {
    const { service, manager } = setup();
    const view = await service.apply('t1', 'keys', { action: 'show', column: 'cost' });
    expect(view.customized).toBe(false);
    expect(manager.upsert).not.toHaveBeenCalled();
  });

  it('refuses a column the list does not have and names the ones it has', async () => {
    const { service, manager } = setup();
    await expect(
      service.apply('t1', 'keys', { action: 'hide', column: 'workflow' }),
    ).rejects.toMatchObject({
      status: 400,
      message: expect.stringMatching(
        /^There is no column "workflow" in the keys list\. Its columns: key, platform, tag:client, /,
      ),
    });
    await expect(
      service.apply('t1', 'keys', { action: 'hide', column: 'key' }),
    ).rejects.toMatchObject({ status: 400, message: 'The "Key" column always shows.' });
    expect(manager.upsert).not.toHaveBeenCalled();
  });

  it('finds a renamed column by the heading the list shows', async () => {
    const { service, manager } = setup({
      columns: [{ id: 'tag:team', label: 'Squad' }],
      hidden: [],
    });
    const view = await service.apply('t1', 'keys', { action: 'hide', column: 'squad' });
    expect(view.hidden).toContainEqual({ id: 'tag:team', label: 'Squad' });
    expect(manager.upsert).toHaveBeenCalledTimes(1);
  });

  it('refuses a reference several columns answer to and names them', async () => {
    const { service } = setup(
      { columns: [{ id: 'tag:team', label: 'Client' }], hidden: [] },
      { key_names: ['team', 'client'], tenant_names: [], has_platform: false },
    );
    await expect(
      service.apply('t1', 'keys', { action: 'hide', column: 'client' }),
    ).rejects.toMatchObject({
      status: 400,
      message:
        'Several columns of the keys list answer to "client": tag:team, tag:client. Name one by its id.',
    });
  });

  it('resets under the lock a change takes', async () => {
    const { service, manager, dataSource } = setup({ columns: [], hidden: ['cost'] });
    await service.reset('t1', 'keys');
    expect(dataSource.transaction).toHaveBeenCalledTimes(1);
    expect(manager.query).toHaveBeenNthCalledWith(1, expect.stringContaining('pg_advisory'), [
      'list_view:t1:keys',
    ]);
  });

  it('resets a list by deleting its row', async () => {
    const { service, manager } = setup();
    const view = await service.reset('t1', 'keys');
    expect(manager.delete).toHaveBeenCalledWith(ListView, { tenant_id: 't1', list: 'keys' });
    expect(view.list).toBe('keys');
    await service.reset(null, 'keys');
    expect(manager.delete).toHaveBeenCalledTimes(1);
  });
});
