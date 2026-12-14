import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@solidjs/testing-library';

let mockPathname = '/overview';

vi.mock('@solidjs/router', () => ({
  A: (props: any) => {
    // Access classList to trigger coverage of classList expressions
    const cl = props.classList;
    const classes = [props.class || ''];
    if (cl) {
      for (const [key, val] of Object.entries(cl)) {
        if (val) classes.push(key);
      }
    }
    return (
      <a
        href={props.href}
        class={classes.join(' ').trim()}
        aria-current={props['aria-current']}
        onClick={props.onClick}
      >
        {props.children}
      </a>
    );
  },
  useLocation: () => ({
    get pathname() {
      return mockPathname;
    },
  }),
}));

// The sidebar keeps no agent list: getAgents must never be fetched from it.
const mockGetAgents = vi.fn();
vi.mock('../../src/services/api.js', () => ({
  getAgents: (...args: unknown[]) => mockGetAgents(...args),
}));

const mockGetBillingStatus = vi.fn();
vi.mock('../../src/services/auth-client.js', () => ({
  authClient: {
    useSession: () => () => ({
      data: { user: { id: 'u1', name: 'Alice', email: 'alice@test.com' } },
      isPending: false,
    }),
  },
}));

vi.mock('../../src/services/api/billing.js', () => ({
  getBillingStatus: (...args: unknown[]) => mockGetBillingStatus(...args),
}));

// Local providers only exist on self-hosted installs; the Sidebar hides the
// Local nav entry in cloud. Default to self-hosted so the legacy link
// assertions keep applying; cloud tests flip the flag.
let mockIsSelfHosted = true;
// MCP is on by default; an install served over plain HTTP runs without it and
// the nav entry goes with it.
let mockMcpEnabled = true;
vi.mock('../../src/services/setup-status.js', () => ({
  checkIsSelfHosted: () => Promise.resolve(mockIsSelfHosted),
  checkMcpEnabled: () => Promise.resolve(mockMcpEnabled),
}));

import Sidebar, { SIDEBAR_NAV } from '../../src/components/Sidebar';

const ALL_ENTRIES = [
  '/overview',
  '/messages',
  '/users',
  '/agents',
  '/projects',
  '/providers/usage-based',
  '/providers/subscriptions',
  '/providers/local',
  '/integrations/mcp',
  '/integrations/cli',
  '/playground',
];

beforeEach(() => {
  sessionStorage.clear();
  vi.clearAllMocks();
  mockPathname = '/overview';
  mockIsSelfHosted = true;
  mockGetBillingStatus.mockResolvedValue({
    enabled: false,
    plan: 'free',
    requests: { used: null, limit: null, periodEnd: null },
  });
});

describe('Sidebar — global nav links', () => {
  it('renders Overview link', () => {
    render(() => <Sidebar />);
    expect(screen.getByText('Overview')).toBeDefined();
  });

  it('renders Requests link', () => {
    render(() => <Sidebar />);
    expect(screen.getByText('Requests')).toBeDefined();
  });

  it('renders provider section links (Local resolves async, self-hosted)', async () => {
    render(() => <Sidebar />);
    expect(screen.getByText('PROVIDERS')).toBeDefined();
    expect(screen.getByText('Subscriptions')).toBeDefined();
    expect(screen.getByText('Usage-based')).toBeDefined();
    await waitFor(() => expect(screen.getByText('Local')).toBeDefined());
  });

  it('hides the Local link in cloud', async () => {
    mockIsSelfHosted = false;
    const { container } = render(() => <Sidebar />);
    // Wait for the self-hosted resource to settle (Usage-based is always present).
    await waitFor(() => expect(screen.getByText('Usage-based')).toBeDefined());
    await Promise.resolve();
    expect(container.querySelector('a[href="/providers/local"]')).toBeNull();
    expect(container.textContent).not.toContain('Local');
  });

  it('declares the fixed navigation entries in five groups', () => {
    const hrefs = SIDEBAR_NAV.flatMap((group) => group.items.map((item) => item.href));
    expect(hrefs).toEqual(ALL_ENTRIES);
    expect(SIDEBAR_NAV.map((group) => group.section)).toEqual([
      undefined,
      'MANAGE',
      'PROVIDERS',
      'INTEGRATIONS',
      'TOOLS',
    ]);
  });

  it('renders the MANAGE section with Users, Agents and Projects under Requests', () => {
    const { container } = render(() => <Sidebar />);
    expect(screen.getByText('MANAGE')).toBeDefined();
    expect(screen.getByText('Users')).toBeDefined();
    expect(screen.getByText('Agents')).toBeDefined();
    expect(screen.getByText('Projects')).toBeDefined();
    const links = Array.from(container.querySelectorAll('a.sidebar__link')).map((a) =>
      a.getAttribute('href'),
    );
    expect(links.indexOf('/users')).toBe(links.indexOf('/messages') + 1);
    expect(links.indexOf('/agents')).toBe(links.indexOf('/users') + 1);
    expect(links.indexOf('/projects')).toBe(links.indexOf('/agents') + 1);
  });

  it('renders the TOOLS section with Playground link', () => {
    const { container } = render(() => <Sidebar />);
    expect(screen.getByText('TOOLS')).toBeDefined();
    expect(container.querySelector('a[href="/playground"]')).not.toBeNull();
  });

  it('does not render legacy MONITORING/RESOURCES sections', () => {
    const { container } = render(() => <Sidebar />);
    expect(container.textContent).not.toContain('MONITORING');
    expect(container.textContent).not.toContain('RESOURCES');
  });

  it('global links point to global routes', async () => {
    const { container } = render(() => <Sidebar />);
    expect(container.querySelector('a[href="/overview"]')).not.toBeNull();
    expect(container.querySelector('a[href="/messages"]')).not.toBeNull();
    expect(container.querySelector('a[href="/providers/subscriptions"]')).not.toBeNull();
    expect(container.querySelector('a[href="/providers/usage-based"]')).not.toBeNull();
    await waitFor(() =>
      expect(container.querySelector('a[href="/providers/local"]')).not.toBeNull(),
    );
    expect(container.querySelector('a[href="/playground"]')).not.toBeNull();
  });

  it('keeps exactly the expected sidebar__link set', async () => {
    const { container } = render(() => <Sidebar />);
    await waitFor(() =>
      expect(container.querySelector('a[href="/providers/local"]')).not.toBeNull(),
    );
    const links = Array.from(container.querySelectorAll('a.sidebar__link')).map((a) =>
      a.getAttribute('href'),
    );
    expect(links).toEqual(ALL_ENTRIES);
  });

  it('hides the MCP entry when the backend runs without the MCP server', async () => {
    mockMcpEnabled = false;
    try {
      const { container } = render(() => <Sidebar />);
      await waitFor(() =>
        expect(container.querySelector('a[href="/integrations/mcp"]')).toBeNull(),
      );
      // The rest of the Integrations section stays.
      expect(container.querySelector('a[href="/integrations/cli"]')).not.toBeNull();
    } finally {
      mockMcpEnabled = true;
    }
  });

  it('shows the MCP server and CLI links', async () => {
    const { container } = render(() => <Sidebar />);
    await waitFor(() =>
      expect(container.querySelector('a[href="/providers/local"]')).not.toBeNull(),
    );
    const mcp = container.querySelector('a[href="/integrations/mcp"]');
    const cli = container.querySelector('a[href="/integrations/cli"]');
    expect(mcp?.textContent?.trim()).toBe('MCP server');
    expect(cli?.textContent?.trim()).toBe('CLI');
  });
});

describe('Sidebar — global nav active state', () => {
  it('marks Overview active only on exact /overview path', () => {
    const { container } = render(() => <Sidebar />);
    const link = container.querySelector('a[href="/overview"]');
    expect(link?.getAttribute('aria-current')).toBe('page');
  });

  it('marks Messages active on /messages', () => {
    mockPathname = '/messages';
    const { container } = render(() => <Sidebar />);
    const link = container.querySelector('a[href="/messages"]');
    expect(link?.getAttribute('aria-current')).toBe('page');
  });

  it('marks provider links active on provider pages (prefix match)', () => {
    mockPathname = '/providers/usage-based';
    const { container } = render(() => <Sidebar />);
    const link = container.querySelector('a[href="/providers/usage-based"]');
    expect(link?.getAttribute('aria-current')).toBe('page');
  });

  it('marks Subscriptions active on /providers/subscriptions', () => {
    mockPathname = '/providers/subscriptions';
    const { container } = render(() => <Sidebar />);
    const link = container.querySelector('a[href="/providers/subscriptions"]');
    expect(link?.getAttribute('aria-current')).toBe('page');
  });

  it('marks Local active on /providers/local', async () => {
    mockPathname = '/providers/local';
    const { container } = render(() => <Sidebar />);
    await waitFor(() => {
      const link = container.querySelector('a[href="/providers/local"]');
      expect(link?.getAttribute('aria-current')).toBe('page');
    });
  });

  it('marks Playground active on /playground', () => {
    mockPathname = '/playground';
    const { container } = render(() => <Sidebar />);
    const link = container.querySelector('a[href="/playground"]');
    expect(link?.getAttribute('aria-current')).toBe('page');
  });

  it('does not mark Overview active when on /messages', () => {
    mockPathname = '/messages';
    const { container } = render(() => <Sidebar />);
    const link = container.querySelector('a[href="/overview"]');
    expect(link?.getAttribute('aria-current')).not.toBe('page');
  });
});

describe('Sidebar — manage nav links', () => {
  it('renders Agents as a plain nav link to /agents', () => {
    const { container } = render(() => <Sidebar />);
    const link = container.querySelector('a.sidebar__link[href="/agents"]');
    expect(link?.textContent).toBe('Agents');
  });

  it("keeps Agents active on an agent's detail page (prefix match)", () => {
    mockPathname = '/agents/alpha/routing';
    const { container } = render(() => <Sidebar />);
    const link = container.querySelector('a.sidebar__link[href="/agents"]');
    expect(link?.classList.contains('active')).toBe(true);
    expect(link?.getAttribute('aria-current')).toBe('page');
  });

  it('keeps Users and Projects active on their detail pages', () => {
    mockPathname = '/users/u-maya/agents';
    let view = render(() => <Sidebar />);
    expect(view.container.querySelector('a[href="/users"]')?.getAttribute('aria-current')).toBe(
      'page',
    );
    view.unmount();
    mockPathname = '/projects/p-hsbc';
    view = render(() => <Sidebar />);
    expect(view.container.querySelector('a[href="/projects"]')?.getAttribute('aria-current')).toBe(
      'page',
    );
  });

  it('never lists agents, never fetches them for navigation, and has no create button', async () => {
    const { container } = render(() => <Sidebar />);
    await waitFor(() =>
      expect(container.querySelector('a[href="/providers/local"]')).not.toBeNull(),
    );
    expect(container.querySelector('.sidebar__agents-list')).toBeNull();
    expect(container.querySelector('a.sidebar__agent-item')).toBeNull();
    expect(container.querySelector('.sidebar__link-row')).toBeNull();
    expect(container.querySelector('.sidebar__section-add')).toBeNull();
    expect(container.querySelector('.sidebar__section-caret')).toBeNull();
    expect(mockGetAgents).not.toHaveBeenCalled();
  });
});

describe('Sidebar — structure and interaction', () => {
  it('has nav element with aria-label', () => {
    const { container } = render(() => <Sidebar />);
    const nav = container.querySelector('nav.sidebar');
    expect(nav).not.toBeNull();
    expect(nav?.getAttribute('aria-label')).toBe('Navigation');
  });

  it('applies the mobile open class', () => {
    const { container } = render(() => <Sidebar mobileOpen />);
    const nav = container.querySelector('nav.sidebar');
    expect(nav?.classList.contains('sidebar--mobile-open')).toBe(true);
  });

  it('calls onNavigate when a sidebar link is clicked', async () => {
    const onNavigate = vi.fn();
    const { container } = render(() => <Sidebar onNavigate={onNavigate} />);
    const link = container.querySelector('a.sidebar__link');

    expect(link).not.toBeNull();
    link!.addEventListener('click', (event) => event.preventDefault(), { once: true });

    await fireEvent.click(link!);

    expect(onNavigate).toHaveBeenCalledTimes(1);
  });

  it('calls onNavigate when the Agents link is clicked', async () => {
    const onNavigate = vi.fn();
    const { container } = render(() => <Sidebar onNavigate={onNavigate} />);
    const item = container.querySelector('a.sidebar__link[href="/agents"]') as HTMLAnchorElement;
    item.addEventListener('click', (event) => event.preventDefault(), { once: true });
    await fireEvent.click(item);
    expect(onNavigate).toHaveBeenCalled();
  });

  it('does not call onNavigate for clicks outside links', async () => {
    const onNavigate = vi.fn();
    const { container } = render(() => <Sidebar onNavigate={onNavigate} />);
    await fireEvent.click(container.querySelector('.sidebar__spacer')!);
    expect(onNavigate).not.toHaveBeenCalled();
  });

  it('does not render the old Feedback section', () => {
    const { container } = render(() => <Sidebar />);
    expect(container.querySelector('a.sidebar__feedback')).toBeNull();
  });
});

describe('Sidebar — usage card', () => {
  beforeEach(() => {
    // The usage meter only occupies the bottom-left slot in cloud; self-hosted
    // always shows the Autofix card there.
    mockIsSelfHosted = false;
  });
  afterEach(() => {
    mockIsSelfHosted = true;
  });

  it('renders free-plan usage and the near-limit warning state', async () => {
    mockGetBillingStatus.mockResolvedValue({
      enabled: true,
      plan: 'free',
      requests: { used: 8_500, limit: 10_000, periodEnd: null },
    });

    const { container } = render(() => <Sidebar />);

    await screen.findByText(/8,500/);
    expect(container.querySelector('.sidebar-usage__count--danger')).not.toBeNull();
    expect(container.querySelector('.sidebar-usage__fill--danger')).not.toBeNull();
    expect(container.textContent).toContain(
      "You're limited to 10,000 requests this month. Upgrade for unlimited.",
    );
    expect(container.querySelector('a[href="/upgrade"]')).not.toBeNull();
  });

  it('renders the reached-limit warning state', async () => {
    mockGetBillingStatus.mockResolvedValue({
      enabled: true,
      plan: 'free',
      requests: { used: 10_001, limit: 10_000, periodEnd: null },
    });

    const { container } = render(() => <Sidebar />);

    await screen.findByText(/10,001/);
    expect(container.textContent).toContain(
      "You've reached your monthly limit. Requests are being blocked.",
    );
    expect(container.querySelector('.sidebar-usage__fill--danger')).not.toBeNull();
  });

  it('hides the usage meter but keeps the upgrade link when the tenant has no allowance', async () => {
    mockGetBillingStatus.mockResolvedValue({
      enabled: true,
      plan: 'free',
      requests: { used: 0, limit: 0, periodEnd: null },
    });

    const { container } = render(() => <Sidebar />);

    await waitFor(() => expect(container.querySelector('a[href="/upgrade"]')).not.toBeNull());
    expect(container.querySelector('.sidebar-usage')).toBeNull();
  });

  it('hides the usage card when the billing fetch fails (fail-soft fallback)', async () => {
    mockGetBillingStatus.mockRejectedValue(new Error('boom'));
    const { container } = render(() => <Sidebar />);
    await waitFor(() => expect(mockGetBillingStatus).toHaveBeenCalled());
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(container.querySelector('.sidebar-usage')).toBeNull();
  });

  it('renders the warning fill before the danger threshold', async () => {
    mockGetBillingStatus.mockResolvedValue({
      enabled: true,
      plan: 'free',
      requests: { used: 5_500, limit: 10_000, periodEnd: null },
    });

    const { container } = render(() => <Sidebar />);

    await screen.findByText(/5,500/);
    expect(container.querySelector('.sidebar-usage__fill--warning')).not.toBeNull();
    expect(container.querySelector('.sidebar-usage__fill--danger')).toBeNull();
  });
});

describe('Sidebar — custom development button', () => {
  it("opens the services contact modal with the session's name and email", async () => {
    const { container, getByText } = render(() => <Sidebar />);
    expect(container.querySelector('.services-modal')).toBeNull();
    const btn = getByText('Custom development').closest('button') as HTMLButtonElement;
    expect(btn.classList.contains('sidebar-services')).toBe(true);
    await fireEvent.click(btn);
    await waitFor(() => expect(container.querySelector('.services-modal')).not.toBeNull());
    expect((container.querySelector('#services-name') as HTMLInputElement).value).toBe('Alice');
    expect((container.querySelector('#services-email') as HTMLInputElement).value).toBe(
      'alice@test.com',
    );
  });
});
