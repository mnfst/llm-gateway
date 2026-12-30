import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, screen, waitFor } from '@solidjs/testing-library';
import type { GuardrailConnection } from 'manifest-shared';
import {
  connection,
  dialog,
  field,
  inDialog,
  lakera,
  mocks,
  renderPage,
  resetMocks,
  submit,
  type,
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

describe('Guardrails page: connect', () => {
  it('opens a form that starts with the values of the guardrail', async () => {
    await renderPage();
    fireEvent.click(screen.getByRole('button', { name: 'Connect Llama Guard' }));
    expect(inDialog().getByRole('heading', { name: 'Connect Llama Guard' })).toBeDefined();
    expect(field('guardrail-name')!.value).toBe('Llama Guard');
    const endpoint = field('guardrail-field-baseUrl')!;
    expect(endpoint.value).toBe('https://api.groq.com/openai/v1');
    expect(endpoint.type).toBe('url');
    expect(endpoint.placeholder).toBe('https://api.groq.com/openai/v1');
    expect(
      document.getElementById(endpoint.getAttribute('aria-describedby')!)!.textContent,
    ).toMatch(/^Any OpenAI-compatible endpoint/);
    expect(field('guardrail-field-model')!.value).toBe('meta-llama/llama-guard-4-12b');
    const key = inDialog().getByLabelText('API key of the endpoint (optional)') as HTMLInputElement;
    expect(key.type).toBe('password');
    expect(key.value).toBe('');
    expect(inDialog().queryByText('Leave empty to keep the current key')).toBeNull();
    expect(inDialog().queryByRole('alert')).toBeNull();
  });

  it('uses a textarea for a long setting and no key field when none is taken', async () => {
    await renderPage();
    fireEvent.click(screen.getByRole('button', { name: 'Connect gpt-oss-safeguard' }));
    expect(field('guardrail-field-policy')!.tagName).toBe('TEXTAREA');
    expect(field('guardrail-field-policy')!.placeholder).toMatch(/^Content that asks for legal/);
    fireEvent.click(inDialog().getByRole('button', { name: 'Cancel' }));
    expect(dialog()).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Connect Presidio' }));
    expect(field('guardrail-api-key')).toBeNull();
    expect(inDialog().getByLabelText('Language (optional)')).toBeDefined();
    expect(inDialog().getByLabelText('Analyzer URL')).toBeDefined();
  });

  it('creates the connection, closes, reads the list again and says so', async () => {
    await renderPage();
    fireEvent.click(screen.getByRole('button', { name: 'Connect Llama Guard' }));
    type('guardrail-name', '  Safety check ');
    type('guardrail-field-model', 'llama-guard3');
    type('guardrail-api-key', ' gsk_123 ');
    const created = connection({ id: 'g-llama', provider: 'llama_guard', name: 'Safety check' });
    mocks.create.mockResolvedValue(created);
    mocks.list.mockResolvedValue([created]);
    submit();
    await waitFor(() => expect(dialog()).toBeNull());
    expect(mocks.create).toHaveBeenCalledWith({
      provider: 'llama_guard',
      name: 'Safety check',
      settings: {
        baseUrl: 'https://api.groq.com/openai/v1',
        model: 'llama-guard3',
        ignoreCategories: '',
      },
      api_key: 'gsk_123',
    });
    expect(mocks.toastSuccess).toHaveBeenCalledWith('Safety check connected');
    await waitFor(() => expect(screen.getByRole('table')).toBeDefined());
    expect(mocks.list).toHaveBeenCalledTimes(2);
  });

  it('shows what stops the save under each field, and sends nothing', async () => {
    await renderPage();
    fireEvent.click(screen.getByRole('button', { name: 'Connect gpt-oss-safeguard' }));
    type('guardrail-name', ' ');
    type('guardrail-field-baseUrl', 'groq.com');
    submit();
    expect(inDialog().getByText('Name is required')).toBeDefined();
    expect(inDialog().getByText('Endpoint must start with http:// or https://')).toBeDefined();
    const policy = field('guardrail-field-policy')!;
    expect(policy.getAttribute('aria-invalid')).toBe('true');
    expect(document.getElementById('guardrail-field-policy-error')!.textContent).toBe(
      'Policy is required',
    );
    expect(policy.getAttribute('aria-describedby')).toBe(
      'guardrail-field-policy-error guardrail-field-policy-help',
    );
    expect(mocks.create).not.toHaveBeenCalled();
    // A fixed field loses its message as it is typed.
    type('guardrail-field-policy', 'No legal advice.');
    expect(inDialog().queryByText('Policy is required')).toBeNull();
  });

  it('asks for the key of a guardrail that needs one', async () => {
    await renderPage();
    fireEvent.click(screen.getByRole('button', { name: 'Connect Lakera Guard' }));
    expect(inDialog().getByLabelText('Lakera API key')).toBeDefined();
    submit();
    expect(inDialog().getByText('Lakera API key is required')).toBeDefined();
    expect(mocks.create).not.toHaveBeenCalled();
  });

  it("shows the server's refusal and keeps what was typed", async () => {
    await renderPage();
    fireEvent.click(screen.getByRole('button', { name: 'Connect Llama Guard' }));
    type('guardrail-name', 'Safety');
    mocks.create.mockRejectedValueOnce(new Error('A guardrail is already named Safety'));
    submit();
    await waitFor(() =>
      expect(inDialog().getByRole('alert').textContent).toBe('A guardrail is already named Safety'),
    );
    expect(field('guardrail-name')!.value).toBe('Safety');
    expect(mocks.toastSuccess).not.toHaveBeenCalled();
    // The refusal goes when the save is tried again; a failure without a sentence gets one.
    mocks.create.mockRejectedValueOnce('nope');
    submit();
    await waitFor(() =>
      expect(inDialog().getByRole('alert').textContent).toBe('The guardrail could not be saved'),
    );
    expect(mocks.create).toHaveBeenCalledTimes(2);
  });

  it('sends a save once while it is under way', async () => {
    await renderPage();
    fireEvent.click(screen.getByRole('button', { name: 'Connect Llama Guard' }));
    let finish!: (saved: GuardrailConnection) => void;
    mocks.create.mockReturnValue(new Promise((done) => (finish = done)));
    submit();
    submit();
    expect(mocks.create).toHaveBeenCalledTimes(1);
    const save = dialog()!.querySelector('button[type="submit"]') as HTMLButtonElement;
    // Marked, not disabled: the button keeps the focus while the save runs.
    expect(save.getAttribute('aria-disabled')).toBe('true');
    expect(save.disabled).toBe(false);
    expect(save.querySelector('.spinner')).not.toBeNull();
    finish(connection());
    await waitFor(() => expect(dialog()).toBeNull());
  });
});

describe('Guardrails page: edit', () => {
  it('starts with what is saved and keeps the key when none is typed', async () => {
    await renderPage([connection(), lakera]);
    fireEvent.click(screen.getByRole('button', { name: 'Edit Injection shield' }));
    expect(inDialog().getByRole('heading', { name: 'Edit Injection shield' })).toBeDefined();
    expect(field('guardrail-name')!.value).toBe('Injection shield');
    expect(field('guardrail-field-region')!.value).toBe('eu');
    expect(field('guardrail-api-key')!.value).toBe('');
    expect(inDialog().getByText('Leave empty to keep the current key')).toBeDefined();
    expect(inDialog().getByLabelText('Lakera API key')).toBeDefined();
    type('guardrail-name', 'Shield');
    type('guardrail-field-region', '');
    mocks.update.mockResolvedValue({ ...lakera, name: 'Shield' });
    fireEvent.click(inDialog().getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(dialog()).toBeNull());
    expect(mocks.update).toHaveBeenCalledWith('g-lakera', {
      name: 'Shield',
      settings: { projectId: '', region: '' },
    });
    expect(mocks.create).not.toHaveBeenCalled();
    expect(mocks.toastSuccess).toHaveBeenCalledWith('Shield saved');
    expect(mocks.list).toHaveBeenCalledTimes(2);
  });

  it('sends a new key when one is typed', async () => {
    await renderPage([lakera]);
    fireEvent.click(screen.getByRole('button', { name: 'Edit Injection shield' }));
    type('guardrail-api-key', 'lk_new');
    mocks.update.mockResolvedValue(lakera);
    submit();
    await waitFor(() => expect(dialog()).toBeNull());
    expect(mocks.update.mock.calls[0]![1]).toMatchObject({ api_key: 'lk_new' });
  });
});
