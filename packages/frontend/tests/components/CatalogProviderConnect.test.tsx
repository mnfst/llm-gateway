import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@solidjs/testing-library';
import CatalogProviderConnect from '../../src/components/CatalogProviderConnect';
import { connectCatalogProvider } from '../../src/services/api/provider-catalog';
import type { ProviderDef } from '../../src/services/providers';

const toastSuccess = vi.fn();
vi.mock('../../src/services/toast-store.js', () => ({
  toast: { success: (m: string) => toastSuccess(m), error: vi.fn() },
}));

const ACME: ProviderDef = {
  id: 'acme',
  name: 'Acme AI',
  catalogCompatible: true,
  catalogKeyUrl: 'https://acme.ai/keys',
  color: '#123456',
  initial: 'A',
  subtitle: '',
  models: [],
  keyPrefix: 'ak-',
  minKeyLength: 8,
  keyPlaceholder: 'ak-...',
};

describe('CatalogProviderConnect', () => {
  beforeEach(() => {
    vi.mocked(connectCatalogProvider).mockReset();
    toastSuccess.mockReset();
  });

  it('connects with an API key and reports success', async () => {
    vi.mocked(connectCatalogProvider).mockResolvedValue({
      id: 'cp-1',
      name: 'Acme AI',
      provider: 'custom:cp-1',
    });
    const onConnected = vi.fn();
    render(() => (
      <CatalogProviderConnect
        provider={ACME}
        authType="api_key"
        onConnected={onConnected}
        onClose={vi.fn()}
      />
    ));
    expect(screen.getByText('Connect Acme AI')).toBeTruthy();
    expect(screen.getByText('Pay per token with your own key')).toBeTruthy();
    expect(screen.getByText('Get a key from Acme AI').getAttribute('href')).toBe(
      'https://acme.ai/keys',
    );
    const submit = screen.getByRole('button', { name: 'Connect' }) as HTMLButtonElement;
    expect(submit.disabled).toBe(true);
    fireEvent.input(screen.getByLabelText('API key'), { target: { value: ' ak-12345678 ' } });
    expect(submit.disabled).toBe(false);
    fireEvent.submit(submit.closest('form')!);
    await waitFor(() => expect(onConnected).toHaveBeenCalled());
    expect(connectCatalogProvider).toHaveBeenCalledWith('acme', 'api_key', 'ak-12345678');
    expect(toastSuccess).toHaveBeenCalledWith('Acme AI connected');
  });

  it('asks for a plan token for subscriptions and shows the server error', async () => {
    vi.mocked(connectCatalogProvider).mockRejectedValueOnce(new Error('Invalid token'));
    render(() => (
      <CatalogProviderConnect
        provider={{ ...ACME, subtitle: 'GLM Coding Plan', catalogKeyUrl: undefined }}
        authType="subscription"
        onConnected={vi.fn()}
        onClose={vi.fn()}
      />
    ));
    expect(screen.getByText('GLM Coding Plan')).toBeTruthy();
    expect(screen.queryByText(/Get a token/)).toBeNull();
    fireEvent.input(screen.getByLabelText('Plan token'), { target: { value: 'ak-plan-123456' } });
    fireEvent.click(screen.getByRole('button', { name: 'Connect' }));
    await waitFor(() => expect(screen.getByRole('alert').textContent).toBe('Invalid token'));
  });

  it('falls back to a generic error, and cancels', async () => {
    vi.mocked(connectCatalogProvider).mockRejectedValueOnce('boom');
    const onClose = vi.fn();
    render(() => (
      <CatalogProviderConnect
        provider={ACME}
        authType="subscription"
        onConnected={vi.fn()}
        onClose={onClose}
      />
    ));
    expect(screen.getByText('Use your plan with Manifest')).toBeTruthy();
    fireEvent.input(screen.getByLabelText('Plan token'), { target: { value: 'ak-plan-123456' } });
    fireEvent.click(screen.getByRole('button', { name: 'Connect' }));
    await waitFor(() =>
      expect(screen.getByRole('alert').textContent).toBe('Could not connect the provider'),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(onClose).toHaveBeenCalled();
  });
});
