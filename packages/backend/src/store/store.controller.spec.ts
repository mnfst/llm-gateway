import { NotFoundException } from '@nestjs/common';
import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';
import { ListModelsQueryDto } from './dto/list-models-query.dto';
import { StoreUsageService } from './store-usage.service';
import { StoreController } from './store.controller';

const ctx = { tenantId: 't1', userId: 'u1' };
const MODEL = {
  id: 'openai/gpt-4o',
  name: 'GPT-4o',
  maker: 'openai',
  maker_name: 'OpenAI',
  active: true,
  features: [],
  offers: [{ provider: 'openai', auth_type: 'api_key', input_price: 2.5, connections: [] }],
};

describe('StoreController', () => {
  const catalog = {
    listModels: jest.fn().mockResolvedValue([MODEL]),
    findModel: jest.fn(async (_t: string, id: string) => (id === MODEL.id ? MODEL : null)),
  };
  const usage = { getUsage: jest.fn().mockResolvedValue({ models: [], connections: [] }) };
  const keys = {
    listKeys: jest.fn(async (_t: string, id: string) => (id === MODEL.id ? [] : null)),
  };
  const selection = { apply: jest.fn().mockResolvedValue({ changes: [], undo: null }) };
  const overview = {
    getOverview: jest.fn(async (_t: string, id: string) =>
      id === MODEL.id ? { range: '30d' } : null,
    ),
  };
  const controller = new StoreController(
    catalog as never,
    usage as never,
    keys as never,
    selection as never,
    overview as never,
  );

  it('filters the account’s list with the query', async () => {
    const query = (raw: object) => plainToInstance(ListModelsQueryDto, raw);
    expect((await controller.listModels(ctx, query({}))).models).toEqual([MODEL]);
    expect((await controller.listModels(ctx, query({ active: 'false' }))).models).toEqual([]);
    expect(
      (
        await controller.listModels(
          ctx,
          query({ provider: 'openai', max_input_price: '3', auth_type: 'api_key' }),
        )
      ).models,
    ).toEqual([MODEL]);
    expect(validateSync(query({ active: 'maybe' }))).toHaveLength(1);
    expect(
      validateSync(query({ active: 'true', maker: ['a', 'b'], min_context: '1', output: 'image' })),
    ).toHaveLength(0);
  });

  it('reads one model, and answers 404 for an unknown one', async () => {
    expect(await controller.getModel(ctx, 'openai', 'gpt-4o')).toBe(MODEL);
    await expect(controller.getModel(ctx, 'openai', 'nope')).rejects.toThrow(NotFoundException);
  });

  it('reads the keys of one model, and answers 404 for an unknown one', async () => {
    expect(await controller.listKeys(ctx, 'openai', 'gpt-4o')).toEqual({ keys: [] });
    expect(keys.listKeys).toHaveBeenCalledWith('t1', 'openai/gpt-4o');
    await expect(controller.listKeys(ctx, 'openai', 'nope')).rejects.toThrow(NotFoundException);
  });

  it('reads the usage of one model, and answers 404 for an unknown one', async () => {
    const query = { range: '7d' as const, connection: 'c1' };
    expect(await controller.getOverview(ctx, 'openai', 'gpt-4o', query)).toEqual({ range: '30d' });
    expect(overview.getOverview).toHaveBeenCalledWith('t1', 'openai/gpt-4o', query);
    await expect(controller.getOverview(ctx, 'openai', 'nope', {})).rejects.toThrow(
      NotFoundException,
    );
  });

  it('changes the models in use, for an account that has connections', async () => {
    const changes = [{ connection_id: 'c1', activate: ['gpt-4o'] }];
    expect(await controller.changeSelection(ctx, { changes, replace_with: null })).toEqual({
      ok: true,
      changes: [],
      undo: null,
    });
    expect(selection.apply).toHaveBeenCalledWith('t1', changes, { replace_with: null }, ctx.userId);
    await expect(
      controller.changeSelection({ tenantId: null, userId: 'u1' }, { changes }),
    ).rejects.toThrow(NotFoundException);
  });

  it('reads usage for the tenant', async () => {
    expect(await controller.listUsage(ctx)).toEqual({ models: [], connections: [] });
    expect(usage.getUsage).toHaveBeenCalledWith('t1');
  });
});

describe('StoreUsageService', () => {
  const row = {
    provider: 'openai',
    auth_type: 'api_key',
    model: 'gpt-4o',
    connection_id: 'c1',
    attempts: '3',
    succeeded: '2',
    tokens: '30',
    cost: '1.5',
    last_used_at: new Date(0),
    last_success_at: null as Date | null,
    last_refused_at: null as Date | null,
  };
  const setup = (rows: object[]) => {
    const query: Record<string, jest.Mock> = { getRawMany: jest.fn().mockResolvedValue(rows) };
    for (const method of ['select', 'addSelect', 'where', 'andWhere', 'groupBy', 'addGroupBy']) {
      query[method] = jest.fn().mockReturnValue(query);
    }
    const createQueryBuilder = jest.fn().mockReturnValue(query);
    const catalog = {
      listModels: jest
        .fn()
        .mockResolvedValue([
          { id: 'tencent/hy4', offers: [{ provider: 'ollama-cloud', model: 'hy4' }] },
        ]),
    };
    return {
      service: new StoreUsageService({ createQueryBuilder } as never, catalog as never),
      createQueryBuilder,
    };
  };

  it('has nothing to read without a tenant', async () => {
    const { service, createQueryBuilder } = setup([]);
    expect(await service.getUsage(null)).toEqual({ models: [], connections: [] });
    expect(createQueryBuilder).not.toHaveBeenCalled();
  });

  it('puts the providers of one model together, with dollars for API keys only', async () => {
    const { service } = setup([
      { ...row, auth_type: null },
      { ...row, auth_type: 'subscription', cost: null },
      { ...row, provider: 'openrouter', model: 'openai/gpt-4o' },
    ]);
    const [gpt, ...others] = (await service.getUsage('t1')).models;
    expect(others).toEqual([]);
    expect(gpt.id).toBe('openai/gpt-4o');
    expect(gpt.usage.map((u) => [u.provider, u.auth_type, u.cost_usd])).toEqual([
      ['openai', 'api_key', 1.5],
      ['openai', 'subscription', null],
      ['openrouter', 'api_key', 1.5],
    ]);
    expect(gpt.usage[0]).toMatchObject({ attempts: 3, succeeded: 2, tokens: 30 });
  });

  it('files a host name under the model the store puts it with', async () => {
    const { service } = setup([{ ...row, provider: 'ollama-cloud', model: 'hy4' }]);
    expect((await service.getUsage('t1')).models.map((model) => model.id)).toEqual(['tencent/hy4']);
  });

  it('totals each connection, with its last success and its last refusal', async () => {
    const { service } = setup([
      { ...row, last_success_at: new Date(5) },
      { ...row, model: null, last_used_at: new Date(9), last_refused_at: new Date(9) },
      { ...row, model: 'gpt-4o-mini', last_used_at: new Date(3), last_success_at: new Date(3) },
      { ...row, connection_id: 'c2', auth_type: 'subscription', cost: null },
      { ...row, connection_id: null, auth_type: null },
    ]);
    const { models, connections } = await service.getUsage('t1');
    expect(connections).toEqual([
      {
        connection_id: 'c1',
        auth_type: 'api_key',
        attempts: 9,
        succeeded: 6,
        tokens: 90,
        cost_usd: 4.5,
        last_used_at: new Date(9).toISOString(),
        last_success_at: new Date(5).toISOString(),
        last_refused_at: new Date(9).toISOString(),
      },
      expect.objectContaining({ connection_id: 'c2', cost_usd: null, last_success_at: null }),
    ]);
    // An attempt without a model counts for its connection only.
    expect(models.flatMap((model) => model.usage)).toHaveLength(4);
  });
});
