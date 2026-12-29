import { fireEvent, render, screen } from '@solidjs/testing-library';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  modalProps: vi.fn(),
  providers: [] as Record<string, unknown>[],
  customProviders: [] as Record<string, unknown>[],
}));

vi.mock('@solidjs/meta', () => ({ Title: () => null, Meta: () => null }));
vi.mock('@solidjs/router', () => ({
  useNavigate: () => vi.fn(),
  useSearchParams: () => [{}, vi.fn()],
}));
vi.mock('../../src/services/auth-client.js', () => ({
  authClient: { useSession: () => () => ({ data: { user: { id: 'u1' } } }) },
}));
vi.mock('../../src/services/right-sidebar.jsx', () => ({
  useRightSidebar: () => ({ content: () => null }),
}));
vi.mock('../../src/services/setup-status.js', () => ({
  checkIsSelfHosted: () => Promise.resolve(true),
}));
vi.mock('../../src/components/ProviderSelectModal.jsx', () => ({
  default: (props: { providerDeepLink: unknown }) => {
    h.modalProps(props.providerDeepLink);
    return <div data-testid="provider-modal" />;
  },
}));
vi.mock('../../src/components/ConnectPlatformBlock.jsx', () => ({ default: () => null }));
vi.mock('../../src/components/PlatformTagRow.jsx', () => ({ default: () => null }));
vi.mock('../../src/components/RoutingModals.js', () => ({ default: () => null }));
vi.mock('../../src/pages/RoutingDefaultTierSection.js', () => ({ default: () => null }));
vi.mock('../../src/pages/Playground.jsx', () => ({ default: () => null }));
vi.mock('../../src/components/WingmanDevTools.jsx', () => ({ default: () => null }));
vi.mock('../../src/services/api/messages.js', () => ({
  getMessages: () => Promise.resolve({ items: [] }),
}));
vi.mock('../../src/services/api.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../src/services/api.js')>()),
  ensureDefaultKey: () =>
    Promise.resolve({ agent: { name: 'default', display_name: 'default' }, apiKey: 'mnfst_x' }),
  getAgents: () => Promise.resolve({ agents: [] }),
  getAvailableModels: () => Promise.resolve([]),
  getCustomProviders: () => Promise.resolve(h.customProviders),
  getPlaygroundAgent: () => Promise.resolve({ name: 'playground' }),
  getProviders: () => Promise.resolve(h.providers),
  getTierAssignments: () => Promise.resolve([]),
  listModelParams: () => Promise.resolve([]),
}));

import Welcome from '../../src/pages/Welcome';

const row = async (name: string) => {
  const label = await screen.findByText(name);
  return label.closest('button')!;
};

const openLocalTab = async () => {
  render(() => <Welcome />);
  fireEvent.click(await screen.findByRole('tab', { name: 'Local' }));
};

describe('Welcome, Local tab', () => {
  beforeEach(() => {
    localStorage.clear();
    h.modalProps.mockClear();
    h.providers = [];
    h.customProviders = [];
  });

  it.each([
    ['LM Studio', 'lmstudio'],
    ['llama.cpp', 'llamacpp'],
    ['Ollama', 'ollama'],
  ])('opens %s as a local server, not as an API key form', async (name, providerId) => {
    await openLocalTab();
    fireEvent.click(await row(name));

    await screen.findByTestId('provider-modal');
    expect(h.modalProps).toHaveBeenCalledWith({ providerId, authType: 'local' });
  });

  it('shows active local servers as connected, without a key', async () => {
    h.customProviders = [
      { id: 'c1', name: 'LM Studio' },
      { id: 'c2', name: 'llama.cpp' },
    ];
    h.providers = [
      { provider: 'custom:c1', auth_type: 'local', is_active: true, has_api_key: false },
      { provider: 'custom:c2', auth_type: 'local', is_active: false, has_api_key: false },
      { provider: 'ollama', auth_type: 'local', is_active: true, has_api_key: false },
    ];
    render(() => <Welcome />);
    // A connected provider makes the setup resume one step further.
    fireEvent.click(await screen.findByRole('button', { name: 'Back to providers' }));
    fireEvent.click(await screen.findByRole('tab', { name: 'Local' }));

    expect((await row('LM Studio')).textContent).toContain('Connected');
    expect((await row('Ollama')).textContent).toContain('Connected');
    expect((await row('llama.cpp')).textContent).not.toContain('Connected');
    expect(document.body.textContent).toContain('2 providers connected.');
  });
});
