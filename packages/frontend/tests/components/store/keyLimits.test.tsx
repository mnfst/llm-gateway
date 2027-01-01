import { fireEvent, render, screen, waitFor } from '@solidjs/testing-library';
import { createMemoryHistory, MemoryRouter, Route } from '@solidjs/router';
import type { AllowedModel, KeyLimit, ModelItem } from 'manifest-shared';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const api = vi.hoisted(() => ({
  getKeyLimits: vi.fn(),
  changeKeyLimits: vi.fn(),
  getStoreModels: vi.fn(),
  getModelKeys: vi.fn(),
  getModelUses: vi.fn(),
  undoReplace: vi.fn(),
  success: vi.fn(),
}));
vi.mock('../../../src/services/api/store.js', () => api);
vi.mock('../../../src/services/toast-store.js', () => ({ toast: { success: api.success } }));

import LimitModelsPanel from '../../../src/components/store/LimitModelsPanel';
import ShareModelsPanel from '../../../src/components/store/ShareModelsPanel';
import { announceModels, keyCount } from '../../../src/services/key-limits';
import { usePanel } from '../../../src/services/panel';
import type { StoreData } from '../../../src/services/store-data';

const entry = (model: string, provider = 'openai'): AllowedModel => ({
  provider,
  authType: 'api_key',
  model,
});
const [A, B, OFF] = [entry('a'), entry('b', 'custom:1'), entry('off')];
const key = (name: string, allowed: AllowedModel[] | null, routed: AllowedModel[] = []) => ({
  name,
  display_name: name.toUpperCase(),
  allowed,
  routed,
});
const MODELS = [
  { ...A, name: 'a', active: true },
  { ...B, name: 'b', active: true },
  { ...OFF, name: 'off', active: false },
  { ...entry('hidden'), name: 'hidden', active: false },
];
const ITEMS = [
  {
    name: 'Model A',
    maker_name: 'OpenAI',
    features: [],
    offers: [{ provider: 'openai', provider_name: 'OpenAI', auth_type: 'api_key', model: 'a' }],
  },
] as unknown as ModelItem[];

const onSaved = vi.fn();
function show(value: string) {
  const history = createMemoryHistory();
  history.set({ value });
  const store = {
    connections: () => [{ id: 'c1', provider: 'openai', authType: 'api_key' }],
  } as unknown as StoreData;
  render(() => (
    <MemoryRouter history={history}>
      <Route
        path="/keys"
        component={() => {
          const panel = usePanel();
          return (
            <>
              <LimitModelsPanel panel={panel} onSaved={onSaved} />
              <ShareModelsPanel panel={panel} store={store} />
              <button onClick={() => panel.push('limit', 'one')}>deeper</button>
              <button onClick={() => panel.push('share', 'c1:a')}>share</button>
            </>
          );
        }}
      />
    </MemoryRouter>
  ));
  return history;
}
const limits = (...keys: KeyLimit[]) =>
  api.getKeyLimits.mockResolvedValue({ keys, models: MODELS });
const click = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }));
const radio = (name: RegExp) => screen.findByRole('radio', { name }) as Promise<HTMLInputElement>;
const box = (name: RegExp) => screen.getByRole('checkbox', { name }) as HTMLInputElement;
const lastToast = () => api.success.mock.calls.at(-1)!;

beforeEach(() => {
  for (const mock of [...Object.values(api), onSaved]) mock.mockReset();
  api.changeKeyLimits.mockResolvedValue({ updated: 1, changes: [], undo: null });
  api.getStoreModels.mockResolvedValue(ITEMS);
  api.getModelUses.mockResolvedValue({ uses: [], keys: [], choices: [] });
  api.undoReplace.mockResolvedValue(undefined);
});

describe('LimitModelsPanel', () => {
  it('starts from the models the key uses, saves the limit, and undoes it', async () => {
    limits(key('one', null, [A]));
    const history = show('/keys?panel=limit:one');
    expect((await radio(/Every model that is on/)).checked).toBe(true);
    expect(screen.getByRole('heading').textContent).toContain('Models of ONE');
    expect(screen.queryByRole('checkbox')).toBeNull();
    click('Done');
    await waitFor(() => expect(history.get()).toBe('/keys'));
    history.set({ value: '/keys?panel=limit:one' });

    fireEvent.click(await radio(/Only the models I pick/));
    expect(box(/Model A.*OpenAI · Pay per use/).checked).toBe(true);
    expect(box(/^b/).checked).toBe(false);
    // A model the account turned off is not offered.
    expect(screen.queryByRole('checkbox', { name: /off|hidden/ })).toBeNull();
    expect(screen.getByText(/stay off for a limited key/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Reset' })).toBeNull();
    click('Select all');
    click('Unselect all');
    fireEvent.click(box(/^b/));
    click('Save');
    await waitFor(() => expect(history.get()).toBe('/keys'));
    expect(api.changeKeyLimits).toHaveBeenCalledWith(['one'], { models: [B] }, {});
    expect(onSaved).toHaveBeenCalledTimes(1);
    const [message, , undo] = lastToast();
    expect(message).toBe('1 key limited to 1 model');
    undo.run();
    await waitFor(() => expect(onSaved).toHaveBeenCalledTimes(2));
    expect(api.changeKeyLimits).toHaveBeenLastCalledWith(
      ['one'],
      { models: null },
      { without_replacement: true },
    );
  });

  it('gives several keys one limit, and each its own back', async () => {
    limits(key('one', [A, OFF]), key('two', null, [B]), key('three', [OFF, A]));
    show('/keys?panel=limit:one,two,three');
    expect(await screen.findByText(/different limits now/)).toBeTruthy();
    expect(screen.getByText('ONE, TWO, THREE')).toBeTruthy();
    expect(box(/off.*Turned off in the account/).checked).toBe(true);
    // Nothing was touched, but the keys still differ: saving makes sense.
    click('Save');
    await waitFor(() => expect(api.success).toHaveBeenCalled());
    expect(api.changeKeyLimits.mock.calls[0]![1].models).toHaveLength(3);
    expect(lastToast()[0]).toBe('3 keys limited to 3 models');
    api.changeKeyLimits.mockRejectedValue(new Error('down'));
    lastToast()[2].run();
    await waitFor(() => expect(onSaved).toHaveBeenCalledTimes(2));
    expect(api.changeKeyLimits).toHaveBeenCalledWith(
      ['two'],
      { models: null },
      { without_replacement: true },
    );
  });

  it('removes a limit, keeps the draft when saving fails, and discards it', async () => {
    limits(key('one', [A]), key('two', [A]));
    api.getStoreModels.mockRejectedValue(new Error('down'));
    show('/keys?panel=limit:one,two');
    fireEvent.click(await radio(/Every model that is on/));
    api.changeKeyLimits.mockRejectedValueOnce(new Error('down'));
    click('Save');
    await waitFor(() => expect(api.changeKeyLimits).toHaveBeenCalled());
    expect(api.success).not.toHaveBeenCalled();
    click('Discard');
    expect((await radio(/Only the models/)).checked).toBe(true);
    fireEvent.click(await radio(/Every model that is on/));
    click(/Close/);
    const question = await screen.findByRole('dialog', { name: 'Discard your changes?' });
    fireEvent.click(question.querySelector('.btn--danger')!);
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('says so when a limit is gone from every key', async () => {
    limits(key('one', [A]));
    show('/keys?panel=limit:one');
    fireEvent.click(await radio(/Every model that is on/));
    click('Save');
    await waitFor(() => expect(api.success).toHaveBeenCalled());
    expect(lastToast()[0]).toBe('1 key can use every model that is on');
  });

  it('asks to fix a route the limit takes away, then replaces it in the same save', async () => {
    const choice = (allowed: AllowedModel) => ({
      ...allowed,
      item_id: `${allowed.provider}/${allowed.model}`,
      name: allowed.model,
      provider_name: 'OpenAI',
      connections: ['c1'],
      context_window: null,
      features: [],
      output_modalities: null,
      input_price: 1,
      output_price: 1,
      compare_price: 1,
    });
    const ref = {
      key: 'one',
      where: 'tier',
      where_name: 'default',
      role: 'primary',
      position: 0,
      route: A,
    };
    api.getModelUses.mockResolvedValue({
      uses: [
        {
          ...ref,
          live: true,
          listed: A,
          item_id: 'openai/a',
          name: 'a',
          requests: null,
          has_params: false,
        },
      ],
      keys: [
        { name: 'one', display_name: 'ONE', platform: null, allowed: null, connections: ['c1'] },
      ],
      choices: [choice(A), choice(B)],
    });
    api.changeKeyLimits.mockResolvedValue({
      updated: 1,
      changes: [ref],
      undo: { rules: ['r'], redirects: [] },
    });
    limits(key('one', null, [A]));
    show('/keys?panel=limit:one');
    fireEvent.click(await radio(/Only the models I pick/));
    await waitFor(() => expect(api.getModelUses).toHaveBeenCalledWith({}));
    click('Unselect all');
    fireEvent.click(box(/^b/));
    await waitFor(() =>
      expect(screen.getByRole('status').textContent).toBe('+0 added · −1 removed⚠ ONE uses 1'),
    );
    click('Fix 1 issue');
    expect(screen.getByRole('heading').textContent).toContain('Fix 1 issue');
    click('Done');
    click('Save');
    await waitFor(() => expect(api.success).toHaveBeenCalled());
    expect(api.changeKeyLimits).toHaveBeenCalledWith(
      ['one'],
      { models: [B] },
      {
        replacements: [{ ...ref, to: B }],
      },
    );
    expect(lastToast()[0]).toBe('1 key limited to 1 model · 1 use replaced');
    lastToast()[2].run();
    await waitFor(() =>
      expect(api.undoReplace).toHaveBeenCalledWith({ rules: ['r'], redirects: [] }),
    );
  });

  it('can be tried again when it does not load, and goes back', async () => {
    api.getKeyLimits.mockRejectedValueOnce(new Error('down'));
    show('/keys?panel=limit:one');
    limits(key('one', null));
    fireEvent.click(await screen.findByRole('button', { name: 'Retry' }));
    expect(await radio(/Every model that is on/)).toBeTruthy();
    click('deeper');
    expect(await screen.findByRole('button', { name: /Back/ })).toBeTruthy();
  });
});

describe('ShareModelsPanel', () => {
  it('adds the models to the limited keys that lack them, and takes them back', async () => {
    limits(key('free', null), key('has', [A]), key('one', [B]), key('two', []));
    const history = show('/keys?panel=share:c1:a');
    expect(await screen.findByRole('button', { name: 'Add to 2 keys' })).toBeTruthy();
    expect(screen.queryByRole('checkbox', { name: /FREE|HAS/ })).toBeNull();
    fireEvent.click(box(/TWO/));
    fireEvent.click(box(/TWO/));
    fireEvent.click(box(/TWO/));
    api.changeKeyLimits.mockRejectedValueOnce(new Error('down'));
    click('Add to 1 key');
    await waitFor(() => expect(api.changeKeyLimits).toHaveBeenCalled());
    expect(history.get()).toContain('share');
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Add to 1 key' })).toHaveProperty(
        'disabled',
        false,
      ),
    );
    click('Add to 1 key');
    await waitFor(() => expect(history.get()).toBe('/keys'));
    expect(api.changeKeyLimits).toHaveBeenLastCalledWith(['one'], { add: [A] });
    lastToast()[2].run();
    expect(api.changeKeyLimits).toHaveBeenLastCalledWith(
      ['one'],
      { models: [B] },
      { without_replacement: true },
    );
    api.changeKeyLimits.mockRejectedValueOnce(new Error('down'));
    lastToast()[2].run();
  });

  it('has nothing to add when they have it, and says when it does not load', async () => {
    limits(key('has', [A]));
    show('/keys?panel=share:c1:a');
    expect(await screen.findByText('Every limited key has these models.')).toBeTruthy();
    click('share');
    expect(await screen.findByRole('button', { name: /Back/ })).toBeTruthy();
  });

  it('knows no model of a connection that is gone', async () => {
    api.getKeyLimits.mockRejectedValue(new Error('down'));
    show('/keys?panel=share:gone:a');
    expect(await screen.findByText('The keys could not be loaded.')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Add to 0 keys' })).toHaveProperty('disabled', true);
  });
});

describe('announceModels', () => {
  const show = vi.fn();
  const say = (over: object = {}) =>
    announceModels({
      message: 'A is on',
      itemId: 'o/a',
      share: { connectionId: 'c1', models: ['a'] },
      panel: { show } as never,
      ...over,
    });
  const modelKey = (can_use: boolean, limited: boolean) => ({ can_use, limited });

  it('says only that it is done when no key is left out', async () => {
    api.getModelKeys.mockResolvedValue([modelKey(true, false), modelKey(true, true)]);
    await say();
    expect(api.success).toHaveBeenCalledWith('A is on', undefined);
    api.getModelKeys.mockRejectedValue(new Error('down'));
    await say();
    await say({ itemId: undefined });
    expect(api.success).toHaveBeenCalledTimes(3);
  });

  it('says which keys get it, and opens the ones that do not', async () => {
    const undo = vi.fn();
    api.getModelKeys.mockResolvedValue([modelKey(true, false), modelKey(false, true)]);
    await say({ undo });
    const [message, , add, back] = lastToast();
    expect(message).toBe('A is on. 1 key can use it now, 1 limited key is unchanged.');
    add.run();
    expect(show).toHaveBeenCalledWith('share', 'c1:a');
    back.run();
    expect(undo).toHaveBeenCalled();
    api.getModelKeys.mockResolvedValue([modelKey(false, true), modelKey(false, true)]);
    await say({ share: { connectionId: 'c1', models: ['a', 'b'] } });
    expect(lastToast()[0]).toContain('A is on. 2 limited keys are unchanged.');
    api.getModelKeys.mockResolvedValue([modelKey(true, false), modelKey(false, true)]);
    await say({ share: { connectionId: 'c1', models: ['a', 'b'] } });
    expect(lastToast()[0]).toContain('1 key can use them now');
    expect(keyCount(2)).toBe('2 keys');
  });
});
