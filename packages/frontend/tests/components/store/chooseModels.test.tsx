import { fireEvent, render, screen, waitFor } from '@solidjs/testing-library';
import { createMemoryHistory, MemoryRouter, Route } from '@solidjs/router';
import type { ConnectionModels } from 'manifest-shared';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const api = vi.hoisted(() => ({
  getConnectionModels: vi.fn(),
  saveConnectionModels: vi.fn(),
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
  api.saveConnectionModels.mockResolvedValue({});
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
    expect(api.saveConnectionModels).toHaveBeenCalledWith('c1', ['x:1', 'a', 'b']);
    expect(reload).toHaveBeenCalledTimes(1);
    const [message, , action] = api.success.mock.calls[0]!;
    expect([message, action.label]).toEqual(['Models saved', 'Undo']);
    action.run();
    await waitFor(() => expect(reload).toHaveBeenCalledTimes(2));
    expect(api.saveConnectionModels).toHaveBeenLastCalledWith('c1', ['a']);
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
    expect(api.saveConnectionModels).toHaveBeenLastCalledWith('c1', null);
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
    const discard = await waitFor(() => {
      const found = document.querySelector('.unsaved')!;
      expect(found).toBeTruthy();
      return [...found.querySelectorAll('button')].find((b) => b.textContent === 'Discard')!;
    });
    fireEvent.click(discard);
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

  it('says when the account does not have it, and when the list cannot be read', async () => {
    known = [];
    api.getConnectionModels.mockRejectedValueOnce(new Error('down'));
    show('/models?panel=models:c1:nope');
    fireEvent.click(await screen.findByRole('button', { name: 'Retry' }));
    expect(await screen.findByText(/This account does not have nope/)).toBeTruthy();
    expect(screen.getByRole('heading').textContent).toBe('Models');
    expect(screen.getByText(/the provider adds later/)).toBeTruthy();
  });
});
