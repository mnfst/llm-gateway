import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@solidjs/testing-library';

const updateCustomProvider = vi.fn();
vi.mock('../../src/services/api.js', () => ({
  createCustomProvider: vi.fn(),
  updateCustomProvider: (...args: unknown[]) => updateCustomProvider(...args),
  deleteCustomProvider: vi.fn(),
  probeCustomProvider: vi.fn(),
  getProviders: vi.fn().mockResolvedValue([]),
  connectProvider: vi.fn(),
  disconnectProvider: vi.fn(),
  renameProviderKey: vi.fn(),
  revokeOpenaiOAuth: vi.fn(),
}));
vi.mock('../../src/services/setup-status.js', () => ({
  checkIsSelfHosted: vi.fn().mockResolvedValue(false),
}));
vi.mock('../../src/services/toast-store.js', () => ({
  toast: { error: vi.fn(), success: vi.fn(), warning: vi.fn() },
}));

import CustomProviderForm from '../../src/components/CustomProviderForm';
import { getProviderCatalog } from '../../src/services/api/provider-catalog.js';
import { resetProviderCatalog } from '../../src/services/provider-catalog-store';

const initialData = {
  id: 'cp-1',
  name: 'Acme',
  alias: 'acme',
  base_url: 'https://api.acme.test/v1',
  api_kind: 'openai' as const,
  has_api_key: true,
  models: [{ model_name: 'acme-1' }],
  catalog_provider_id: 'acme',
  created_at: '2026-12-01T00:00:00Z',
};

function open(offered: boolean) {
  resetProviderCatalog();
  vi.mocked(getProviderCatalog).mockResolvedValue({
    source: 'catalog',
    version: 1,
    providers: offered
      ? [
          {
            id: 'acme',
            name: 'Acme',
            description: null,
            logo: null,
            color: null,
            sortOrder: 1,
            connections: [],
          },
        ]
      : [],
  });
  render(() => (
    <CustomProviderForm
      agentName="demo"
      initialData={initialData}
      onCreated={vi.fn()}
      onBack={vi.fn()}
    />
  ));
}

describe('CustomProviderForm for a provider connected from the catalog', () => {
  beforeEach(() => {
    updateCustomProvider.mockReset();
    updateCustomProvider.mockResolvedValue({});
  });

  it('leaves the address and the models to Manifest', async () => {
    open(true);
    await screen.findByText('Edit Acme');
    expect(screen.queryByLabelText('Base URL')).toBeNull();
    expect(screen.queryByText('API format')).toBeNull();
    expect(screen.queryByText('Models')).toBeNull();

    fireEvent.input(screen.getByLabelText('Provider name'), { target: { value: 'Acme EU' } });
    fireEvent.click(screen.getByText('Save changes'));
    await waitFor(() =>
      expect(updateCustomProvider).toHaveBeenCalledWith('demo', 'cp-1', {
        name: 'Acme EU',
        alias: 'acme',
      }),
    );
  });

  it('is an ordinary custom provider once the catalog stopped offering it', async () => {
    open(false);
    await waitFor(() => expect(getProviderCatalog).toHaveBeenCalled());
    expect(screen.getByText('Edit custom provider')).toBeDefined();
    expect(screen.getByLabelText('Base URL')).toBeDefined();
  });
});
