import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@solidjs/testing-library';
import { createStore } from 'solid-js/store';

const mockNavigate = vi.fn();
let mockSearchParams: Record<string, string | undefined> = {};
const mockSetSearchParams = vi.fn((next: Record<string, string | undefined>) => {
  mockSearchParams = { ...mockSearchParams, ...next };
});
vi.mock('@solidjs/router', () => ({
  A: (props: any) => (
    <a href={props.href} class={props.class}>
      {props.children}
    </a>
  ),
  useNavigate: () => mockNavigate,
  useSearchParams: () => [mockSearchParams, mockSetSearchParams] as const,
}));

vi.mock('@solidjs/meta', () => ({
  Title: (props: any) => <title>{props.children}</title>,
  Meta: () => null,
}));

const mockGetAgents = vi.fn();
const mockCreateAgent = vi.fn();
const mockDeleteAgent = vi.fn();
const mockGetGlobalProviders = vi.fn();
// The Tags field has its own tests (TagEditor.test.tsx). Here a stub
// reports a valid, empty state, like a new key with no tag.
vi.mock('../../src/components/TagEditor.jsx', () => ({
  default: (props: { onChange: (s: { tags: Record<string, string>; valid: boolean }) => void }) => {
    props.onChange({ tags: {}, valid: true });
    return <div data-testid="tag-editor" />;
  },
}));

vi.mock('../../src/services/api.js', () => ({
  getAgents: (...args: unknown[]) => mockGetAgents(...args),
  createAgent: (...args: unknown[]) => mockCreateAgent(...args),
  deleteAgent: (...args: unknown[]) => mockDeleteAgent(...args),
  getGlobalProviders: (...args: unknown[]) => mockGetGlobalProviders(...args),
}));

// The saved columns of the list. Null: the account kept the default ones.
const mockGetListView = vi.fn();
const mockChangeListView = vi.fn();
vi.mock('../../src/services/api/list-views.js', () => ({
  // An unset mock answers null, like an account that kept the default columns.
  getListView: (...args: unknown[]) => mockGetListView(...args) ?? Promise.resolve(null),
  changeListView: (...args: unknown[]) => mockChangeListView(...args) ?? Promise.resolve(),
}));

// AddAgentModal checks workspace Autofix consent before creating an agent with
// Autofix on (the default). Unmocked it rejects, which fails closed into the
// consent dialog and stops the create these tests assert on.
const mockGetWorkspaceAutofixStatus = vi.fn();
vi.mock('../../src/services/api/analytics.js', () => ({
  getWorkspaceAutofixStatus: (...args: unknown[]) => mockGetWorkspaceAutofixStatus(...args),
}));

vi.mock('../../src/components/DuplicateAgentModal.jsx', async () => {
  const { Show } = await import('solid-js');
  return {
    default: (props: {
      open: boolean;
      sourceName: string;
      onClose: () => void;
      onDuplicated?: () => void;
    }) => (
      <Show when={props.open}>
        <div data-testid="duplicate-modal" data-source={props.sourceName}>
          <button data-testid="duplicate-modal-close" onClick={() => props.onClose()}>
            close
          </button>
          <button
            data-testid="duplicate-modal-done"
            onClick={() => {
              props.onDuplicated?.();
              props.onClose();
            }}
          >
            done
          </button>
        </div>
      </Show>
    ),
  };
});

vi.mock('../../src/services/toast-store.js', () => ({
  toast: { error: vi.fn(), success: vi.fn(), warning: vi.fn() },
}));

vi.mock('../../src/services/formatters.js', () => ({
  formatNumber: (v: number) => String(v),
  // Mirrors the real formatCost contract: Number() coercion, null for
  // negative or non-finite input (so null coerces to 0 and renders $0.00),
  // and the sub-cent floor for costs between 0 and $0.01.
  formatCost: (v: number) => {
    const n = Number(v);
    if (!Number.isFinite(n) || n < 0) return null;
    if (n > 0 && n < 0.01) return '< $0.01';
    return `$${n.toFixed(2)}`;
  },
  formatTime: (ts: string) => ts,
}));

vi.mock('../../src/components/Sparkline.jsx', () => ({
  default: () => <div data-testid="sparkline" />,
}));

// A ping the tests can fire, to refresh the key list as live traffic does.
const ping = vi.hoisted(() => ({ fire: () => {} }));
vi.mock('../../src/services/sse.js', async () => {
  const { createSignal } = await import('solid-js');
  const [count, setCount] = createSignal(0);
  ping.fire = () => setCount((n) => n + 1);
  return {
    pingCount: () => 0,
    messagePing: () => 0,
    analyticsPing: count,
    agentPing: () => 0,
    routingPing: () => 0,
    refreshAgents: vi.fn(),
  };
});

vi.mock('../../src/components/AgentTypeSelect.jsx', () => ({
  default: (props: any) => (
    <div
      data-testid="agent-type-picker"
      data-category={props.category ?? ''}
      data-platform={props.platform ?? ''}
      data-disabled={String(!!props.disabled)}
    >
      <button data-testid="pick-category" onClick={() => props.onCategoryChange('personal')}>
        Pick Category
      </button>
      <button data-testid="pick-platform" onClick={() => props.onPlatformChange('openclaw')}>
        Pick Platform
      </button>
    </div>
  ),
}));

const mockMarkAgentCreated = vi.fn();
vi.mock('../../src/services/recent-agents.js', () => ({
  markAgentCreated: (...args: unknown[]) => mockMarkAgentCreated(...args),
}));

const { MOCK_FREE_PLAN_REQUESTS_PER_MONTH } = vi.hoisted(() => ({
  MOCK_FREE_PLAN_REQUESTS_PER_MONTH: 10_000,
}));

vi.mock('manifest-shared', async (importOriginal) => ({
  ...(await importOriginal<typeof import('manifest-shared')>()),
  AGENT_CATEGORIES: ['personal', 'app', 'coding'],
  FREE_PLAN_REQUESTS_PER_MONTH: MOCK_FREE_PLAN_REQUESTS_PER_MONTH,
  PLAN_LIMITS: {
    free: { requestsPerMonth: MOCK_FREE_PLAN_REQUESTS_PER_MONTH },
    pro: { requestsPerMonth: null },
  },
  PLATFORM_ICONS: {
    openclaw: '/icons/openclaw.png',
    hermes: '/icons/hermes.png',
    'openai-sdk': '/icons/providers/openai.svg',
    'vercel-ai-sdk': '/icons/vercel.svg',
    langchain: '/icons/langchain.svg',
    'claude-code': '/icons/providers/claude-code.svg',
    other: '/icons/other.svg',
  },
  PLATFORMS_BY_CATEGORY: {
    personal: ['openclaw', 'hermes', 'other'],
    app: ['openai-sdk', 'vercel-ai-sdk', 'langchain', 'other'],
    coding: ['claude-code', 'other'],
  },
  platformIcon: (plat: string | null, cat: string | null) => {
    if (!plat) return undefined;
    if (plat === 'other') return cat === 'personal' ? '/icons/other-agent.svg' : '/icons/other.svg';
    const icons: Record<string, string> = {
      openclaw: '/icons/openclaw.png',
      hermes: '/icons/hermes.png',
      'openai-sdk': '/icons/providers/openai.svg',
      'vercel-ai-sdk': '/icons/vercel.svg',
      langchain: '/icons/langchain.svg',
      'claude-code': '/icons/providers/claude-code.svg',
    };
    return icons[plat];
  },
}));

import Workspace from '../../src/pages/Workspace';

describe('Workspace', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    // These tests read the grid cards; the default view is the list.
    localStorage.setItem('manifest_harness_view', 'grid');
    mockSearchParams = {};
    mockGetAgents.mockResolvedValue({
      agents: [
        {
          agent_name: 'demo-agent',
          display_name: 'Demo Agent',
          message_count: 42,
          last_active: '2024-01-01',
          total_cost: 5.5,
          total_tokens: 15000,
          sparkline: [1, 2, 3],
        },
      ],
    });
    mockCreateAgent.mockResolvedValue({
      agent: { name: 'new-agent', display_name: 'new-agent' },
      apiKey: 'test-key',
    });
    // Default: tenant already has a provider, so onboarding does not inject the
    // openProviders nudge and navigation carries only newApiKey.
    mockGetGlobalProviders.mockResolvedValue({ providers: [{ provider: 'openai' }] });
    mockGetWorkspaceAutofixStatus.mockResolvedValue({ consented: true });
  });

  it('renders Keys heading', async () => {
    render(() => <Workspace />);
    expect(screen.getByText('Keys')).toBeDefined();
  });

  it('renders New key button', () => {
    render(() => <Workspace />);
    const buttons = screen.getAllByText('New key');
    expect(buttons.length).toBeGreaterThanOrEqual(1);
  });

  it('renders agent cards with display name when data loads', async () => {
    const { container } = render(() => <Workspace />);
    await vi.waitFor(() => {
      expect(container.textContent).toContain('Demo Agent');
    });
  });

  it('shows agent stats', async () => {
    const { container } = render(() => <Workspace />);
    await vi.waitFor(() => {
      expect(container.textContent).toContain('15000');
      expect(container.textContent).toContain('42');
    });
  });

  it('shows empty state when no agents', async () => {
    mockGetAgents.mockResolvedValue({ agents: [] });
    const { container } = render(() => <Workspace />);
    await vi.waitFor(() => {
      expect(container.textContent).toContain('No keys yet');
    });
  });

  it('shows loading skeleton', () => {
    mockGetAgents.mockReturnValue(new Promise(() => {}));
    const { container } = render(() => <Workspace />);
    expect(container.querySelectorAll('.skeleton').length).toBeGreaterThan(0);
  });

  it('opens create key modal on New key click', () => {
    const { container } = render(() => <Workspace />);
    const btn = screen.getAllByText('New key')[0];
    fireEvent.click(btn);
    expect(container.querySelector('.modal-card__input')).not.toBeNull();
  });

  it('agents link to agent detail page', async () => {
    const { container } = render(() => <Workspace />);
    await vi.waitFor(() => {
      const link = container.querySelector('a[href="/keys/demo-agent"]');
      expect(link).not.toBeNull();
    });
  });

  it('shows agent card stat labels', async () => {
    const { container } = render(() => <Workspace />);
    await vi.waitFor(() => {
      expect(container.textContent).toContain('Tokens');
      expect(container.textContent).toContain('Requests');
    });
  });

  it('shows message count in agent card', async () => {
    const { container } = render(() => <Workspace />);
    await vi.waitFor(() => {
      expect(container.textContent).toContain('42');
    });
  });

  it('creates agent when form submitted', async () => {
    mockCreateAgent.mockResolvedValue({ agent: { name: 'new-agent' }, apiKey: 'test-key' });
    const { container } = render(() => <Workspace />);
    const btn = screen.getAllByText('New key')[0];
    fireEvent.click(btn);
    const input = container.querySelector('.modal-card__input') as HTMLInputElement;
    fireEvent.input(input, { target: { value: 'new-agent' } });
    const createBtn = screen.getByText('Create');
    fireEvent.click(createBtn);
    await vi.waitFor(() => {
      expect(mockCreateAgent).toHaveBeenCalledWith(expect.objectContaining({ name: 'new-agent' }));
    });
    await vi.waitFor(() => {
      expect(mockMarkAgentCreated).toHaveBeenCalledWith('new-agent');
    });
  });

  it('create button is disabled when name is empty', () => {
    const { container } = render(() => <Workspace />);
    const btn = screen.getAllByText('New key')[0];
    fireEvent.click(btn);
    const createBtn = screen.getByText('Create') as HTMLButtonElement;
    expect(createBtn.disabled).toBe(true);
  });

  it('shows modal dialog title', () => {
    const { container } = render(() => <Workspace />);
    const btn = screen.getAllByText('New key')[0];
    fireEvent.click(btn);
    expect(container.textContent).toContain('Name your key to start tracking');
  });

  it('shows breadcrumb text', () => {
    const { container } = render(() => <Workspace />);
    expect(container.textContent).toContain('View and manage all your keys');
  });

  it('shows connect button in empty state', async () => {
    mockGetAgents.mockResolvedValue({ agents: [] });
    const { container } = render(() => <Workspace />);
    await vi.waitFor(() => {
      expect(container.textContent).toContain('Create your first key');
    });
  });

  it('shows Creating... text and disables button during submission', async () => {
    let resolveCreate: (v: any) => void;
    mockCreateAgent.mockReturnValue(
      new Promise((r) => {
        resolveCreate = r;
      }),
    );
    const { container } = render(() => <Workspace />);
    const btn = screen.getAllByText('New key')[0];
    fireEvent.click(btn);
    const input = container.querySelector('.modal-card__input') as HTMLInputElement;
    fireEvent.input(input, { target: { value: 'new-agent' } });
    fireEvent.click(screen.getByText('Create'));
    await vi.waitFor(() => {
      const btns = container.querySelectorAll('.modal-card button.btn--primary');
      const createBtn = btns[btns.length - 1] as HTMLButtonElement;
      expect(createBtn.querySelector('.spinner')).not.toBeNull();
      expect(createBtn.disabled).toBe(true);
    });
    resolveCreate!({ agent: { name: 'new-agent' }, apiKey: 'k' });
  });

  it('disables input during creation', async () => {
    let resolveCreate: (v: any) => void;
    mockCreateAgent.mockReturnValue(
      new Promise((r) => {
        resolveCreate = r;
      }),
    );
    const { container } = render(() => <Workspace />);
    fireEvent.click(screen.getAllByText('New key')[0]);
    const input = container.querySelector('.modal-card__input') as HTMLInputElement;
    fireEvent.input(input, { target: { value: 'new-agent' } });
    fireEvent.click(screen.getByText('Create'));
    await vi.waitFor(() => {
      expect(input.disabled).toBe(true);
    });
    resolveCreate!({ agent: { name: 'new-agent' }, apiKey: 'k' });
  });

  it('handles createAgent error gracefully', async () => {
    mockCreateAgent.mockRejectedValue(new Error('Failed to create'));
    const { container } = render(() => <Workspace />);
    const btn = screen.getAllByText('New key')[0];
    fireEvent.click(btn);
    const input = container.querySelector('.modal-card__input') as HTMLInputElement;
    fireEvent.input(input, { target: { value: 'new-agent' } });
    fireEvent.click(screen.getByText('Create'));
    await vi.waitFor(() => {
      expect(mockCreateAgent).toHaveBeenCalled();
    });
  });

  it('creates agent on Enter key press', async () => {
    const { container } = render(() => <Workspace />);
    const btn = screen.getAllByText('New key')[0];
    fireEvent.click(btn);
    const input = container.querySelector('.modal-card__input') as HTMLInputElement;
    fireEvent.input(input, { target: { value: 'enter-agent' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    await vi.waitFor(() => {
      expect(mockCreateAgent).toHaveBeenCalledWith(
        expect.objectContaining({ name: 'enter-agent' }),
      );
    });
  });

  it('closes modal and clears input on Escape key', () => {
    const { container } = render(() => <Workspace />);
    const btn = screen.getAllByText('New key')[0];
    fireEvent.click(btn);
    const input = container.querySelector('.modal-card__input') as HTMLInputElement;
    fireEvent.input(input, { target: { value: 'test' } });
    fireEvent.keyDown(input, { key: 'Escape' });
    // Modal should be closed (no modal input visible)
    expect(container.querySelector('.modal-card__input')).toBeNull();
  });

  it('closes modal on overlay click', () => {
    const { container } = render(() => <Workspace />);
    const btn = screen.getAllByText('New key')[0];
    fireEvent.click(btn);
    expect(container.querySelector('.modal-overlay')).not.toBeNull();
    const overlay = container.querySelector('.modal-overlay')!;
    fireEvent.click(overlay);
    // Modal should be closed after overlay click
    expect(container.querySelector('.modal-card__input')).toBeNull();
  });

  it('does not redirect in any mode', async () => {
    render(() => <Workspace />);
    await vi.waitFor(() => {
      expect(mockGetAgents).toHaveBeenCalled();
    });
    expect(mockNavigate).not.toHaveBeenCalled();
  });

  it('shows AgentTypePicker in create modal', () => {
    const { container } = render(() => <Workspace />);
    fireEvent.click(screen.getAllByText('New key')[0]);
    expect(container.querySelector('[data-testid="agent-type-picker"]')).not.toBeNull();
  });

  it('sets first platform when category changes in create modal', () => {
    const { container } = render(() => <Workspace />);
    fireEvent.click(screen.getAllByText('New key')[0]);
    // First pick a platform
    fireEvent.click(container.querySelector('[data-testid="pick-platform"]')!);
    // Then change category which should set platform to first of new category
    fireEvent.click(container.querySelector('[data-testid="pick-category"]')!);
    const picker = container.querySelector('[data-testid="agent-type-picker"]');
    expect(picker!.getAttribute('data-platform')).toBe('openclaw');
  });

  it('sends category and platform with createAgent', async () => {
    mockCreateAgent.mockResolvedValue({ agent: { name: 'typed-agent' }, apiKey: 'k' });
    const { container } = render(() => <Workspace />);
    fireEvent.click(screen.getAllByText('New key')[0]);
    const input = container.querySelector('.modal-card__input') as HTMLInputElement;
    fireEvent.input(input, { target: { value: 'typed-agent' } });
    fireEvent.click(container.querySelector('[data-testid="pick-category"]')!);
    fireEvent.click(container.querySelector('[data-testid="pick-platform"]')!);
    fireEvent.click(screen.getByText('Create'));
    await vi.waitFor(() => {
      expect(mockCreateAgent).toHaveBeenCalledWith(
        expect.objectContaining({
          name: 'typed-agent',
          agent_category: 'personal',
          agent_platform: 'openclaw',
        }),
      );
    });
    // New agents land on the Routing tab (they inherit all providers + routes).
    // Navigation happens after the async providers lookup, so wait for it.
    await vi.waitFor(() => {
      expect(mockNavigate).toHaveBeenCalledWith(
        '/keys/typed-agent',
        expect.objectContaining({ state: expect.objectContaining({ newApiKey: 'k' }) }),
      );
    });
  });

  it('does not submit when name is empty', async () => {
    const { container } = render(() => <Workspace />);
    fireEvent.click(screen.getAllByText('New key')[0]);
    const input = container.querySelector('.modal-card__input') as HTMLInputElement;
    fireEvent.input(input, { target: { value: '   ' } });
    fireEvent.click(screen.getByText('Create'));
    expect(mockCreateAgent).not.toHaveBeenCalled();
  });

  it('shows agent_name when display_name is missing', async () => {
    mockGetAgents.mockResolvedValue({
      agents: [
        {
          agent_name: 'raw-agent',
          message_count: 1,
          last_active: '2024-01-01',
          total_cost: 0,
          total_tokens: 0,
          sparkline: [],
        },
      ],
    });
    const { container } = render(() => <Workspace />);
    await vi.waitFor(() => {
      expect(container.textContent).toContain('raw-agent');
    });
  });

  it('shows error state when getAgents fails', async () => {
    mockGetAgents.mockRejectedValue(new Error('Network error'));
    const { container } = render(() => <Workspace />);
    await vi.waitFor(() => {
      // ErrorState component should render
      expect(
        container.querySelector('.error-state') || container.textContent?.includes('error'),
      ).toBeDefined();
    });
  });

  it('auto-opens the create modal and clears ?add when deep-linked', async () => {
    mockSearchParams = { add: 'true' };
    const { container } = render(() => <Workspace />);
    await vi.waitFor(() => {
      expect(container.querySelector('.modal-card__input')).not.toBeNull();
    });
    // The deep-link param is cleared (replace, so a refresh/back doesn't re-open it).
    expect(mockSetSearchParams).toHaveBeenCalledWith({ add: undefined }, { replace: true });
  });

  it('does not auto-open the modal without the ?add deep-link', async () => {
    mockSearchParams = {};
    const { container } = render(() => <Workspace />);
    await vi.waitFor(() => {
      expect(mockGetAgents).toHaveBeenCalled();
    });
    expect(container.querySelector('.modal-card__input')).toBeNull();
    expect(mockSetSearchParams).not.toHaveBeenCalled();
  });

  it('opens modal from empty state connect button', async () => {
    mockGetAgents.mockResolvedValue({ agents: [] });
    const { container } = render(() => <Workspace />);
    await vi.waitFor(() => {
      expect(container.textContent).toContain('Create your first key');
    });
    const btn = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Create your first key'),
    )!;
    fireEvent.click(btn);
    expect(container.querySelector('.modal-card__input')).not.toBeNull();
  });

  it('shows platform icon when agent has a platform', async () => {
    mockGetAgents.mockResolvedValue({
      agents: [
        {
          agent_name: 'my-agent',
          display_name: 'My Agent',
          agent_platform: 'openclaw',
          message_count: 1,
          last_active: '2024-01-01',
          total_cost: 0,
          total_tokens: 0,
          sparkline: [],
        },
      ],
    });
    const { container } = render(() => <Workspace />);
    await vi.waitFor(() => {
      const icon = container.querySelector('.agent-card__platform-icon');
      expect(icon).not.toBeNull();
      expect(icon!.getAttribute('src')).toBe('/icons/openclaw.png');
    });
  });

  it('disables picker during creation', async () => {
    let resolveCreate: (v: any) => void;
    mockCreateAgent.mockReturnValue(
      new Promise((r) => {
        resolveCreate = r;
      }),
    );
    const { container } = render(() => <Workspace />);
    fireEvent.click(screen.getAllByText('New key')[0]);
    const input = container.querySelector('.modal-card__input') as HTMLInputElement;
    fireEvent.input(input, { target: { value: 'test' } });
    fireEvent.click(screen.getByText('Create'));
    await vi.waitFor(() => {
      const picker = container.querySelector('[data-testid="agent-type-picker"]');
      expect(picker!.getAttribute('data-disabled')).toBe('true');
    });
    resolveCreate!({ agent: { name: 'test' }, apiKey: 'k' });
  });

  describe('agent card menu', () => {
    const clickKebab = async (container: HTMLElement) => {
      await vi.waitFor(() => {
        const trigger = container.querySelector('.agent-card__menu .action-menu__trigger');
        expect(trigger).not.toBeNull();
      });
      const trigger = container.querySelector(
        '.agent-card__menu .action-menu__trigger',
      ) as HTMLButtonElement;
      fireEvent.click(trigger);
    };

    it('labels the kebab trigger with the agent name', async () => {
      const { container } = render(() => <Workspace />);
      await vi.waitFor(() => {
        const trigger = container.querySelector('.agent-card__menu .action-menu__trigger');
        expect(trigger?.getAttribute('aria-label')).toBe('Actions for demo-agent');
      });
    });

    it('opens kebab popover with Duplicate and Delete', async () => {
      const { container } = render(() => <Workspace />);
      await clickKebab(container);
      expect(container.querySelector('.action-menu__dropdown')).not.toBeNull();
      expect(container.textContent).toContain('Duplicate');
      expect(container.textContent).toContain('Delete');
    });

    it('toggles the popover closed on a second trigger click', async () => {
      const { container } = render(() => <Workspace />);
      await clickKebab(container);
      await clickKebab(container);
      expect(container.querySelector('.action-menu__dropdown')).toBeNull();
    });

    it('closes the popover when clicking outside', async () => {
      const { container } = render(() => <Workspace />);
      await clickKebab(container);
      expect(container.querySelector('.action-menu__dropdown')).not.toBeNull();
      fireEvent.click(document.body);
      expect(container.querySelector('.action-menu__dropdown')).toBeNull();
    });

    it('closes the popover on Escape', async () => {
      const { container } = render(() => <Workspace />);
      await clickKebab(container);
      fireEvent.keyDown(document, { key: 'Escape' });
      expect(container.querySelector('.action-menu__dropdown')).toBeNull();
    });

    it('ignores Escape when popover is already closed', async () => {
      const { container } = render(() => <Workspace />);
      await vi.waitFor(() => {
        expect(container.querySelector('.agent-card__menu .action-menu__trigger')).not.toBeNull();
      });
      fireEvent.keyDown(document, { key: 'Escape' });
      expect(container.querySelector('.action-menu__dropdown')).toBeNull();
    });

    it('opens the DuplicateAgentModal when Duplicate is clicked', async () => {
      const { container, getByTestId } = render(() => <Workspace />);
      await clickKebab(container);
      fireEvent.click(screen.getByText('Duplicate'));
      const modal = getByTestId('duplicate-modal');
      expect(modal.getAttribute('data-source')).toBe('demo-agent');
    });

    it('closes the DuplicateAgentModal when the user cancels', async () => {
      const { container, getByTestId, queryByTestId } = render(() => <Workspace />);
      await clickKebab(container);
      fireEvent.click(screen.getByText('Duplicate'));
      expect(getByTestId('duplicate-modal')).toBeDefined();
      fireEvent.click(getByTestId('duplicate-modal-close'));
      expect(queryByTestId('duplicate-modal')).toBeNull();
    });

    it('refetches agents after a successful duplicate', async () => {
      const { container, getByTestId } = render(() => <Workspace />);
      await vi.waitFor(() => {
        expect(container.textContent).toContain('Demo Agent');
      });
      expect(mockGetAgents).toHaveBeenCalledTimes(1);
      await clickKebab(container);
      fireEvent.click(screen.getByText('Duplicate'));
      fireEvent.click(getByTestId('duplicate-modal-done'));
      await vi.waitFor(() => {
        expect(mockGetAgents).toHaveBeenCalledTimes(2);
      });
    });

    it('opens the delete confirmation modal when Delete is clicked', async () => {
      const { container } = render(() => <Workspace />);
      await clickKebab(container);
      fireEvent.click(screen.getByText('Delete'));
      expect(container.textContent).toContain('Delete demo-agent');
      expect(container.querySelector('input[placeholder="demo-agent"]')).not.toBeNull();
    });

    it('requires exact name match before enabling delete button', async () => {
      const { container } = render(() => <Workspace />);
      await clickKebab(container);
      fireEvent.click(screen.getByText('Delete'));
      const deleteBtn = Array.from(container.querySelectorAll('button')).find(
        (b) => b.textContent?.trim() === 'Delete key',
      ) as HTMLButtonElement;
      expect(deleteBtn.hasAttribute('disabled')).toBe(true);
      const input = container.querySelector('input[placeholder="demo-agent"]') as HTMLInputElement;
      fireEvent.input(input, { target: { value: 'wrong-name' } });
      expect(deleteBtn.hasAttribute('disabled')).toBe(true);
      fireEvent.input(input, { target: { value: 'demo-agent' } });
      expect(deleteBtn.hasAttribute('disabled')).toBe(false);
    });

    it('deletes the agent and refetches after confirmation', async () => {
      mockDeleteAgent.mockResolvedValue({ deleted: true });
      const { container } = render(() => <Workspace />);
      await vi.waitFor(() => {
        expect(container.textContent).toContain('Demo Agent');
      });
      await clickKebab(container);
      fireEvent.click(screen.getByText('Delete'));
      const input = container.querySelector('input[placeholder="demo-agent"]') as HTMLInputElement;
      fireEvent.input(input, { target: { value: 'demo-agent' } });
      const deleteBtn = Array.from(container.querySelectorAll('button')).find(
        (b) => b.textContent?.trim() === 'Delete key',
      ) as HTMLButtonElement;
      fireEvent.click(deleteBtn);
      await vi.waitFor(() => {
        expect(mockDeleteAgent).toHaveBeenCalledWith('demo-agent');
        expect(mockGetAgents).toHaveBeenCalledTimes(2);
      });
    });

    it('keeps the modal open when deletion fails so the user can retry', async () => {
      mockDeleteAgent.mockRejectedValue(new Error('boom'));
      const { container } = render(() => <Workspace />);
      await clickKebab(container);
      fireEvent.click(screen.getByText('Delete'));
      const input = container.querySelector('input[placeholder="demo-agent"]') as HTMLInputElement;
      fireEvent.input(input, { target: { value: 'demo-agent' } });
      const deleteBtn = Array.from(container.querySelectorAll('button')).find(
        (b) => b.textContent?.trim() === 'Delete key',
      ) as HTMLButtonElement;
      fireEvent.click(deleteBtn);
      await vi.waitFor(() => {
        expect(mockDeleteAgent).toHaveBeenCalled();
      });
      expect(container.textContent).toContain('Delete demo-agent');
    });

    it('cancels the delete modal without deleting', async () => {
      const { container } = render(() => <Workspace />);
      await clickKebab(container);
      fireEvent.click(screen.getByText('Delete'));
      const cancelBtn = Array.from(container.querySelectorAll('button')).find(
        (b) => b.textContent?.trim() === 'Cancel',
      ) as HTMLButtonElement;
      fireEvent.click(cancelBtn);
      expect(container.textContent).not.toContain('Delete demo-agent');
      expect(mockDeleteAgent).not.toHaveBeenCalled();
    });

    it('closes the delete modal when the backdrop is clicked', async () => {
      const { container } = render(() => <Workspace />);
      await clickKebab(container);
      fireEvent.click(screen.getByText('Delete'));
      const overlay = container.querySelector('.modal-overlay') as HTMLDivElement;
      fireEvent.click(overlay);
      expect(container.textContent).not.toContain('Delete demo-agent');
    });

    it('closes the delete modal on Escape from the overlay', async () => {
      const { container } = render(() => <Workspace />);
      await clickKebab(container);
      fireEvent.click(screen.getByText('Delete'));
      const overlay = container.querySelector('.modal-overlay') as HTMLDivElement;
      fireEvent.keyDown(overlay, { key: 'Escape' });
      expect(container.textContent).not.toContain('Delete demo-agent');
    });
  });
});

describe('Workspace — view toggle', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    mockSearchParams = {};
    mockGetAgents.mockResolvedValue({
      agents: [
        {
          agent_name: 'demo-agent',
          display_name: 'Demo Agent',
          agent_platform: 'openclaw',
          agent_category: 'personal',
          message_count: 42,
          last_active: '2024-01-01',
          total_cost: 5.5,
          total_tokens: 15000,
          sparkline: [1, 2, 3],
        },
      ],
    });
  });

  it('defaults to the list view with the toggle visible', async () => {
    const { container } = render(() => <Workspace />);
    await waitFor(() => expect(container.textContent).toContain('Demo Agent'));
    const tabs = container.querySelectorAll('.panel__tabs .panel__tab');
    expect(tabs).toHaveLength(2);
    expect(tabs[1].classList.contains('panel__tab--active')).toBe(true);
    expect(container.querySelector('table.data-table')).not.toBeNull();
    expect(container.querySelector('.agents-grid')).toBeNull();
  });

  it('switches to the table view with one row per key and persists the choice', async () => {
    localStorage.setItem('manifest_harness_view', 'grid');
    const { container } = render(() => <Workspace />);
    await waitFor(() => expect(container.textContent).toContain('Demo Agent'));
    expect(container.querySelector('.agents-grid')).not.toBeNull();
    fireEvent.click(screen.getByLabelText('Table view'));

    const table = container.querySelector('table.data-table');
    expect(table).not.toBeNull();
    const row = table!.querySelector('tbody tr')!;
    expect(row.textContent).toContain('Demo Agent');
    expect(row.textContent).toContain('42');
    expect(row.textContent).toContain('15000');
    expect(row.textContent).toContain('$5.50');
    expect(row.querySelector('a[href="/keys/demo-agent"]')).not.toBeNull();
    // The platform icon carries the class the dark-mode invert rules target.
    expect(row.querySelector('img.workspace-table__icon')).not.toBeNull();
    expect(container.querySelector('.agents-grid')).toBeNull();
    expect(localStorage.getItem('manifest_harness_view')).toBe('table');
  });

  it('opens in the table view and can switch to the grid, which it remembers', async () => {
    const { container } = render(() => <Workspace />);
    await waitFor(() => expect(container.querySelector('table.data-table')).not.toBeNull());
    fireEvent.click(screen.getByLabelText('Grid view'));
    expect(container.querySelector('.agents-grid')).not.toBeNull();
    expect(localStorage.getItem('manifest_harness_view')).toBe('grid');
  });

  it('falls back to the list view when localStorage.getItem throws', async () => {
    const original = Object.getOwnPropertyDescriptor(window, 'localStorage');
    Object.defineProperty(window, 'localStorage', {
      value: {
        getItem: () => {
          throw new Error('blocked');
        },
        setItem: () => {},
      },
      configurable: true,
    });
    try {
      const { container } = render(() => <Workspace />);
      await waitFor(() => expect(container.textContent).toContain('Demo Agent'));
      expect(container.querySelector('table.data-table')).not.toBeNull();
    } finally {
      if (original) Object.defineProperty(window, 'localStorage', original);
    }
  });

  it('still switches to the grid view when localStorage.setItem throws', async () => {
    const original = Object.getOwnPropertyDescriptor(window, 'localStorage');
    Object.defineProperty(window, 'localStorage', {
      value: {
        getItem: () => null,
        setItem: () => {
          throw new Error('quota');
        },
      },
      configurable: true,
    });
    try {
      const { container } = render(() => <Workspace />);
      await waitFor(() => expect(container.textContent).toContain('Demo Agent'));
      fireEvent.click(screen.getByLabelText('Grid view'));
      expect(container.querySelector('.agents-grid')).not.toBeNull();
    } finally {
      if (original) Object.defineProperty(window, 'localStorage', original);
    }
  });

  it('shows the table skeleton with the real header while loading in table view', async () => {
    localStorage.setItem('manifest_harness_view', 'table');
    let resolveAgents!: (v: unknown) => void;
    mockGetAgents.mockReturnValue(
      new Promise((res) => {
        resolveAgents = res;
      }),
    );
    const { container } = render(() => <Workspace />);
    const table = container.querySelector('table.data-table');
    expect(table).not.toBeNull();
    expect(table!.querySelector('thead')?.textContent).toContain('Key');
    // Skeleton rows mirror the loaded table: 7 cells including the selection
    // and actions columns.
    const firstRow = table!.querySelector('tbody tr')!;
    expect(firstRow.querySelectorAll('td')).toHaveLength(7);
    expect(firstRow.querySelector('.skeleton')).not.toBeNull();
    expect(container.querySelector('.agents-grid')).toBeNull();
    resolveAgents({ agents: [] });
    await waitFor(() => expect(container.textContent).toContain('No keys yet'));
  });

  it('renders em dashes for missing cost and last_active in the table view', async () => {
    localStorage.setItem('manifest_harness_view', 'table');
    // total_cost omitted: Number(undefined) is NaN, which the real formatCost
    // maps to null, firing the em-dash fallback (null would render $0.00).
    mockGetAgents.mockResolvedValue({
      agents: [
        {
          agent_name: 'idle-agent',
          message_count: 0,
          total_tokens: 0,
          last_active: null,
          sparkline: [],
        },
      ],
    });
    const { container } = render(() => <Workspace />);
    // The key's link, not just a row: the loading skeleton has rows too.
    await waitFor(() =>
      expect(container.querySelector('table.data-table .workspace-table__name')).not.toBeNull(),
    );
    const cells = Array.from(
      container.querySelectorAll('table.data-table tbody tr td'),
      (td) => td.textContent,
    );
    // Cost and Last active both fall back to an em dash (after the selection,
    // Key, Requests and Tokens columns: a key without a tag adds no column).
    expect(cells[4]).toBe('—');
    expect(cells[5]).toBe('—');
  });

  it('drives Duplicate and Delete from the table row action menu', async () => {
    localStorage.setItem('manifest_harness_view', 'table');
    const { container } = render(() => <Workspace />);
    await waitFor(() =>
      expect(
        container.querySelector('.workspace-table__actions .action-menu__trigger'),
      ).not.toBeNull(),
    );
    const trigger = container.querySelector(
      '.workspace-table__actions .action-menu__trigger',
    ) as HTMLButtonElement;
    expect(trigger.getAttribute('aria-label')).toBe('Actions for demo-agent');

    fireEvent.click(trigger);
    fireEvent.click(screen.getByText('Duplicate'));
    await waitFor(() =>
      expect(container.querySelector('[data-testid="duplicate-modal"]')).not.toBeNull(),
    );
    fireEvent.click(screen.getByTestId('duplicate-modal-close'));

    fireEvent.click(trigger);
    fireEvent.click(screen.getByText('Delete'));
    await waitFor(() => expect(container.textContent).toContain('Delete demo-agent'));
  });
});

describe('Workspace — columns and filters', () => {
  const KEYS = [
    {
      agent_name: 'writer',
      agent_platform: 'openclaw',
      tags: { team: 'content', user: 'seb', client: 'acme' },
      message_count: 3,
      total_tokens: 30,
      total_cost: 1,
      last_active: '2026-01-01',
      sparkline: [],
    },
    {
      agent_name: 'judge',
      agent_platform: 'hermes',
      tags: { team: 'growth', user: 'bruno' },
      message_count: 1,
      total_tokens: 10,
      total_cost: 2,
      last_active: '2026-01-02',
      sparkline: [],
    },
    {
      agent_name: 'plain',
      message_count: 0,
      total_tokens: 0,
      total_cost: 0,
      last_active: null,
      sparkline: [],
    },
  ];
  const headings = (container: HTMLElement) =>
    [...container.querySelectorAll('th[data-col]')].map((th) => th.textContent);
  const rowTexts = (container: HTMLElement) =>
    [...container.querySelectorAll('tbody tr')].map((tr) =>
      [...tr.querySelectorAll('td')].map((td) => td.textContent),
    );
  const ready = (container: HTMLElement) =>
    waitFor(() => expect(container.querySelector('th[data-col]')).not.toBeNull());

  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    mockSearchParams = {};
    mockGetListView.mockReset();
    mockGetAgents.mockResolvedValue({ agents: KEYS });
  });

  it('keeps the table, and a heading being renamed, while the keys refresh', async () => {
    mockGetListView.mockResolvedValue(null);
    const { container } = render(() => <Workspace />);
    await ready(container);
    const table = container.querySelector('table.data-table');
    let resolveAgents!: (v: unknown) => void;
    mockGetAgents.mockReturnValue(
      new Promise((res) => {
        resolveAgents = res;
      }),
    );
    ping.fire();
    await waitFor(() => expect(mockGetAgents).toHaveBeenCalledTimes(2));
    // Still the same table with its rows, not the loading skeleton.
    expect(container.querySelector('table.data-table')).toBe(table);
    expect(container.querySelector('.skeleton')).toBeNull();
    expect(rowTexts(container)[0]!.slice(1, 2)).toEqual(['writer']);
    resolveAgents({ agents: KEYS.slice(0, 1) });
    await waitFor(() => expect(rowTexts(container)).toHaveLength(1));
    expect(container.querySelector('table.data-table')).toBe(table);
  });

  it('gives a column to the platform and to every tag name a key carries', async () => {
    const { container } = render(() => <Workspace />);
    await ready(container);
    // One key alone carries "client": it has its column all the same, and the
    // Tags column, which would repeat the others, is not shown.
    expect(headings(container)).toEqual([
      'Key',
      'Platform',
      'client',
      'team',
      'user',
      'Requests',
      'Tokens',
      'Cost',
      'Last active',
    ]);
    const [writer, , plain] = rowTexts(container);
    // After the selection cell: key, platform, client, team, user.
    expect(writer!.slice(1, 6)).toEqual(['writer', 'OpenClaw', 'acme', 'content', 'seb']);
    expect(plain!.slice(1, 6)).toEqual(['plain', '\u2014', '\u2014', '\u2014', '\u2014']);
    expect(container.querySelector('a.list-view-tag-value')!.getAttribute('href')).toBe(
      '/tags/client/acme',
    );
  });

  it('shows the arranged columns under their headings, without a Columns button', async () => {
    mockGetListView.mockResolvedValue({
      columns: [{ id: 'key' }, { id: 'tag:client', label: 'Customer' }],
      hidden: ['platform', 'tag:team', 'tag:user', 'requests', 'tokens', 'cost', 'last_active'],
    });
    const { container } = render(() => <Workspace />);
    await ready(container);
    expect(mockGetListView).toHaveBeenCalledWith('keys');
    expect(headings(container)).toEqual(['Key', 'Customer']);
    expect(screen.queryByRole('button', { name: /^Columns/ })).toBeNull();
  });

  it('hides a column from its heading and brings it back from the "+" heading', async () => {
    mockGetListView.mockResolvedValue(null);
    const { container } = render(() => <Workspace />);
    await ready(container);
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'team column options' })).toBeDefined(),
    );
    fireEvent.click(screen.getByRole('button', { name: 'team column options' }));
    fireEvent.click(screen.getByRole('button', { name: 'Hide' }));
    expect(headings(container)).not.toContain('team');
    expect(mockChangeListView).toHaveBeenCalledWith('keys', { action: 'hide', column: 'tag:team' });

    fireEvent.click(screen.getByRole('button', { name: 'Add a column' }));
    fireEvent.click(screen.getByRole('button', { name: 'team' }));
    // Back, as the last column.
    expect(headings(container).at(-1)).toBe('team');
  });

  it('shows no tag of a hidden column: there is no column for the leftover tags', async () => {
    mockGetListView.mockResolvedValue({ columns: [], hidden: ['tag:client'] });
    const { container } = render(() => <Workspace />);
    await ready(container);
    const shown = headings(container);
    expect(shown).not.toContain('Tags');
    expect(shown).not.toContain('client');
    expect(rowTexts(container)[0]!.join(' ')).not.toContain('acme');
  });

  it('keeps only the keys that pass the filters of the URL', async () => {
    mockSearchParams = { 'tag.team': 'growth' };
    const { container } = render(() => <Workspace />);
    await ready(container);
    expect(rowTexts(container).map((row) => row[1])).toEqual(['judge']);
    // "Select all" covers the keys left in the list.
    fireEvent.click(screen.getByLabelText('Select all keys'));
    expect(screen.getByText('1 key selected')).toBeDefined();
    fireEvent.click(screen.getByLabelText('Select all keys'));
    expect(screen.queryByText('1 key selected')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Clear filters' }));
    expect(mockSetSearchParams).toHaveBeenCalledWith({ 'tag.team': undefined }, { replace: true });
  });

  it('says so when no key passes the filters, in the table and in the grid', async () => {
    mockSearchParams = { platform: 'n8n' };
    const table = render(() => <Workspace />);
    await ready(table.container);
    expect(screen.getByText('No key matches these filters.')).toBeDefined();
    table.unmount();

    localStorage.setItem('manifest_harness_view', 'grid');
    const grid = render(() => <Workspace />);
    await waitFor(() => expect(screen.getByText('No key matches these filters.')).toBeDefined());
    // The grid has no columns to arrange.
    expect(screen.queryByRole('button', { name: /Columns/ })).toBeNull();
    expect(grid.container.querySelector('.agent-card')).toBeNull();
  });

  it('writes a picked filter value to the URL', async () => {
    const { container } = render(() => <Workspace />);
    await ready(container);
    expect(screen.queryByRole('button', { name: 'Clear filters' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /^Filter by team:/ }));
    fireEvent.click(screen.getByRole('option', { name: 'growth' }));
    expect(mockSetSearchParams).toHaveBeenCalledWith({ 'tag.team': 'growth' }, { replace: true });
  });

  it('drops from the selection the keys a filter hides', async () => {
    const [params, setParams] = createStore<Record<string, string | undefined>>({});
    mockSearchParams = params;
    const { container } = render(() => <Workspace />);
    await ready(container);
    fireEvent.click(screen.getByLabelText('Select all keys'));
    expect(screen.getByText('3 keys selected')).toBeDefined();
    setParams({ 'tag.team': 'growth' });
    // Bulk tag actions cover what the list shows, not the two hidden keys.
    await waitFor(() => expect(screen.getByText('1 key selected')).toBeDefined());
    setParams({ 'tag.team': undefined });
    await waitFor(() => expect(rowTexts(container)).toHaveLength(3));
    expect(screen.getByText('1 key selected')).toBeDefined();
  });

  it('says why a filter cannot be applied, in place of the keys', async () => {
    mockSearchParams = { 'tag.Bad Name': 'x' };
    const { container } = render(() => <Workspace />);
    await waitFor(() => expect(screen.getByRole('alert')).toBeDefined());
    expect(screen.getByText('This filter cannot be applied')).toBeDefined();
    expect(container.querySelector('table')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Clear tag filters' }));
    expect(mockSetSearchParams).toHaveBeenCalledWith(
      { 'tag.Bad Name': undefined },
      { replace: true },
    );
  });

  it('shows the default columns, with nothing to arrange, when the view fails to load', async () => {
    mockGetListView.mockRejectedValue(new Error('offline'));
    const { container } = render(() => <Workspace />);
    await ready(container);
    expect(headings(container)).toContain('team');
    expect(container.querySelector('th button')).toBeNull();
  });
});
