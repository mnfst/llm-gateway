import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@solidjs/testing-library';

const mockCreateCustomProvider = vi.fn();
const mockUpdateCustomProvider = vi.fn();
const mockProbeCustomProvider = vi.fn();

vi.mock('../../src/services/api.js', () => ({
  createCustomProvider: (...args: unknown[]) => mockCreateCustomProvider(...args),
  updateCustomProvider: (...args: unknown[]) => mockUpdateCustomProvider(...args),
  deleteCustomProvider: vi.fn(),
  probeCustomProvider: (...args: unknown[]) => mockProbeCustomProvider(...args),
  getProviders: vi.fn().mockResolvedValue([]),
}));

vi.mock('../../src/services/setup-status.js', () => ({
  checkIsSelfHosted: () => Promise.resolve(false),
}));

vi.mock('../../src/services/toast-store.js', () => ({
  toast: { error: vi.fn(), success: vi.fn(), warning: vi.fn() },
}));

import CustomProviderForm from '../../src/components/CustomProviderForm';
import { parseContextWindow } from '../../src/components/CustomProviderModelRow';

const contextInput = (n: number) =>
  screen.getByLabelText(`Model ${n} context window in tokens`) as HTMLInputElement;

const fillCreateForm = () => {
  fireEvent.input(screen.getByPlaceholderText('e.g. Groq, Together, Azure'), {
    target: { value: 'Groq' },
  });
  fireEvent.input(screen.getByPlaceholderText('https://api.example.com/v1'), {
    target: { value: 'https://api.groq.com/v1' },
  });
  fireEvent.input(screen.getByPlaceholderText('Model name'), {
    target: { value: 'llama-3.1-70b' },
  });
};

describe('parseContextWindow', () => {
  it('reads whole token counts, with or without thousands separators', () => {
    expect(parseContextWindow('32768')).toBe(32768);
    expect(parseContextWindow(' 128,000 ')).toBe(128000);
    expect(parseContextWindow('1_000_000')).toBe(1000000);
  });

  it('treats a blank value as unset', () => {
    expect(parseContextWindow('')).toBeUndefined();
    expect(parseContextWindow('  ')).toBeUndefined();
  });

  it('rejects anything that is not a whole number above 0', () => {
    expect(parseContextWindow('0')).toBeNull();
    expect(parseContextWindow('12.5')).toBeNull();
    expect(parseContextWindow('-4096')).toBeNull();
    expect(parseContextWindow('1e6')).toBeNull();
    expect(parseContextWindow('abc')).toBeNull();
    expect(parseContextWindow('99999999999999999999')).toBeNull();
  });
});

describe('CustomProviderForm — context window', () => {
  const onCreated = vi.fn();
  const onBack = vi.fn();

  beforeEach(() => {
    vi.clearAllMocks();
    mockCreateCustomProvider.mockResolvedValue({});
    mockUpdateCustomProvider.mockResolvedValue({});
  });

  it('sends a typed context window on create', async () => {
    render(() => (
      <CustomProviderForm agentName="test-agent" onCreated={onCreated} onBack={onBack} />
    ));
    expect(screen.getByText('Context window (tokens)')).toBeDefined();
    fillCreateForm();
    fireEvent.input(contextInput(1), { target: { value: '32,768' } });
    fireEvent.click(screen.getByText('Connect'));

    await waitFor(() => expect(mockCreateCustomProvider).toHaveBeenCalled());
    expect(mockCreateCustomProvider.mock.calls[0][1].models).toEqual([
      { model_name: 'llama-3.1-70b', context_window: 32768 },
    ]);
  });

  it('refuses to submit an invalid context window', async () => {
    render(() => (
      <CustomProviderForm agentName="test-agent" onCreated={onCreated} onBack={onBack} />
    ));
    fillCreateForm();
    fireEvent.input(contextInput(1), { target: { value: 'lots' } });
    expect(contextInput(1).getAttribute('aria-invalid')).toBe('true');
    fireEvent.click(screen.getByText('Connect'));

    await waitFor(() => {
      expect(screen.getByRole('alert').textContent).toBe(
        'Context window of llama-3.1-70b must be a whole number of tokens above 0',
      );
    });
    expect(mockCreateCustomProvider).not.toHaveBeenCalled();
  });

  it('shows the saved context window when editing and keeps it on save', async () => {
    render(() => (
      <CustomProviderForm
        agentName="test-agent"
        onCreated={onCreated}
        onBack={onBack}
        initialData={{
          id: 'cp-1',
          name: 'Groq',
          alias: null,
          base_url: 'https://api.groq.com/openai/v1',
          api_kind: 'openai',
          has_api_key: true,
          models: [
            {
              model_name: 'llama-3.1-70b',
              input_price_per_million_tokens: 0.59,
              context_window: 32000,
            },
          ],
          created_at: '2026-03-04T00:00:00Z',
        }}
      />
    ));
    expect(contextInput(1).value).toBe('32000');
    expect(contextInput(1).getAttribute('aria-invalid')).toBe('false');

    fireEvent.input(screen.getByLabelText('Model 1 input price per million tokens'), {
      target: { value: '0.6' },
    });
    fireEvent.click(screen.getByText('Save changes'));

    await waitFor(() => expect(mockUpdateCustomProvider).toHaveBeenCalled());
    expect(mockUpdateCustomProvider.mock.calls[0][2].models).toEqual([
      { model_name: 'llama-3.1-70b', input_price_per_million_tokens: 0.6, context_window: 32000 },
    ]);
  });

  it('keeps an estimated price flagged when only the context window changes', async () => {
    mockProbeCustomProvider.mockResolvedValue({
      models: [
        {
          model_name: 'openai/gpt-4o-mini',
          input_price_per_million_tokens: 0.15,
          price_estimated: true,
        },
      ],
    });
    render(() => (
      <CustomProviderForm agentName="test-agent" onCreated={onCreated} onBack={onBack} />
    ));
    fireEvent.input(screen.getByPlaceholderText('e.g. Groq, Together, Azure'), {
      target: { value: 'Mammouth AI' },
    });
    fireEvent.input(screen.getByPlaceholderText('https://api.example.com/v1'), {
      target: { value: 'https://api.mammouth.ai/v1' },
    });
    fireEvent.click(screen.getByText('Fetch models'));
    await waitFor(() => expect(contextInput(1).value).toBe(''));

    fireEvent.input(contextInput(1), { target: { value: '128000' } });
    fireEvent.click(screen.getByText('Connect'));

    await waitFor(() => expect(mockCreateCustomProvider).toHaveBeenCalled());
    expect(mockCreateCustomProvider.mock.calls[0][1].models).toEqual([
      {
        model_name: 'openai/gpt-4o-mini',
        input_price_per_million_tokens: 0.15,
        context_window: 128000,
        price_estimated: true,
      },
    ]);
  });

  it('shows the detected llama.cpp window, and a typed one replaces it', async () => {
    mockProbeCustomProvider.mockResolvedValue({
      models: [
        { model_name: 'qwen3-8b', context_window: 128000, runtime_context_window: 8192 },
        { model_name: 'gemma-3', runtime_context_window: 4096 },
      ],
    });
    render(() => (
      <CustomProviderForm agentName="test-agent" onCreated={onCreated} onBack={onBack} />
    ));
    fireEvent.input(screen.getByPlaceholderText('e.g. Groq, Together, Azure'), {
      target: { value: 'Local llama' },
    });
    fireEvent.input(screen.getByPlaceholderText('https://api.example.com/v1'), {
      target: { value: 'http://localhost:8080/v1' },
    });
    fireEvent.click(screen.getByText('Fetch models'));
    // The window the gateway routes with is the detected one, not the default.
    await waitFor(() => expect(contextInput(1).value).toBe('8192'));
    expect(contextInput(2).value).toBe('4096');

    fireEvent.input(contextInput(1), { target: { value: '16384' } });
    fireEvent.click(screen.getByText('Connect'));

    await waitFor(() => expect(mockCreateCustomProvider).toHaveBeenCalled());
    expect(mockCreateCustomProvider.mock.calls[0][1].models).toEqual([
      { model_name: 'qwen3-8b', context_window: 16384 },
      { model_name: 'gemma-3', context_window: 4096, runtime_context_window: 4096 },
    ]);
  });
});
