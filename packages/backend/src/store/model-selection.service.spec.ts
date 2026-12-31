import { BadRequestException, NotFoundException } from '@nestjs/common';
import { ModelSelectionService } from './model-selection.service';

const row = (id: string, model_selection: object | null = null) => ({
  id,
  provider: 'openai',
  label: 'Work',
  model_selection,
});

describe('ModelSelectionService', () => {
  const setup = (rows: ReturnType<typeof row>[]) => {
    const manager = {
      findOne: jest.fn(
        async (_entity: unknown, { where }: { where: { id: string } }) =>
          rows.find((candidate) => candidate.id === where.id) ?? null,
      ),
      query: jest.fn(),
    };
    const transaction = jest.fn((work: (m: typeof manager) => Promise<void>) => work(manager));
    const discovery = {
      selectionOf: (p: { model_selection?: unknown }) => p.model_selection ?? null,
      listConnectionModels: jest
        .fn()
        .mockResolvedValue(
          rows.map((connection) => ({ connection, models: [{ id: 'a' }, { id: 'b' }] })),
        ),
    };
    const providers = { recalculateTiersForTenant: jest.fn() };
    const account = {
      keys: [],
      choices: [
        { model: 'a', connections: ['c1'] },
        { model: 'b', connections: ['c1'] },
      ],
    };
    const settled = {
      changes: [{ key: 'hermes' }],
      undo: { rules: [], redirects: [] },
      agentIds: ['ag'],
    };
    const impact = {
      load: jest.fn().mockResolvedValue(account),
      settle: jest.fn().mockResolvedValue(settled),
      changed: jest.fn(),
    };
    const service = new ModelSelectionService(
      { transaction } as never,
      discovery as never,
      providers as never,
      impact as never,
    );
    return { service, manager, providers, impact, account, settled };
  };
  const written = (manager: { query: jest.Mock }) =>
    manager.query.mock.calls.map(([, [selection, id]]) => [id, JSON.parse(selection)]);

  it('locks each connection of the tenant, writes it, then drops the caches', async () => {
    const { service, manager, providers } = setup([
      row('c2', { models: ['a'], initial: null, known: ['a'] }),
      row('c1'),
    ]);
    await service.apply('t1', [
      { connection_id: 'c2', activate: ['b'] },
      { connection_id: 'c1', deactivate: ['a'] },
    ]);
    expect(manager.findOne.mock.calls.map(([, options]) => options)).toEqual(
      ['c1', 'c2'].map((id) => ({
        where: { id, tenant_id: 't1', is_active: true },
        lock: { mode: 'pessimistic_write' },
      })),
    );
    expect(written(manager)).toEqual([
      ['c1', { models: ['b'], initial: null, known: ['a', 'b'] }],
      ['c2', { models: ['a', 'b'], initial: null, known: ['a', 'b'] }],
    ]);
    expect(providers.recalculateTiersForTenant).toHaveBeenCalledWith('t1');
  });

  it('goes back to every model', async () => {
    const { service, manager, impact } = setup([
      row('c1', { models: [], initial: null, known: [] }),
    ]);
    expect(await service.apply('t1', [{ connection_id: 'c1', models: null }])).toEqual({
      changes: [],
      undo: null,
    });
    expect(written(manager)).toEqual([['c1', null]]);
    // Nothing is turned off: no key can lose its model.
    expect(impact.load).not.toHaveBeenCalled();
    expect(impact.changed).toHaveBeenCalledWith(
      't1',
      { changes: [], undo: null, agentIds: [] },
      undefined,
    );
  });

  it('checks what a model turned off breaks, in the same transaction, with the fix asked', async () => {
    const { service, manager, impact, account, settled } = setup([row('c1')]);
    const fix = { without_replacement: true };
    expect(await service.apply('t1', [{ connection_id: 'c1', models: ['b'] }], fix, 'u1')).toEqual({
      changes: settled.changes,
      undo: settled.undo,
    });
    expect(impact.load).toHaveBeenCalledWith(manager, 't1');
    expect(impact.settle).toHaveBeenCalledWith(
      manager,
      't1',
      account,
      { keys: [], choices: [{ model: 'a', connections: [] }, account.choices[1]] },
      fix,
    );
    expect(impact.changed).toHaveBeenCalledWith('t1', settled, 'u1');
  });

  it('refuses a connection it does not know, and keeps the caches', async () => {
    const { service, providers } = setup([row('c1')]);
    await expect(service.apply('t1', [{ connection_id: 'nope' }])).rejects.toThrow(
      NotFoundException,
    );
    expect(providers.recalculateTiersForTenant).not.toHaveBeenCalled();
  });

  it('refuses a model the connection does not list, unless it is only turned off', async () => {
    const gone = { models: ['a', 'gone'], initial: null, known: ['a', 'gone'] };
    const { service, manager } = setup([row('c1', gone)]);
    await expect(
      service.apply('t1', [{ connection_id: 'c1', models: ['a', 'typo'], activate: ['b'] }]),
    ).rejects.toThrow(
      new BadRequestException('The connection "Work" (openai) does not list: typo'),
    );
    await service.apply('t1', [{ connection_id: 'c1', deactivate: ['gone'] }]);
    expect(written(manager)).toEqual([['c1', { models: ['a'], initial: null, known: ['a', 'b'] }]]);
  });
});

describe('ModelSelectionService.read', () => {
  const connection = {
    id: 'c1',
    provider: 'openai',
    auth_type: 'api_key',
    label: 'Work',
    model_selection: { models: ['a'], initial: null, known: ['a'] },
  };
  const models = [{ id: 'a', displayName: 'A' }, { id: 'b' }];
  const service = new ModelSelectionService(
    {} as never,
    {
      selectionOf: (p: { model_selection?: unknown }) => p.model_selection ?? null,
      listConnectionModels: jest.fn().mockResolvedValue([{ connection, models }]),
    } as never,
    {} as never,
    {} as never,
  );

  it('says which models are used, and which are new', async () => {
    expect((await service.read('t1', 'c1'))!.models).toEqual([
      { id: 'a', name: 'A', active: true, is_new: false },
      { id: 'b', name: 'b', active: false, is_new: true },
    ]);
    expect(await service.read('t1', 'c2')).toBeNull();
    expect(await service.read(null, 'c1')).toBeNull();
  });
});
