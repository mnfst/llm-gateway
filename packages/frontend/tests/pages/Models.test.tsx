import { fireEvent, render, screen, waitFor, within } from '@solidjs/testing-library';
import { createMemoryHistory, MemoryRouter, Route } from '@solidjs/router';
import { MetaProvider } from '@solidjs/meta';
import type { ModelItem } from 'manifest-shared';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const getStoreModels = vi.fn();
const getStoreUsage = vi.fn();
const checkIsSelfHosted = vi.fn();
vi.mock('../../src/services/api/store.js', () => ({
  getStoreModels: () => getStoreModels(),
  getStoreUsage: () => getStoreUsage(),
}));
vi.mock('../../src/services/setup-status.js', () => ({
  checkIsSelfHosted: () => checkIsSelfHosted(),
}));

import Models from '../../src/pages/Models';

const model = (name: string, over: Partial<ModelItem> = {}): ModelItem => ({
  kind: 'model',
  id: `acme/${name}`,
  name,
  maker: 'acme',
  maker_name: 'Acme',
  active: false,
  context_window: 200_000,
  input_modalities: null,
  output_modalities: null,
  features: ['tools'],
  offers: [
    {
      provider: 'openrouter',
      provider_name: 'OpenRouter',
      auth_type: 'api_key',
      model: name,
      input_price: 1,
      output_price: 2,
      context_window: null,
      connections: [],
    },
  ],
  ...over,
});
const servedByFive = model('Everywhere', {
  offers: ['openai', 'groq', 'mistral', 'xai', 'zz-unknown'].map((provider) => ({
    ...model('x').offers[0]!,
    provider,
    provider_name: provider,
    input_price: 0.2,
  })),
});
const MODELS = [
  model('Used', { active: true, maker: 'openai', maker_name: 'OpenAI', features: [] }),
  model('Unused'),
  servedByFive,
];

function open(address = '/models') {
  const history = createMemoryHistory();
  history.set({ value: address });
  render(() => (
    <MetaProvider>
      <MemoryRouter history={history}>
        <Route path="/models" component={Models} />
      </MemoryRouter>
    </MetaProvider>
  ));
  return history;
}
const rows = () =>
  screen
    .getAllByRole('row')
    .slice(1)
    .map((row) => row.querySelector('.model-table__name')!.textContent);
const tab = (name: RegExp) => screen.getByRole('tab', { name });

beforeEach(() => {
  getStoreModels.mockReset().mockResolvedValue(MODELS);
  getStoreUsage.mockReset().mockResolvedValue([]);
  checkIsSelfHosted.mockReset().mockResolvedValue(true);
});

describe('Models page', () => {
  it('opens on the models in use, with the size of each tab', async () => {
    getStoreUsage.mockResolvedValue([
      { id: 'acme/Used', usage: [{ tokens: 1, attempts: 1, cost_usd: 3 }] },
    ]);
    open();
    await waitFor(() => expect(rows()).toEqual(['Used']));
    expect(tab(/Active 1/).getAttribute('aria-selected')).toBe('true');
    expect(tab(/All 3/)).toBeTruthy();
    expect(await screen.findByText('$3.00')).toBeTruthy();
  });

  it('opens on All for an account that uses no model', async () => {
    getStoreModels.mockResolvedValue([model('Unused')]);
    const history = open();
    await waitFor(() => expect(rows()).toEqual(['Unused']));
    fireEvent.click(tab(/Active/));
    expect(await screen.findByText('You use no model yet')).toBeTruthy();
    expect(history.get()).toContain('tab=active');
    fireEvent.click(screen.getByText('See all models'));
    await waitFor(() => expect(rows()).toEqual(['Unused']));
  });

  it('adds up filters, keeps them in the address, and clears them', async () => {
    const history = open('/models?tab=all');
    await waitFor(() => expect(rows()).toHaveLength(3));
    fireEvent.click(screen.getByLabelText('Tools'));
    await waitFor(() => expect(rows()).toEqual(['Unused', 'Everywhere']));
    fireEvent.click(screen.getByLabelText('Up to $0.50 / 1M'));
    await waitFor(() => expect(rows()).toEqual(['Everywhere']));
    // One price at a time.
    fireEvent.click(screen.getByLabelText('Up to $1 / 1M'));
    await waitFor(() => expect(rows()).toEqual(['Unused', 'Everywhere']));
    expect(history.get()).toBe('/models?tab=all&feature=tools&price=1');
    expect(screen.getByText('Filters (2)')).toBeTruthy();
    fireEvent.click(screen.getByLabelText('Up to $1 / 1M'));
    await waitFor(() => expect(history.get()).toBe('/models?tab=all&feature=tools'));
    fireEvent.click(screen.getByText('Clear'));
    await waitFor(() => expect(history.get()).toBe('/models?tab=all'));
  });

  it('finds an option in the long lists', async () => {
    open('/models?tab=all');
    const group = await screen.findByRole('group', { name: 'Served by' });
    await within(group).findByLabelText('groq');
    const search = within(group).getByLabelText('Search in Served by');
    fireEvent.input(search, { target: { value: 'router' } });
    expect(within(group).queryByLabelText('groq')).toBeNull();
    fireEvent.click(within(group).getByLabelText('OpenRouter'));
    await waitFor(() => expect(rows()).toEqual(['Used', 'Unused']));
    fireEvent.input(search, { target: { value: 'nobody' } });
    expect(within(group).getByText('Nothing with this name')).toBeTruthy();
  });

  it('points at All when a search only matches unused models', async () => {
    const history = open();
    await waitFor(() => expect(rows()).toEqual(['Used']));
    fireEvent.input(screen.getByLabelText('Search models'), { target: { value: 'unused' } });
    expect(await screen.findByText('You do not use them yet: 1 in All.')).toBeTruthy();
    fireEvent.click(screen.getByText('See them in All'));
    await waitFor(() => expect(rows()).toEqual(['Unused']));
    fireEvent.input(screen.getByLabelText('Search models'), { target: { value: 'zzz' } });
    fireEvent.click(await screen.findByText('Clear filters'));
    await waitFor(() => expect(history.get()).toBe('/models?tab=all'));
  });

  it('sorts from the headings', async () => {
    const history = open('/models?tab=all');
    await waitFor(() => expect(rows()).toHaveLength(3));
    fireEvent.click(screen.getByRole('button', { name: 'Price / 1M' }));
    await waitFor(() => expect(rows()[0]).toBe('Everywhere'));
    expect(history.get()).toContain('sort=price');
    fireEvent.click(screen.getByRole('button', { name: 'Model' }));
    await waitFor(() => expect(history.get()).toBe('/models?tab=all'));
  });

  it('shows four providers and counts the rest', async () => {
    open('/models?tab=all&q=everywhere');
    expect(await screen.findByText('+1')).toBeTruthy();
  });

  it('opens the filters on a small screen, without local servers in cloud', async () => {
    checkIsSelfHosted.mockResolvedValue(false);
    open('/models?tab=all');
    const toggle = screen.getByText('Filters', { selector: 'button' });
    fireEvent.click(toggle);
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    const type = await screen.findByRole('group', { name: 'Paid by' });
    expect(within(type).queryByLabelText('Local')).toBeNull();
  });

  it('shows a skeleton, then the error with a way to retry', async () => {
    getStoreModels.mockRejectedValueOnce(new Error('Database is down'));
    open();
    expect(screen.getByLabelText('Loading models')).toBeTruthy();
    expect(await screen.findByText('Database is down')).toBeTruthy();
    fireEvent.click(screen.getByText('Try again'));
    await waitFor(() => expect(rows()).toEqual(['Used']));
  });

  it('only renders the rows on screen', async () => {
    getStoreModels.mockResolvedValue(
      Array.from({ length: 3000 }, (_, index) => model(`Model ${index}`)),
    );
    open();
    await waitFor(() => expect(tab(/All 3000/)).toBeTruthy());
    expect(screen.getAllByRole('row').length).toBeLessThan(40);
  });
});
