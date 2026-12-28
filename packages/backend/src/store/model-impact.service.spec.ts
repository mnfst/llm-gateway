import { ConflictException } from '@nestjs/common';
import type { ModelUse, ReplacementChoice } from 'manifest-shared';
import { ModelImpactService } from './model-impact.service';

const choice = (model: string, connections: string[]): ReplacementChoice => ({
  provider: 'openai',
  authType: 'api_key',
  model,
  item_id: `openai/${model}`,
  name: model,
  provider_name: 'OpenAI',
  connections,
  context_window: null,
  features: [],
  output_modalities: null,
  input_price: 1,
  output_price: 1,
  compare_price: 1,
});
const listed = (model: string) => ({ provider: 'openai', authType: 'api_key' as const, model });
const use = (model: string): ModelUse => ({
  key: 'hermes',
  where: 'tier',
  where_name: 'default',
  role: 'primary',
  position: 0,
  live: true,
  route: listed(model),
  listed: listed(model),
  item_id: `openai/${model}`,
  name: model,
  requests: null,
  has_params: false,
});
const key = {
  name: 'hermes',
  display_name: 'Hermes',
  platform: null,
  allowed: null,
  connections: ['c1'],
};
const account = {
  uses: [use('a')],
  keys: [key],
  choices: [choice('a', ['c1']), choice('b', ['c1'])],
  agentIds: new Map([['hermes', 'ag-1']]),
};
const after = { keys: [key], choices: [choice('a', []), choice('b', ['c1'])] };

describe('ModelImpactService', () => {
  const setup = () => {
    const uses = { load: jest.fn().mockResolvedValue(account) };
    const done = { changes: [{ key: 'hermes' }], undo: { rules: [], redirects: [] } };
    const replacing = { apply: jest.fn().mockResolvedValue(done), changed: jest.fn() };
    const service = new ModelImpactService(uses as never, replacing as never);
    return { service, uses, replacing, done };
  };
  const manager = {} as never;

  it('loads the account once the transaction holds its lock', async () => {
    const { service, uses } = setup();
    const order: string[] = [];
    const locking = {
      query: jest.fn(async () => {
        order.push('lock');
        return [];
      }),
    };
    uses.load.mockImplementation(async () => {
      order.push('load');
      return account;
    });
    expect(await service.load(locking as never, 't1')).toBe(account);
    expect(locking.query).toHaveBeenCalledWith('SELECT pg_advisory_xact_lock(hashtext($1))', [
      'model-impact:t1',
    ]);
    expect(order).toEqual(['lock', 'load']);
  });

  it('refuses a model no connection serves, even when nothing loses its model', async () => {
    const { service, replacing } = setup();
    const nothingLost = service.settle(manager, 't1', account as never, account as never, {
      replace_with: 'nobody/serves-this',
    });
    await expect(nothingLost).rejects.toThrow(
      'No connection of the account serves "nobody/serves-this".',
    );
    expect(replacing.apply).not.toHaveBeenCalled();
  });

  it('refuses a change that leaves a use without its model, and lists it', async () => {
    const { service, replacing } = setup();
    const refused = service.settle(manager, 't1', account as never, after);
    await expect(refused).rejects.toThrow(ConflictException);
    await refused.catch((error: ConflictException) => {
      const body = error.getResponse() as { message: string; uses: ModelUse[] };
      expect(body.message).toContain('leaves 1 use without a model');
      expect(body.uses).toEqual([use('a')]);
    });
    expect(replacing.apply).not.toHaveBeenCalled();
  });

  it('lets it through when told, or when nothing breaks', async () => {
    const { service } = setup();
    const none = { changes: [], undo: null, agentIds: [] };
    await expect(
      service.settle(manager, 't1', account as never, after, { without_replacement: true }),
    ).resolves.toEqual(none);
    await expect(service.settle(manager, 't1', account as never, account)).resolves.toEqual(none);
  });

  it('writes the replacements in the same transaction, one model for all or one per use', async () => {
    const { service, replacing, done } = setup();
    const next = { ...account, ...after };
    await expect(
      service.settle(manager, 't1', account as never, after, { replace_with: 'openai/b' }),
    ).resolves.toEqual({ ...done, agentIds: ['ag-1'] });
    const ref = {
      key: 'hermes',
      where: 'tier',
      where_name: 'default',
      role: 'primary',
      position: 0,
      route: listed('a'),
    };
    expect(replacing.apply).toHaveBeenCalledWith(manager, 't1', next, [
      { ...ref, to: listed('b') },
    ]);
    await service.settle(manager, 't1', account as never, after, { replace_with: null });
    expect(replacing.apply).toHaveBeenLastCalledWith(manager, 't1', next, [{ ...ref, to: null }]);
    const replacements = [{ ...ref, to: listed('b') }] as never;
    await service.settle(manager, 't1', account as never, after, { replacements });
    expect(replacing.apply).toHaveBeenLastCalledWith(manager, 't1', next, replacements);
  });

  it('tells the replicas only when something was replaced', () => {
    const { service, replacing } = setup();
    service.changed('t1', { changes: [], undo: null, agentIds: [] });
    expect(replacing.changed).not.toHaveBeenCalled();
    service.changed('t1', { changes: [], undo: null, agentIds: ['ag-1'] }, 'u1');
    expect(replacing.changed).toHaveBeenCalledWith('t1', ['ag-1'], 'u1');
  });
});
