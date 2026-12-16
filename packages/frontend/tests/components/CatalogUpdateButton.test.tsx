import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@solidjs/testing-library';
import CatalogUpdateButton from '../../src/components/CatalogUpdateButton';
import { refreshModelCatalog } from '../../src/services/api/provider-catalog';

const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn(), warning: vi.fn() }));
vi.mock('../../src/services/toast-store.js', () => ({ toast }));

const selfHosted = vi.hoisted(() => ({ value: true }));
vi.mock('../../src/services/setup-status.js', () => ({
  checkIsSelfHosted: () => Promise.resolve(selfHosted.value),
}));

const loadProviderCatalog = vi.hoisted(() => vi.fn(() => Promise.resolve()));
vi.mock('../../src/services/provider-catalog-store.js', () => ({ loadProviderCatalog }));

const status = { enabled: true, loaded: true, version: 24, fetchedAt: null, lastError: null };

async function click() {
  fireEvent.click(await screen.findByRole('button', { name: 'Check for model updates' }));
}

describe('CatalogUpdateButton', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    selfHosted.value = true;
  });

  it('applies a new catalog version, reloads the providers and tells the page', async () => {
    vi.mocked(refreshModelCatalog).mockResolvedValueOnce({ ...status, applied: true, version: 25 });
    const onUpdated = vi.fn();
    render(() => <CatalogUpdateButton onUpdated={onUpdated} />);
    await click();
    await waitFor(() =>
      expect(toast.success).toHaveBeenCalledWith('Model catalog updated to version 25.'),
    );
    expect(loadProviderCatalog).toHaveBeenCalledWith(true);
    expect(onUpdated).toHaveBeenCalled();
  });

  it('says when nothing changed, when the catalog is off and when it cannot be reached', async () => {
    render(() => <CatalogUpdateButton />);
    vi.mocked(refreshModelCatalog).mockResolvedValueOnce({ ...status, applied: false });
    await click();
    await waitFor(() =>
      expect(toast.success).toHaveBeenCalledWith('Already up to date (version 24).'),
    );
    vi.mocked(refreshModelCatalog).mockResolvedValueOnce({
      ...status,
      enabled: false,
      applied: false,
    });
    await click();
    await waitFor(() => expect(toast.warning).toHaveBeenCalled());
    vi.mocked(refreshModelCatalog).mockResolvedValueOnce({
      ...status,
      applied: false,
      lastError: 'the server answered 503',
    });
    await click();
    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith(
        'Could not reach the model catalog: the server answered 503',
      ),
    );
    vi.mocked(refreshModelCatalog).mockRejectedValueOnce(new Error('Not Found'));
    await click();
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('Not Found'));
    expect(loadProviderCatalog).not.toHaveBeenCalled();
  });

  it('is not shown on Cloud', async () => {
    selfHosted.value = false;
    render(() => <CatalogUpdateButton />);
    await Promise.resolve();
    await new Promise((r) => setTimeout(r, 0));
    expect(screen.queryByRole('button', { name: 'Check for model updates' })).toBeNull();
  });
});
