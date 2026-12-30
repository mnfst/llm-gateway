import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, screen, waitFor, within } from '@solidjs/testing-library';
import { DECISION_MODELS, guardrailProvidersIn } from 'manifest-shared';
import {
  card,
  cards,
  connection,
  dialog,
  field,
  inDialog,
  lakera,
  mocks,
  mountPage,
  renderPage,
  resetMocks,
  submit,
  type,
  vercel,
} from './guardrails.mocks';

vi.mock('@solidjs/meta', async () => (await import('./guardrails.mocks')).metaMock());
vi.mock('@solidjs/router', async () => (await import('./guardrails.mocks')).routerMock());
vi.mock('../../src/services/api/guardrails.js', async () =>
  (await import('./guardrails.mocks')).apiMock(),
);
vi.mock('../../src/services/toast-store.js', async () =>
  (await import('./guardrails.mocks')).toastMock(),
);

beforeEach(resetMocks);

const page = (list = [vercel]) => renderPage(list, 'decision-models');

describe('Decision models page', () => {
  it('says what a decision model is and which step uses it', async () => {
    await page([]);
    expect(screen.getByRole('heading', { level: 1, name: 'Decision models' })).toBeDefined();
    expect(document.title).toBe('Decision models - Manifest');
    expect(
      screen.getByText(
        /^A decision model answers a question about a text, yes or no or one choice in a list/,
      ),
    ).toBeDefined();
    expect(screen.getByText(/the Decision step of a key's workflow uses it\.$/)).toBeDefined();
    expect(screen.getByText('No decision model connected yet')).toBeDefined();
  });

  it('lists the decision model services, and no guardrail', async () => {
    await page([]);
    const section = screen.getByRole('region', { name: 'Supported decision model providers' });
    expect(within(section).getByText(/^They all answer the same kinds of question/)).toBeDefined();
    expect(cards().map((item) => item.querySelector('h3')!.textContent)).toEqual(
      guardrailProvidersIn('decision').map((def) => def.name),
    );
    expect(cards()).toHaveLength(5);
    const jev = within(card('Jev'));
    expect(jev.getByText('TypeSafe AI')).toBeDefined();
    expect(jev.getByText('Hosted API')).toBeDefined();
    const answers = jev.getByRole('list', { name: 'What it answers' });
    expect(
      within(answers)
        .getAllByRole('listitem')
        .map((item) => item.textContent),
    ).toEqual(['Yes or no', 'Choice']);
    // Nothing a step cannot do: no score, no image, no jargon.
    expect(document.body.textContent).not.toMatch(/score|image|typed question/i);
    expect(screen.queryByText('Presidio')).toBeNull();
  });

  it('shows the logo the app has for a vendor, a triangle for Vercel and a letter otherwise', async () => {
    await page([]);
    const mark = (name: string) => card(name).querySelector('.guardrail-mark') as HTMLElement;
    expect(mark('Vercel AI Gateway').querySelector('svg path')!.getAttribute('d')).toBe(
      'M12 2.5 23 21.5H1z',
    );
    expect(mark('OpenAI Decisions').querySelector('svg')).not.toBeNull();
    expect(mark('Gemini Decisions').querySelector('svg')).not.toBeNull();
    expect(mark('Jev').textContent).toBe('J');
    expect(mark('OpenAI-compatible decisions').textContent).toBe('O');
  });

  it('lists the models one Vercel key gives, by lab, closed until asked for', async () => {
    await page([]);
    const list = card('Vercel AI Gateway').querySelector('details')!;
    expect(list.open).toBe(false);
    const labs = new Set(DECISION_MODELS.map((model) => model.maker)).size;
    expect(list.querySelector('summary')!.textContent).toBe(
      `${DECISION_MODELS.length} models from ${labs} labs`,
    );
    const names = [...list.querySelectorAll('dt')].map((lab) => lab.textContent);
    expect(names).toHaveLength(labs);
    expect(names.slice(0, 3)).toEqual(['Baseten', 'Convai Innovations', 'Google']);
    expect(list.querySelectorAll('dd')[2]!.textContent).toBe(
      'Gemini Decision 1, Gemini Decision 2',
    );
    // A service of one lab has no such list.
    expect(card('OpenAI Decisions').querySelector('details')).toBeNull();
    expect(card('Jev').querySelector('details')).toBeNull();
  });

  it('lists the connected decision models with their model, and no guardrail', async () => {
    const bare = connection({
      id: 'd-own',
      provider: 'compatible_decisions',
      name: 'Own endpoint',
      settings: { baseUrl: 'http://localhost:8000/v1' },
    });
    await page([vercel, lakera, bare]);
    const table = screen.getByRole('table');
    expect(
      within(table)
        .getAllByRole('columnheader')
        .map((header) => header.textContent),
    ).toEqual(['Connection', 'Provider', 'Model', 'Status', 'Used by', 'Actions']);
    const rows = within(table).getAllByRole('row').slice(1);
    expect(rows).toHaveLength(2);
    expect(rows[0]!.textContent).toContain('Vercel AI Gateway · Vercel');
    expect(within(rows[0]!).getByText('typesafe-ai/jev')).toBeDefined();
    expect(within(rows[0]!).getByRole('button', { name: 'Test Decisions' })).toBeDefined();
    // A connection saved without a model says so with a dash.
    expect(rows[1]!.querySelectorAll('td')[2]!.textContent).toBe('-');
    expect(screen.queryByText('Injection shield')).toBeNull();
    expect(within(card('Vercel AI Gateway')).getByText('1 connected')).toBeDefined();
  });

  it('says which list could not be read', async () => {
    mocks.list.mockRejectedValueOnce(new Error('boom'));
    await mountPage('decision-models');
    await waitFor(() =>
      expect(screen.getByText(/Your decision models could not be loaded/)).toBeDefined(),
    );
  });
});

describe('Decision models page: connect', () => {
  const open = async (name = 'Vercel AI Gateway') => {
    await page([]);
    fireEvent.click(screen.getByRole('button', { name: `Connect ${name}` }));
  };
  const options = () => inDialog().queryAllByRole('option');

  it('suggests the known models of a field, with their name and lab', async () => {
    await open();
    expect(inDialog().getByText(/^The name this decision model has in the steps/)).toBeDefined();
    const model = field('guardrail-field-model')!;
    expect(model.value).toBe('typesafe-ai/jev');
    expect(inDialog().getByLabelText('Model')).toBe(model);
    expect(options()).toHaveLength(0);
    fireEvent.focus(model);
    // The value the field starts with narrows the list to the models it names.
    expect(options().length).toBeGreaterThan(1);
    type('guardrail-field-model', '');
    expect(options()).toHaveLength(DECISION_MODELS.length);
    type('guardrail-field-model', 'gemini');
    expect(options().map((option) => option.textContent)).toEqual([
      'google/gemini-decision-1GoogleGemini Decision 1',
      'google/gemini-decision-2GoogleGemini Decision 2',
    ]);
    fireEvent.mouseDown(options()[1]!);
    expect(model.value).toBe('google/gemini-decision-2');
    expect(options()).toHaveLength(0);
  });

  it('accepts a model that is not suggested, and sends it', async () => {
    await open();
    type('guardrail-field-model', ' acme/new-decider ');
    type('guardrail-api-key', 'vck_123');
    mocks.create.mockResolvedValue(vercel);
    submit();
    await waitFor(() => expect(dialog()).toBeNull());
    expect(mocks.create).toHaveBeenCalledWith({
      provider: 'vercel_ai_gateway',
      name: 'Vercel AI Gateway',
      settings: { model: 'acme/new-decider' },
      api_key: 'vck_123',
    });
    expect(mocks.toastSuccess).toHaveBeenCalledWith('Decisions connected');
  });

  it('marks an emptied model, and says why under it', async () => {
    await open();
    type('guardrail-field-model', '');
    submit();
    expect(document.getElementById('guardrail-field-model-error')!.textContent).toBe(
      'Model is required',
    );
    expect(dialog()!.querySelector('.header-combo--invalid')).not.toBeNull();
    expect(mocks.create).not.toHaveBeenCalled();
  });

  it('closes the open suggestions on Escape first, then the dialog', async () => {
    await open();
    const model = field('guardrail-field-model')!;
    fireEvent.focus(model);
    expect(options().length).toBeGreaterThan(0);
    fireEvent.keyDown(model, { key: 'Escape' });
    expect(options()).toHaveLength(0);
    expect(dialog()).not.toBeNull();
    fireEvent.keyDown(model, { key: 'Escape' });
    expect(dialog()).toBeNull();
  });

  it('keeps a plain input for a model with no known value', async () => {
    await open('OpenAI-compatible decisions');
    const model = field('guardrail-field-model')!;
    expect(model.classList.contains('modal-card__input')).toBe(true);
    fireEvent.focus(model);
    expect(options()).toHaveLength(0);
    mocks.create.mockRejectedValueOnce('nope');
    type('guardrail-field-baseUrl', 'http://localhost:8000/v1');
    type('guardrail-field-model', 'my-model');
    submit();
    await waitFor(() =>
      expect(inDialog().getByRole('alert').textContent).toBe(
        'The decision model could not be saved',
      ),
    );
  });
});
