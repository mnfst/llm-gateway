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
      <CatalogProviderConnect provider={ACME} onConnected={onConnected} onClose={vi.fn()} />
    ));
    expect(screen.getByText('Connect Acme AI')).toBeTruthy();
    expect(screen.getByText('Pay per token with your own key')).toBeTruthy();
    expect(screen.getByText('Get Acme AI API key').getAttribute('href')).toBe(
      'https://acme.ai/keys',
    );
    const submit = screen.getByRole('button', { name: 'Connect' }) as HTMLButtonElement;
    expect(submit.disabled).toBe(true);
    fireEvent.input(screen.getByLabelText('API key'), { target: { value: ' ak-12345678 ' } });
    expect(submit.disabled).toBe(false);
    fireEvent.submit(submit.closest('form')!);
    await waitFor(() => expect(onConnected).toHaveBeenCalled());
    expect(connectCatalogProvider).toHaveBeenCalledWith('acme', 'ak-12345678');
    expect(toastSuccess).toHaveBeenCalledWith('Acme AI connected');
  });

  it('shows the description from the catalog and the server error', async () => {
    vi.mocked(connectCatalogProvider).mockRejectedValueOnce(new Error('Invalid token'));
    render(() => (
      <CatalogProviderConnect
        provider={{ ...ACME, subtitle: 'Open models at cost', catalogKeyUrl: undefined }}
        onConnected={vi.fn()}
        onClose={vi.fn()}
      />
    ));
    expect(screen.getByText('Open models at cost')).toBeTruthy();
    expect(screen.queryByText(/Get a key/)).toBeNull();
    fireEvent.input(screen.getByLabelText('API key'), { target: { value: 'ak-plan-123456' } });
    fireEvent.click(screen.getByRole('button', { name: 'Connect' }));
    await waitFor(() => expect(screen.getByRole('alert').textContent).toBe('Invalid token'));
  });

  it('closes on Escape and on a click outside, not on one inside', () => {
    const onClose = vi.fn();
    render(() => (
      <CatalogProviderConnect provider={ACME} onConnected={vi.fn()} onClose={onClose} />
    ));
    const dialog = screen.getByRole('dialog', { name: 'Connect Acme AI' });
    fireEvent.click(dialog);
    fireEvent.keyDown(dialog, { key: 'Tab' });
    expect(onClose).not.toHaveBeenCalled();
    fireEvent.keyDown(dialog, { key: 'Escape' });
    fireEvent.click(dialog.parentElement!);
    expect(onClose).toHaveBeenCalledTimes(2);
  });

  it('falls back to a generic error, and cancels', async () => {
    vi.mocked(connectCatalogProvider).mockRejectedValueOnce('boom');
    const onClose = vi.fn();
    render(() => (
      <CatalogProviderConnect provider={ACME} onConnected={vi.fn()} onClose={onClose} />
    ));
    fireEvent.input(screen.getByLabelText('API key'), { target: { value: 'ak-plan-123456' } });
    fireEvent.click(screen.getByRole('button', { name: 'Connect' }));
    await waitFor(() =>
      expect(screen.getByRole('alert').textContent).toBe('Could not connect the provider'),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(onClose).toHaveBeenCalled();
  });
});
