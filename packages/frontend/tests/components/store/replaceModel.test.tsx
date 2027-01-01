import { fireEvent, render, screen, waitFor } from '@solidjs/testing-library';
import { createMemoryHistory, MemoryRouter, Route } from '@solidjs/router';
import type { ModelUse, ModelUses, ReplacementChoice } from 'manifest-shared';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const api = vi.hoisted(() => ({
  getModelUses: vi.fn(),
  replaceModel: vi.fn(),
  undoReplace: vi.fn(),
  success: vi.fn(),
}));
vi.mock('../../../src/services/api/store.js', () => api);
vi.mock('../../../src/services/toast-store.js', () => ({ toast: { success: api.success } }));

import ReplaceModelPanel from '../../../src/components/store/ReplaceModelPanel';
import { usePanel } from '../../../src/services/panel';

const choice = (model: string, over: Partial<ReplacementChoice> = {}): ReplacementChoice => ({
  provider: 'openai',
  authType: 'api_key',
  model,
  item_id: `openai/${model}`,
  name: model.toUpperCase(),
  provider_name: 'OpenAI',
  connections: ['c1'],
  context_window: 100,
  features: [],
  output_modalities: ['text'],
  input_price: 1,
  output_price: 1,
  compare_price: 2,
  ...over,
});
const route = { provider: 'openai', authType: 'api_key', model: 'a' } as const;
const use = (over: Partial<ModelUse> = {}): ModelUse => ({
  key: 'hermes',
  where: 'tier',
  where_name: 'default',
  role: 'primary',
  position: 0,
  live: true,
  route,
  listed: route,
  item_id: 'openai/a',
  name: 'A',
  requests: null,
  has_params: false,
  ...over,
});
const key = (name: string, connections: string[]) => ({
  name,
  display_name: name.toUpperCase(),
  platform: null,
  allowed: null,
  connections,
});
const DATA: ModelUses = {
  uses: [
    use({ has_params: true }),
    use({ key: 'atlas', role: 'fallback', position: 1 }),
    use({ key: 'lone', where: 'named', where_name: 'a', requests: 3 }),
  ],
  keys: [key('hermes', ['c1']), key('atlas', ['c2']), key('lone', [])],
  choices: [choice('a'), choice('b'), choice('c', { connections: ['c2'], context_window: 1 })],
};
const RESULT = {
  applied: true,
  changes: [{ ...use(), to: null, duplicate: false, params_reset: true }],
  unresolved: [],
  undo: { rules: [], redirects: [] },
};

const onReplaced = vi.fn();
function show(value = '/models?panel=replace:openai/a') {
  const history = createMemoryHistory();
  history.set({ value });
  render(() => (
    <MemoryRouter history={history}>
      <Route
        path="/models"
        component={() => {
          const panel = usePanel();
          return <ReplaceModelPanel panel={panel} onReplaced={onReplaced} />;
        }}
      />
    </MemoryRouter>
  ));
  return history;
}
const select = (label: string | RegExp) =>
  screen.getByLabelText(label, { selector: 'select' }) as HTMLSelectElement;
const pick = (label: string | RegExp, value: string) =>
  fireEvent.change(select(label), { target: { value } });
const button = (name: string | RegExp) => screen.getByRole('button', { name }) as HTMLButtonElement;

beforeEach(() => {
  for (const mock of [...Object.values(api), onReplaced]) mock.mockReset();
  api.getModelUses.mockResolvedValue(DATA);
  api.replaceModel.mockResolvedValue(RESULT);
  api.undoReplace.mockResolvedValue(undefined);
});

describe('ReplaceModelPanel', () => {
  it('suggests, waits for every choice, replaces at once and undoes', async () => {
    const history = show();
    expect(await screen.findByRole('heading', { name: 'Replace A' })).toBeTruthy();
    expect(api.getModelUses).toHaveBeenCalledWith({ model: 'openai/a' });
    expect(select('Default routing').value).toBe('openai::api_key::b');
    expect(screen.getByText('Does as much · Same price')).toBeTruthy();
    expect(screen.getByText(/parameters stay with this model/)).toBeTruthy();
    expect(screen.getByText(/may use no other model that is on/)).toBeTruthy();
    expect(screen.getByRole('status').textContent).toBe('Choose a model for 2 uses');
    expect(button('Replace').disabled).toBe(true);

    pick('Replace all with', 'openai::api_key::c');
    fireEvent.click(button('Apply'));
    expect(screen.getByText(/2 uses keep their choice/)).toBeTruthy();
    expect(select('Default routing, fallback 1').value).toBe('openai::api_key::c');
    expect(screen.getByText(/Reads 1 tokens, not 100/)).toBeTruthy();

    pick('Replace all with', 'openai::api_key::b');
    fireEvent.click(button('Apply'));
    expect(select('Default routing').value).toBe('openai::api_key::b');
    expect(select('Default routing, fallback 1').value).toBe('openai::api_key::c');
    pick(/Called by name/, 'none');
    expect(screen.getByText('Its requests keep asking for this model.')).toBeTruthy();
    expect(button('Replace').disabled).toBe(false);

    fireEvent.click(button('Replace'));
    await waitFor(() => expect(history.get()).toBe('/models'));
    const [replacements] = api.replaceModel.mock.calls[0]!;
    expect(replacements.map((r: { to: unknown }) => r.to)).toEqual([
      { provider: 'openai', authType: 'api_key', model: 'b' },
      { provider: 'openai', authType: 'api_key', model: 'c' },
      null,
    ]);
    const [message, , undo] = api.success.mock.calls[0]!;
    expect(message).toBe('1 use of A replaced. 1 back to the default parameters');
    undo.run();
    await waitFor(() => expect(onReplaced).toHaveBeenCalledTimes(2));
    expect(api.undoReplace).toHaveBeenCalledWith(RESULT.undo);
  });

  it('opens a key inside the panel and keeps the draft', async () => {
    show();
    await screen.findByRole('heading', { name: 'Replace A' });
    pick('Default routing', 'none');
    api.getModelUses.mockResolvedValueOnce({ ...DATA, uses: [use({ name: 'Other model' })] });
    fireEvent.click(button('Open HERMES →'));
    expect(await screen.findByText('Other model')).toBeTruthy();
    expect(api.getModelUses).toHaveBeenLastCalledWith({ agent: 'hermes' });
    expect(screen.getByRole('link', { name: 'Open its routing page' }).getAttribute('href')).toBe(
      '/keys/hermes/routing',
    );
    fireEvent.click(button('← Replace A'));
    expect(select('Default routing').value).toBe('none');
    expect(screen.getByText('Its first fallback takes its place.')).toBeTruthy();
  });

  it('keeps the draft when the replacement is refused, and asks before it is lost', async () => {
    api.replaceModel.mockRejectedValue(new Error('changed'));
    const history = show();
    await screen.findByRole('heading', { name: 'Replace A' });
    pick('Replace all with', 'none');
    fireEvent.click(button('Apply'));
    fireEvent.click(button('Replace'));
    await waitFor(() => expect(api.replaceModel).toHaveBeenCalled());
    expect(history.get()).toContain('panel=replace');
    expect((button('Replace') as HTMLButtonElement).disabled).toBe(false);

    fireEvent.click(button('Cancel'));
    fireEvent.click(await screen.findByRole('button', { name: 'Discard' }));
    await waitFor(() => expect(history.get()).toBe('/models'));
  });

  it('says when no key uses the model, and lets a failed load try again', async () => {
    api.getModelUses.mockResolvedValueOnce({ ...DATA, uses: [] });
    const history = show();
    expect(await screen.findByText('No key uses this model.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Replace' })).toBeNull();
    fireEvent.click(button('Close'));
    await waitFor(() => expect(history.get()).toBe('/models'));
  });

  it('offers to retry when the keys do not load', async () => {
    api.getModelUses.mockRejectedValueOnce(new Error('down'));
    show();
    fireEvent.click(await screen.findByRole('button', { name: 'Retry' }));
    expect(await screen.findByRole('heading', { name: 'Replace A' })).toBeTruthy();
  });

  it('stays closed on another panel', () => {
    show('/models?panel=model:openai/a');
    expect(api.getModelUses).not.toHaveBeenCalled();
  });
});
