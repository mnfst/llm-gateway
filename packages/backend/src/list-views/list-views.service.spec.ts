import { ListViewsService } from './list-views.service';

describe('ListViewsService', () => {
  function setup() {
    const repo = {
      findOne: jest.fn().mockResolvedValue(null),
      upsert: jest.fn().mockResolvedValue(undefined),
      delete: jest.fn().mockResolvedValue(undefined),
    };
    return { repo, service: new ListViewsService(repo as never) };
  }

  it('reads null while the tenant kept the default columns', async () => {
    const { repo, service } = setup();
    await expect(service.get('t1', 'keys')).resolves.toBeNull();
    expect(repo.findOne).toHaveBeenCalledWith({ where: { tenant_id: 't1', list: 'keys' } });
  });

  it('reads the saved columns', async () => {
    const { repo, service } = setup();
    repo.findOne.mockResolvedValueOnce({ columns: [{ id: 'key' }] });
    await expect(service.get('t1', 'keys')).resolves.toEqual([{ id: 'key' }]);
  });

  it('saves the columns of one list of one tenant', async () => {
    const { repo, service } = setup();
    await service.save('t1', 'requests', [{ id: 'status' }]);
    expect(repo.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        tenant_id: 't1',
        list: 'requests',
        columns: [{ id: 'status' }],
        updated_at: expect.any(String),
      }),
      ['tenant_id', 'list'],
    );
  });

  it('resets a list by deleting its row', async () => {
    const { repo, service } = setup();
    await service.reset('t1', 'keys');
    expect(repo.delete).toHaveBeenCalledWith({ tenant_id: 't1', list: 'keys' });
  });
});
