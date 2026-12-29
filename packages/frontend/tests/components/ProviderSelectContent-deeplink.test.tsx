import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@solidjs/testing-library';

vi.mock('../../src/services/api.js', () => ({
  connectProvider: vi.fn(),
  disconnectProvider: vi.fn().mockResolvedValue({ notifications: [] }),
  probeCustomProvider: vi.fn().mockResolvedValue({ models: [{ model_name: 'llama-3.1-8b' }] }),
  createCustomProvider: vi.fn().mockResolvedValue({ id: 'cp-1' }),
  deleteCustomProvider: vi.fn().mockResolvedValue({}),
  updateCustomProvider: vi.fn().mockResolvedValue({}),
}));

vi.mock('../../src/services/setup-status.js', () => ({
  checkIsSelfHosted: vi.fn().mockResolvedValue(true),
  checkIsOllamaAvailable: vi.fn().mockResolvedValue(false),
  checkLocalLlmHost: vi.fn().mockResolvedValue('localhost'),
}));

vi.mock('../../src/services/toast-store.js', () => ({
  toast: { error: vi.fn(), success: vi.fn(), warning: vi.fn() },
}));

vi.mock('../../src/components/ProviderIcon.js', () => ({
  providerIcon: () => null,
  customProviderLogo: () => null,
}));

vi.mock('../../src/services/oauth-popup.js', () => ({
  monitorOAuthPopup: vi.fn(),
}));

import ProviderSelectContent from '../../src/components/ProviderSelectContent';
import {
  connectProvider,
  createCustomProvider,
  probeCustomProvider,
  updateCustomProvider,
  type CustomProviderData,
} from '../../src/services/api.js';

const customProvider: CustomProviderData = {
  id: 'cp-1',
  name: 'My Custom Endpoint',
  base_url: 'https://api.example.com/v1',
  api_kind: 'openai',
  models: [{ model_name: 'my-model' }],
} as unknown as CustomProviderData;

describe('ProviderSelectContent — providerDeepLink', () => {
  const onUpdate = vi.fn();

  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('shows the correct provider name in the detail view', () => {
    render(() => (
      <ProviderSelectContent
        agentName="test-agent"
        providers={[]}
        providerDeepLink={{ providerId: 'anthropic' }}
        onUpdate={onUpdate}
        onClose={vi.fn()}
      />
    ));
    expect(screen.getByText('Anthropic')).toBeDefined();
  });

  it.each([
    ['llamacpp', 'llama.cpp', 8080],
    ['lmstudio', 'LM Studio', 1234],
  ])(
    'discovers and saves models from the %s local page connection',
    async (providerId, name, port) => {
      const onClose = vi.fn();
      render(() => (
        <ProviderSelectContent
          agentName="test-agent"
          providers={[]}
          providerDeepLink={{ providerId, authType: 'local' }}
          onUpdate={onUpdate}
          onClose={onClose}
        />
      ));

      fireEvent.click(await screen.findByRole('button', { name: 'Connect 1 model' }));

      const baseUrl = `http://localhost:${port}/v1`;
      expect(probeCustomProvider).toHaveBeenCalledWith('test-agent', baseUrl);
      expect(createCustomProvider).toHaveBeenCalledWith('test-agent', {
        name,
        base_url: baseUrl,
        models: [
          {
            model_name: 'llama-3.1-8b',
            input_price_per_million_tokens: 0,
            output_price_per_million_tokens: 0,
          },
        ],
      });
      expect(connectProvider).not.toHaveBeenCalled();
      await waitFor(() => expect(onClose).toHaveBeenCalledOnce());
    },
  );

  it('edits a saved llama.cpp connection from its local page tile', async () => {
    render(() => (
      <ProviderSelectContent
        agentName="test-agent"
        providers={[]}
        customProviders={[
          {
            ...customProvider,
            id: 'cp-alias',
            name: 'llama-cpp',
            base_url: 'http://localhost:9080/v1',
            models: [{ model_name: 'llama-3.1-8b' }],
          },
          {
            ...customProvider,
            name: 'llama.cpp',
            base_url: 'http://localhost:9090/v1',
            models: [{ model_name: 'llama-3.1-8b' }],
          },
        ]}
        providerDeepLink={{ providerId: 'llamacpp', authType: 'local' }}
        onUpdate={onUpdate}
      />
    ));

    fireEvent.click(await screen.findByRole('button', { name: 'Save changes' }));

    expect(probeCustomProvider).toHaveBeenCalledWith('test-agent', 'http://localhost:9090/v1');
    expect(updateCustomProvider).toHaveBeenCalledWith('test-agent', 'cp-1', {
      models: [
        {
          model_name: 'llama-3.1-8b',
          input_price_per_million_tokens: 0,
          output_price_per_million_tokens: 0,
        },
      ],
    });
    expect(createCustomProvider).not.toHaveBeenCalled();
  });

  it('opens the custom-provider editor for a custom: deep link', async () => {
    // A `custom:<id>` deep link cannot resolve to a standard provider; the modal
    // must open the custom-provider editor for the matching custom provider.
    render(() => (
      <ProviderSelectContent
        agentName="test-agent"
        providers={[]}
        customProviders={[customProvider]}
        providerDeepLink={{ providerId: 'custom:cp-1', authType: 'api_key' }}
        onUpdate={onUpdate}
        onClose={vi.fn()}
      />
    ));
    await waitFor(() => expect(screen.getByText('Edit custom provider')).toBeDefined());
    // The provider list view is not shown.
    expect(screen.queryByText('Connect providers')).toBeNull();
  });

  it('resolves a custom: deep link once its custom providers load asynchronously', async () => {
    // The custom provider list can arrive after the modal mounts (resource still
    // resolving). The effect-based opener fires once the matching id appears.
    const [providersList, setProvidersList] = (await import('solid-js')).createSignal<
      CustomProviderData[]
    >([]);
    render(() => (
      <ProviderSelectContent
        agentName="test-agent"
        providers={[]}
        customProviders={providersList()}
        providerDeepLink={{ providerId: 'custom:cp-1' }}
        onUpdate={onUpdate}
        onClose={vi.fn()}
      />
    ));
    // Initially no match → the editor has not opened yet.
    expect(screen.queryByText('Edit custom provider')).toBeNull();
    setProvidersList([customProvider]);
    await waitFor(() => expect(screen.getByText('Edit custom provider')).toBeDefined());
  });

  it('opens no editor for a custom: deep link with no matching provider', () => {
    render(() => (
      <ProviderSelectContent
        agentName="test-agent"
        providers={[]}
        customProviders={[]}
        providerDeepLink={{ providerId: 'custom:missing' }}
        onUpdate={onUpdate}
        onClose={vi.fn()}
      />
    ));
    // No custom provider matches → the editor never opens (nothing renders).
    expect(screen.queryByText('Edit custom provider')).toBeNull();
  });
});
