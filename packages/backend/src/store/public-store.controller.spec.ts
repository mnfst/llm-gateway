import { NotFoundException } from '@nestjs/common';
import type { ModelItem } from 'manifest-shared';
import { PUBLIC_CATALOG_TTL_MS, PublicStoreController } from './public-store.controller';

const model = (id: string, maker: string): ModelItem => ({
  kind: 'model',
  id,
  name: id,
  maker,
  maker_name: maker,
  active: true,
  context_window: 1000,
  input_modalities: ['text'],
  output_modalities: ['text'],
  features: [],
  offers: [
    {
      provider: maker,
      provider_name: maker,
      auth_type: 'api_key',
      model: id,
      request_model: `${maker}/${id}`,
      input_price: 1,
      output_price: 2,
      context_window: 1000,
      connections: [{ id: 'conn-1', label: 'Work', active: true }],
    },
  ],
});

describe('PublicStoreController', () => {
  const listPublicModels = jest.fn(() => [
    model('anthropic/claude-opus', 'anthropic'),
    model('openai/gpt-5', 'openai'),
  ]);
  let controller: PublicStoreController;
  let version: number | null = 1;

  beforeEach(() => {
    jest.useFakeTimers();
    listPublicModels.mockClear();
    version = 1;
    controller = new PublicStoreController(
      { listPublicModels } as never,
      { version: () => version } as never,
    );
  });

  afterEach(() => jest.useRealTimers());

  it('lists the catalogue without anything an account adds', () => {
    const { models } = controller.listModels({});
    expect(models.map((m) => m.id)).toEqual(['anthropic/claude-opus', 'openai/gpt-5']);
    expect(JSON.stringify(models)).not.toMatch(/conn-1|Work|request_model|"active"/);
  });

  it('narrows the list with the same filters as the dashboard', () => {
    const { models } = controller.listModels({ maker: ['openai'] });
    expect(models.map((m) => m.id)).toEqual(['openai/gpt-5']);
  });

  it('serves one model, or 404', () => {
    expect(controller.getModel('anthropic', 'claude-opus').id).toBe('anthropic/claude-opus');
    expect(() => controller.getModel('anthropic', 'nope')).toThrow(NotFoundException);
  });

  it('builds the catalogue once per period for every caller', () => {
    controller.listModels({});
    controller.getModel('openai', 'gpt-5');
    expect(listPublicModels).toHaveBeenCalledTimes(1);
    jest.advanceTimersByTime(PUBLIC_CATALOG_TTL_MS);
    controller.listModels({});
    expect(listPublicModels).toHaveBeenCalledTimes(2);
  });

  it('builds it again as soon as a new model catalog version loads', () => {
    controller.listModels({});
    version = 2;
    controller.listModels({});
    controller.listModels({});
    expect(listPublicModels).toHaveBeenCalledTimes(2);
  });
});
