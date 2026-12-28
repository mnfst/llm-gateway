import { fireEvent, render, screen, waitFor } from '@solidjs/testing-library';
import { createMemoryHistory, MemoryRouter, Route } from '@solidjs/router';
import type { ConnectionModels } from 'manifest-shared';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const api = vi.hoisted(() => ({
  getConnectionModels: vi.fn(),
  saveConnectionModels: vi.fn(),
  getModelUses: vi.fn(),
  undoReplace: vi.fn(),
  success: vi.fn(),
}));
vi.mock('../../../src/services/api/store.js', () => api);
vi.mock('../../../src/services/toast-store.js', () => ({ toast: { success: api.success } }));

import ChooseModelsPanel from '../../../src/components/store/ChooseModelsPanel';
import { usePanel } from '../../../src/services/panel';
import type { StoreData } from '../../../src/services/store-data';

const model = (id: string, active: boolean, is_new = false) => ({
  id,
  name: id.toUpperCase(),
  active,
  is_new,
});
const SAVED: ConnectionModels = {
  connection_id: 'c1',
  provider: 'openai',
  auth_type: 'api_key',
  label: 'Default',
  all: false,
  initial: null,
  models: [model('a', true), model('b', false), model('x:1', false, true)],
};
const offer = (id: string, auth_type = 'api_key') => ({
  auth_type,
  model: id,
  input_price: 1,
  output_price: 2,
  connections: [{ id: 'c1' }],
});
const ITEMS = [
  { name: 'A', maker_name: 'O', features: ['tools'], context_window: 128000, offers: [offer('a')] },
  {
    name: 'B',
    maker_name: 'O',
    features: [],
    context_window: null,
    offers: [offer('b', 'subscription')],
  },
];
const reload = vi.fn();
let known: object[] = [];

function show(address = '/models?panel=models:c1') {
  const history = createMemoryHistory();
  history.set({ value: address });
  render(() => (
    <MemoryRouter history={history}>
      <Route
        path="/models"
        component={() => {
          const store = { all: () => ITEMS, connections: () => known, reload };
          const panel = usePanel();
          return <ChooseModelsPanel panel={panel} store={store as unknown as StoreData} />;
        }}
      />
    </MemoryRouter>
  ));
  return history;
}
const click = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }));
const box = (name: RegExp) => screen.getByRole('checkbox', { name }) as HTMLInputElement;

beforeEach(() => {
  for (const mock of [...Object.values(api), reload]) mock.mockReset();
  api.getConnectionModels.mockResolvedValue(SAVED);
  api.saveConnectionModels.mockResolvedValue({ changes: [], undo: null });
  api.getModelUses.mockResolvedValue({ uses: [], keys: [], choices: [] });
  api.undoReplace.mockResolvedValue(undefined);
  known = [{ id: 'c1', provider: 'openai', name: 'OpenAI', label: 'Default', authType: 'api_key' }];
});

describe('ChooseModelsPanel', () => {
  it('stays closed on another view', () => {
    show('/models?panel=add');
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(api.getConnectionModels).not.toHaveBeenCalled();
  });

  it('selects across filters, saves the lot, and undoes it from the message', async () => {
    const history = show();
    expect(await screen.findByRole('button', { name: 'Selected (1)' })).toBeTruthy();
    expect(screen.getByRole('heading').textContent).toContain('Models of OpenAI');
    expect(box(/^A/).checked).toBe(true);
    expect(screen.getByText(/marked New/)).toBeTruthy();

    click('New (1)');
    click(/Select the 1 result/);
    expect(screen.getByRole('button', { name: /Unselect the 1 result/ })).toBeTruthy();
    click('New (1)');
    fireEvent.input(screen.getByLabelText('Search a model'), { target: { value: 'b' } });
    fireEvent.click(box(/^B/));
    expect(screen.getByRole('status').textContent).toContain('+2 added · −0 removed');
    click('Selected (3)');
    fireEvent.input(screen.getByLabelText('Search a model'), { target: { value: 'zzz' } });
    expect(screen.getByText('No model matches these filters.')).toBeTruthy();

    click('Save');
    await waitFor(() => expect(history.get()).toBe('/models'));
    expect(api.saveConnectionModels).toHaveBeenCalledWith('c1', ['x:1', 'a', 'b'], {});
    expect(reload).toHaveBeenCalledTimes(1);
    const [message, , action] = api.success.mock.calls[0]!;
    expect([message, action.label]).toEqual(['Models saved', 'Undo']);
    action.run();
    await waitFor(() => expect(reload).toHaveBeenCalledTimes(2));
    expect(api.saveConnectionModels).toHaveBeenLastCalledWith('c1', ['a'], {
      without_replacement: true,
    });
    expect(api.undoReplace).not.toHaveBeenCalled();
  });

  it('turns every model on or off, and takes it back', async () => {
    api.getConnectionModels.mockResolvedValue({ ...SAVED, all: true });
    show();
    expect(await screen.findByText(/turn on by themselves/)).toBeTruthy();
    click('Deactivate all');
    expect(screen.getByRole('button', { name: 'Selected (0)' })).toBeTruthy();
    click('Activate all');
    click('Undo');
    click('Reset');
    expect(screen.getByRole('button', { name: 'Selected (3)' })).toBeTruthy();
    click('Deactivate all');
    click('Discard');
    expect(screen.getByRole('button', { name: 'Done' })).toBeTruthy();
    click('Deactivate all');
    click('Save');
    await waitFor(() => expect(api.success).toHaveBeenCalled());
    api.saveConnectionModels.mockRejectedValueOnce(new Error('down'));
    api.success.mock.calls[0]![2].run();
    expect(api.saveConnectionModels).toHaveBeenLastCalledWith('c1', null, {
      without_replacement: true,
    });
  });

  it('filters by feature', async () => {
    show();
    const chip = await screen.findByRole('button', { name: 'Tools' });
    fireEvent.click(chip);
    expect(screen.queryByRole('checkbox', { name: /^B/ })).toBeNull();
    fireEvent.click(chip);
    expect(box(/^B/)).toBeTruthy();
  });

  it('keeps the draft when saving fails, and asks before it is lost', async () => {
    const history = show();
    await screen.findByRole('button', { name: 'Selected (1)' });
    fireEvent.click(box(/^B/));
    api.saveConnectionModels.mockRejectedValueOnce(new Error('down'));
    click('Save');
    await waitFor(() => expect(api.saveConnectionModels).toHaveBeenCalled());
    expect(box(/^B/).checked).toBe(true);
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
    const question = await screen.findByRole('dialog', { name: 'Discard your changes?' });
    fireEvent.click(question.querySelector('.btn--danger')!);
    await waitFor(() => expect(history.get()).toBe('/models'));
  });

  it('pins the model it was opened for', async () => {
    api.getConnectionModels.mockResolvedValue({
      ...SAVED,
      models: [model('a', true), model('x:1', true)],
    });
    const history = show('/models?panel=models:c1:x:1');
    expect(await screen.findByText(/X:1 is active/)).toBeTruthy();
    expect(screen.getAllByRole('checkbox')[0]).toBe(box(/^X:1/));
    click('Done');
    await waitFor(() => expect(history.get()).toBe('/models'));
  });

  it('opens with the model unticked when it was asked to turn it off', async () => {
    show('/models?panel=models:c1~off:a');
    await waitFor(() => expect(box(/^A/).checked).toBe(false));
    expect(screen.getByRole('heading').textContent).toContain('Models of OpenAI');
    expect(screen.queryByText(/is active/)).toBeNull();
    expect(screen.getByRole('status').textContent).toContain('+0 added · −1 removed');
    // Ticked again by hand, it stays ticked: the turn-off is done once.
    fireEvent.click(box(/^A/));
    expect(box(/^A/).checked).toBe(true);
    click('Done');
  });

  it('leaves a model that is already off as it is', async () => {
    show('/models?panel=models:c1~off:b');
    await screen.findByRole('button', { name: 'Selected (1)' });
    expect(box(/^B/).checked).toBe(false);
    expect(screen.queryByRole('status')).toBeNull();
  });

  it('says when the account does not have it, and when the list cannot be read', async () => {
    known = [];
    api.getConnectionModels.mockRejectedValueOnce(new Error('down'));
    show('/models?panel=models:c1:nope');
    fireEvent.click(await screen.findByRole('button', { name: 'Retry' }));
    expect(await screen.findByText(/This account does not have nope/)).toBeTruthy();
    expect(screen.getByRole('heading').textContent).toBe('Models');
    expect(screen.getByText(/the provider adds later/)).toBeTruthy();
  });

  describe('when the draft takes a model away from a key', () => {
    const route = (id: string) => ({ provider: 'openai', authType: 'api_key', model: id });
    const choice = (id: string) => ({
      ...route(id),
      item_id: `openai/${id}`,
      name: id.toUpperCase(),
      provider_name: 'OpenAI',
      connections: ['c1'],
      context_window: null,
      features: [],
      output_modalities: null,
      input_price: 1,
      output_price: 1,
      compare_price: 1,
    });
    const use = {
      key: 'hermes',
      where: 'tier',
      where_name: 'default',
      role: 'primary',
      position: 0,
      live: true,
      route: route('a'),
      listed: route('a'),
      item_id: 'openai/a',
      name: 'A',
      requests: null,
      has_params: false,
    };
    const uses = (choices: object[]) => ({
      uses: [use],
      keys: [
        {
          name: 'hermes',
          display_name: 'Hermes',
          platform: null,
          allowed: null,
          connections: ['c1'],
        },
      ],
      choices,
    });
    const ref = {
      key: 'hermes',
      where: 'tier',
      where_name: 'default',
      role: 'primary',
      position: 0,
      route: route('a'),
    };

    it('asks to fix it before Save, replaces it in the same save, and undoes both', async () => {
      api.getModelUses.mockResolvedValue(uses([choice('a'), choice('c')]));
      api.saveConnectionModels.mockResolvedValue({
        changes: [ref],
        undo: { rules: ['r'], redirects: [] },
      });
      show();
      await screen.findByRole('button', { name: 'Selected (1)' });
      await waitFor(() => expect(api.getModelUses).toHaveBeenCalledWith({}));
      fireEvent.click(box(/^A/));
      await waitFor(() =>
        expect(screen.getByRole('status').textContent).toContain('⚠ Hermes uses 1'),
      );
      expect(screen.queryByRole('button', { name: 'Save' })).toBeNull();

      click('Fix 1 issue');
      expect(screen.getByRole('heading').textContent).toContain('Fix 1 issue');
      expect((screen.getByLabelText('Default routing') as HTMLSelectElement).value).toBe(
        'openai::api_key::c',
      );
      click('Done');
      click('Save');
      await waitFor(() => expect(api.success).toHaveBeenCalled());
      expect(api.saveConnectionModels).toHaveBeenCalledWith('c1', [], {
        replacements: [{ ...ref, to: route('c') }],
      });
      const [message, , action] = api.success.mock.calls[0]!;
      expect(message).toBe('Models saved · 1 use replaced');
      action.run();
      await waitFor(() =>
        expect(api.undoReplace).toHaveBeenCalledWith({ rules: ['r'], redirects: [] }),
      );
      expect(api.saveConnectionModels).toHaveBeenLastCalledWith('c1', ['a'], {
        without_replacement: true,
      });
    });

    it('waits for a choice when no other model can take its place', async () => {
      api.getModelUses.mockResolvedValue(uses([choice('a')]));
      show();
      await screen.findByRole('button', { name: 'Selected (1)' });
      await waitFor(() => expect(api.getModelUses).toHaveBeenCalled());
      fireEvent.click(box(/^A/));
      fireEvent.click(await screen.findByRole('button', { name: 'Fix 1 issue' }));
      const done = screen.getByRole('button', { name: 'Done' }) as HTMLButtonElement;
      expect(done.disabled).toBe(true);
      fireEvent.change(screen.getByLabelText('Default routing'), { target: { value: 'none' } });
      expect(done.disabled).toBe(false);
      // Back settles it too.
      click(/Models of OpenAI/);
      click('Save');
      await waitFor(() =>
        expect(api.saveConnectionModels).toHaveBeenCalledWith('c1', [], {
          replacements: [{ ...ref, to: null }],
        }),
      );
    });

    it('sees nothing when the uses cannot be read: the server still refuses', async () => {
      api.getModelUses.mockRejectedValue(new Error('down'));
      show();
      await screen.findByRole('button', { name: 'Selected (1)' });
      fireEvent.click(box(/^A/));
      click('Discard');
      fireEvent.click(box(/^A/));
      expect(screen.getByRole('button', { name: 'Save' })).toBeTruthy();
    });
  });
});
