import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';
import type { DataSource } from 'typeorm';
import type { AgentListCacheService } from '../common/services/agent-list-cache.service';
import type { IngestEventBusService } from '../common/services/ingest-event-bus.service';
import type { ModelDiscoveryService } from '../model-discovery/model-discovery.service';
import type { RouteUsagesService } from '../routing/routing-core/route-usages.service';
import type { RoutingCacheService } from '../routing/routing-core/routing-cache.service';
import { KeyLimitsDto, KeyLimitsQueryDto } from './dto/key-limits.dto';
import { KeyLimitsController } from './key-limits.controller';
import { KeyLimitsService } from './key-limits.service';

const A = { provider: 'openai', authType: 'api_key' as const, model: 'a' };
const B = { ...A, model: 'b' };
const GONE = { ...A, model: 'gone' };

function build(
  agents: { id: string; name: string; display_name?: string; allowed_models: unknown }[],
) {
  const rows = agents.map((agent) => ({ display_name: null, ...agent }));
  const builder: Record<string, jest.Mock> = {};
  for (const name of ['setLock', 'where', 'andWhere', 'orderBy']) {
    builder[name] = jest.fn(() => builder);
  }
  builder.getMany = jest.fn().mockResolvedValue(rows);
  const query = jest.fn().mockResolvedValue(undefined);
  const manager = { getRepository: () => ({ createQueryBuilder: () => builder }), query };
  const discovery = {
    selectionOf: (p: { model_selection?: unknown }) => p.model_selection ?? null,
    listConnectionModels: jest.fn().mockResolvedValue([
      {
        connection: {
          auth_type: 'api_key',
          model_selection: { models: ['a'], initial: null, known: ['a', 'b'] },
        },
        models: [
          { id: 'a', displayName: 'Model A', provider: 'openai', authType: 'api_key' },
          { id: 'b', displayName: '', provider: 'openai' },
        ],
      },
      {
        connection: {
          auth_type: 'api_key',
          model_selection: { models: [], initial: null, known: ['a'] },
        },
        models: [{ id: 'a', displayName: 'Model A', provider: 'openai', authType: 'api_key' }],
      },
    ]),
  };
  const usage = (agentId: string, live: boolean, model: string) => ({
    agentId,
    live,
    route: { ...A, model, keyLabel: 'Work' },
  });
  const routes = {
    load: jest.fn().mockResolvedValue({
      agents: new Map(rows.map((row) => [row.id, row])),
      usages: [usage('1', true, 'a'), usage('1', true, 'a'), usage('1', false, 'b')],
    }),
  };
  const cache = { invalidateAgent: jest.fn() };
  const list = { invalidate: jest.fn().mockResolvedValue(undefined) };
  const bus = { emit: jest.fn() };
  const account = { keys: [{ name: 'one', allowed: null }], choices: [] };
  const settled = {
    changes: [{ key: 'one' }],
    undo: { rules: [], redirects: [] },
    agentIds: ['1'],
  };
  const impact = {
    load: jest.fn().mockResolvedValue(account),
    settle: jest.fn().mockResolvedValue(settled),
    changed: jest.fn(),
  };
  const service = new KeyLimitsService(
    { transaction: (run: (m: unknown) => unknown) => run(manager) } as unknown as DataSource,
    discovery as unknown as ModelDiscoveryService,
    routes as unknown as RouteUsagesService,
    cache as unknown as RoutingCacheService,
    list as unknown as AgentListCacheService,
    bus as unknown as IngestEventBusService,
    impact as never,
  );
  return { service, query, cache, list, bus, impact, account, settled, manager };
}

describe('KeyLimitsService', () => {
  it('reads the limits, the models in use, and keeps a model the account lost', async () => {
    const { service } = build([
      { id: '1', name: 'one', display_name: 'One', allowed_models: [A, GONE] },
      { id: '2', name: 'two', allowed_models: null },
    ]);
    const { keys, models } = await service.read('t');
    expect(keys).toEqual([
      { name: 'one', display_name: 'One', allowed: [A, GONE], routed: [A] },
      { name: 'two', display_name: 'two', allowed: null, routed: [] },
    ]);
    expect(models).toEqual([
      { ...A, name: 'Model A', active: true },
      { ...B, name: 'b', active: false },
      { ...GONE, name: 'gone', active: false },
    ]);
    expect((await service.read('t', ['two'])).keys).toHaveLength(1);
    await expect(service.read('t', ['nope', 'other'])).rejects.toThrow('Keys "nope", "other"');
  });

  it('has nothing to read or change without an account', async () => {
    const { service } = build([]);
    await expect(service.read(null)).resolves.toEqual({ keys: [], models: [] });
    await expect(service.read(null, ['one'])).rejects.toThrow('Key "one" not found');
    await expect(service.apply(null, ['one'], { models: null })).rejects.toThrow('not found');
  });

  it('changes every key at once and tells every reader', async () => {
    const { service, query, cache, list, bus, impact, account, settled, manager } = build([
      { id: '1', name: 'one', allowed_models: [GONE] },
      { id: '2', name: 'two', allowed_models: null },
    ]);
    const change = { add: [B], remove: [GONE] };
    const fix = { replace_with: 'openai/b' };
    await expect(service.apply('t', ['one', 'two'], change, 'u', fix)).resolves.toEqual({
      updated: 2,
      changes: settled.changes,
      undo: settled.undo,
    });
    // The new limits are checked against the routes in the same transaction.
    expect(impact.settle).toHaveBeenCalledWith(
      manager,
      't',
      account,
      { keys: [{ name: 'one', allowed: [B] }], choices: [] },
      fix,
    );
    expect(impact.changed).toHaveBeenCalledWith('t', settled, 'u');
    expect(query.mock.calls.map(([, values]) => values)).toEqual([
      [JSON.stringify([B]), '1'],
      [JSON.stringify([A, B]), '2'],
    ]);
    expect(cache.invalidateAgent.mock.calls).toEqual([['1'], ['2']]);
    expect(list.invalidate).toHaveBeenCalledWith('t');
    expect(bus.emit).toHaveBeenCalledWith('t', 'agent', 'u');
  });

  it('refuses an empty change, an unknown key and an unknown model', async () => {
    const { service, query, impact } = build([{ id: '1', name: 'one', allowed_models: null }]);
    await expect(service.apply('t', ['one'], {})).rejects.toThrow('Send "models"');
    await expect(service.apply('t', ['one', 'x'], { models: null })).rejects.toThrow('Key "x"');
    await expect(service.apply('t', ['one'], { models: [GONE] })).rejects.toThrow(
      'gone (openai, api_key)',
    );
    expect(query).not.toHaveBeenCalled();
    impact.load.mockClear();
    await service.apply('t', ['one'], { models: null });
    expect(query).toHaveBeenCalledWith(expect.any(String), [null, '1']);
    // Removing a limit only widens what a key may use.
    expect(impact.load).not.toHaveBeenCalled();
  });
});

describe('KeyLimitsController', () => {
  it('passes the names and the change on', async () => {
    const limits = { read: jest.fn(), apply: jest.fn() };
    const controller = new KeyLimitsController(limits as unknown as KeyLimitsService);
    const ctx = { tenantId: 't', userId: 'u' };
    await controller.read(ctx, { agent: ['one'] });
    expect(limits.read).toHaveBeenCalledWith('t', ['one']);
    await controller.change(ctx, { agents: ['one', 'one'], add: [A], without_replacement: true });
    expect(limits.apply).toHaveBeenCalledWith('t', ['one'], { add: [A] }, 'u', {
      replacements: undefined,
      replace_with: undefined,
      without_replacement: true,
    });
  });
});

describe('the shape of a call', () => {
  it('reads one name or several', () => {
    const read = (agent: unknown) => plainToInstance(KeyLimitsQueryDto, { agent }).agent;
    expect(read('one')).toEqual(['one']);
    expect(read(['one', 'two'])).toEqual(['one', 'two']);
  });

  it('checks every model given', () => {
    const errors = (body: object) =>
      validateSync(plainToInstance(KeyLimitsDto, { agents: ['one'], ...body })).length;
    expect(errors({ models: null })).toBe(0);
    expect(errors({ models: [A], add: [A], remove: [A] })).toBe(0);
    expect(errors({ add: [{ ...A, authType: 'cash' }] })).toBe(1);
    expect(errors({ agents: [] })).toBe(1);
  });
});
