import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, waitFor } from '@solidjs/testing-library';

const getCustomProviders = vi.fn();
vi.mock('../../src/services/api/routing.js', () => ({
  getCustomProviders: (...args: unknown[]) => getCustomProviders(...args),
}));

import { getProviderCatalog } from '../../src/services/api/provider-catalog.js';
import CatalogLogo from '../../src/components/CatalogLogo';
import CustomProviderMark from '../../src/components/CustomProviderMark';
import ProviderMark from '../../src/components/ProviderMark';
import {
  customProviderId,
  isHandAddedProvider,
  rememberCustomProviders,
} from '../../src/services/custom-provider-index';
import {
  linkedCatalogProvider,
  loadLinkedCatalogProvider,
  resetProviderCatalog,
} from '../../src/services/provider-catalog-store';

const svg = (body: string) => `data:image/svg+xml;base64,${btoa(`<svg>${body}</svg>`)}`;
const COLOR_LOGO = svg('<path fill="#f60"/>');
const TEXT_COLOR_LOGO = svg('<path fill="currentColor"/>');

const saved = (extra: object = {}) => ({
  id: 'cp-1',
  name: 'Acme',
  base_url: 'https://api.acme.test/v1',
  catalog_provider_id: 'acme' as string | null,
  ...extra,
});

function offer(logo: string | null) {
  vi.mocked(getProviderCatalog).mockResolvedValue({
    source: 'catalog',
    version: 1,
    providers: [
      {
        id: 'acme',
        name: 'Acme',
        description: null,
        logo,
        color: null,
        sortOrder: 1,
        connections: [],
      },
    ],
  });
}

describe('marks of providers stored as custom ones', () => {
  beforeEach(() => {
    resetProviderCatalog();
    rememberCustomProviders([]);
    getCustomProviders.mockReset();
    getCustomProviders.mockImplementation(async () => rememberCustomProviders([saved()]));
    offer(COLOR_LOGO);
  });
  afterEach(() => vi.mocked(getProviderCatalog).mockReset());

  it('draws the catalog logo of a provider connected from the catalog, from its id alone', async () => {
    const { container } = render(() => <CustomProviderMark provider="custom:cp-1/zai/glm-5" />);
    await waitFor(() =>
      expect(container.querySelector('img')?.getAttribute('src')).toBe(COLOR_LOGO),
    );
    expect(container.querySelector('.custom-provider-mark')?.getAttribute('title')).toBe('Acme');
    expect(isHandAddedProvider('custom:cp-1')).toBe(false);
  });

  it('prefers that logo to the brand of the model', async () => {
    const { container } = render(() => (
      <CustomProviderMark provider="custom:cp-1" name="Acme" model="nvidia/nemotron" />
    ));
    await waitFor(() =>
      expect(container.querySelector('img')?.getAttribute('src')).toBe(COLOR_LOGO),
    );
  });

  it('keeps the initial of a provider added by hand', async () => {
    rememberCustomProviders([saved({ name: 'Mine', catalog_provider_id: null })]);
    const { container } = render(() => <ProviderMark providerId="custom:cp-1" size={32} />);
    await Promise.resolve();
    expect(container.textContent).toBe('M');
    expect(getCustomProviders).not.toHaveBeenCalled();
    expect(getProviderCatalog).not.toHaveBeenCalled();
    expect(isHandAddedProvider('custom:cp-1')).toBe(true);
    expect(isHandAddedProvider('custom:unread')).toBe(false);
  });

  it('recognises a known brand by address, and falls back on the model for a deleted provider', () => {
    const known = render(() => (
      <CustomProviderMark provider="custom:x" name="Mine" baseUrl="https://api.cohere.ai/v1" />
    ));
    expect(known.container.querySelector('img')?.getAttribute('src')).toBe('/icons/cohere.svg');
    const gone = render(() => (
      <CustomProviderMark provider="custom:x" model="custom:x/zeta-1" size={14} />
    ));
    expect(gone.container.textContent).toBe('Z');
    const nameless = render(() => <CustomProviderMark provider="custom" size={24} />);
    expect(nameless.container.textContent).toBe('C');
  });

  it('asks once for an unknown id, and again only after a failure', async () => {
    getCustomProviders.mockRejectedValueOnce(new Error('offline'));
    await loadLinkedCatalogProvider('custom:gone');
    getCustomProviders.mockResolvedValue([]);
    await loadLinkedCatalogProvider('custom:gone');
    await loadLinkedCatalogProvider('custom:gone');
    await loadLinkedCatalogProvider('openai');
    expect(getCustomProviders).toHaveBeenCalledTimes(2);
    expect(linkedCatalogProvider('custom:gone')).toBeUndefined();
  });

  it('reads ids out of provider and model references', () => {
    expect(customProviderId('custom:a/b/c')).toBe('a');
    expect(customProviderId('custom:')).toBeNull();
    expect(customProviderId('openai')).toBeNull();
    expect(customProviderId(null)).toBeNull();
  });
});

describe('CatalogLogo', () => {
  it('paints a one-color logo in the text color', () => {
    const { container } = render(() => <CatalogLogo src={TEXT_COLOR_LOGO} size={24} />);
    expect(container.querySelector('img')).toBeNull();
    const mark = container.querySelector<HTMLElement>('.catalog-logo--text-color')!;
    expect(mark.style.width).toBe('24px');
    expect(mark.style.getPropertyValue('--catalog-logo')).toContain(TEXT_COLOR_LOGO);
  });

  it.each([COLOR_LOGO, 'data:image/png;base64,iVBORw0KGgo=', 'data:image/svg+xml;base64,%%%'])(
    'shows any other logo as an image',
    (src) => {
      const { container } = render(() => <CatalogLogo src={src} size={20} />);
      expect(container.querySelector('img')?.getAttribute('src')).toBe(src);
    },
  );
});
