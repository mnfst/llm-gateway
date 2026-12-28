import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ModelItem, ModelUses, StoreOffer } from 'manifest-shared';

const api = vi.hoisted(() => ({
  changeModelSelection: vi.fn(),
  getModelUses: vi.fn(),
  getModelKeys: vi.fn(),
  success: vi.fn(),
}));
vi.mock('../../src/services/api/store.js', () => api);
vi.mock('../../src/services/toast-store.js', () => ({ toast: { success: api.success } }));

import { TURN_OFF, turnOffOffer, turnOffView, turnOnOffer } from '../../src/services/offer-switch';

const offer: StoreOffer = {
  provider: 'openai',
  provider_name: 'OpenAI',
  auth_type: 'api_key',
  model: 'gpt-5',
  request_model: null,
  input_price: 1,
  output_price: 2,
  context_window: null,
  connections: [
    { id: 'c1', label: 'Main', active: true },
    { id: 'c2', label: 'Work', active: false },
  ],
};
const item = { id: 'openai/gpt-5', name: 'GPT-5', offers: [offer] } as unknown as ModelItem;
const panel = { show: vi.fn() };
const openModels = vi.fn();

/** One key whose default route names gpt-5 through c1. */
const uses = (live: boolean): ModelUses =>
  ({
    keys: [
      { name: 'k', display_name: 'k', platform: null, allowed: null, connections: ['c1', 'c2'] },
    ],
    choices: [{ provider: 'openai', authType: 'api_key', model: 'gpt-5', connections: ['c1'] }],
    uses: [
      {
        key: 'k',
        route: { provider: 'openai', authType: 'api_key', model: 'gpt-5' },
        listed: { provider: 'openai', authType: 'api_key', model: 'gpt-5' },
        item_id: 'openai/gpt-5',
        name: 'GPT-5',
        where: 'tier',
        where_name: 'default',
        role: 'primary',
        position: 0,
        live,
        requests: null,
        has_params: false,
      },
    ],
  }) as unknown as ModelUses;

beforeEach(() => {
  vi.clearAllMocks();
  api.changeModelSelection.mockResolvedValue(undefined);
  api.getModelKeys.mockResolvedValue([]);
});

describe('offer switch', () => {
  it('names the turn-off view after the connection', () => {
    expect(turnOffView('c1', 'a:b')).toBe(`c1${TURN_OFF}:a:b`);
  });

  it('turns a model on with every connection of its offer, with an undo', async () => {
    await turnOnOffer(item, offer, panel as never);
    expect(api.changeModelSelection).toHaveBeenCalledWith([
      { connection_id: 'c1', activate: ['gpt-5'] },
      { connection_id: 'c2', activate: ['gpt-5'] },
    ]);
    await vi.waitFor(() => expect(api.success).toHaveBeenCalled());
    api.success.mock.calls[0]![2].run();
    expect(api.changeModelSelection).toHaveBeenLastCalledWith([
      { connection_id: 'c1', deactivate: ['gpt-5'] },
      { connection_id: 'c2', deactivate: ['gpt-5'] },
    ]);
  });

  it('turns a model off where no route needs it, with an undo', async () => {
    api.getModelUses.mockResolvedValue(uses(false));
    expect(await turnOffOffer(item, offer, openModels)).toBe(true);
    expect(api.getModelUses).toHaveBeenCalledWith({ model: 'openai/gpt-5' });
    expect(api.changeModelSelection).toHaveBeenCalledWith([
      { connection_id: 'c1', deactivate: ['gpt-5'] },
    ]);
    expect(api.success.mock.calls[0]![0]).toBe('GPT-5 is off with OpenAI');
    api.success.mock.calls[0]![2].run();
    expect(api.changeModelSelection).toHaveBeenLastCalledWith([
      { connection_id: 'c1', activate: ['gpt-5'] },
    ]);
    expect(openModels).not.toHaveBeenCalled();
  });

  it('sends nothing when a route would lose the model, and opens its connection instead', async () => {
    api.getModelUses.mockResolvedValue(uses(true));
    expect(await turnOffOffer(item, offer, openModels)).toBe(false);
    expect(openModels).toHaveBeenCalledWith(turnOffView('c1', 'gpt-5'));
    expect(api.changeModelSelection).not.toHaveBeenCalled();
  });

  it('leaves the check to the server when the uses cannot be read', async () => {
    api.getModelUses.mockRejectedValue(new Error('down'));
    expect(await turnOffOffer(item, offer, openModels)).toBe(true);
    expect(api.changeModelSelection).toHaveBeenCalled();
  });
});
