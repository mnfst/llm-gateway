import { describe, it, expect, vi, beforeEach } from 'vitest';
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

const mockGetBillingStatus = vi.fn();

vi.mock('../../src/services/api/billing.js', () => ({
  getBillingStatus: (...args: unknown[]) => mockGetBillingStatus(...args),
}));

// The plan usage only shows on a cloud install; cloud tests flip the flag.
let mockIsSelfHosted = true;
// MCP is on by default; an install served over plain HTTP runs without it and
// the nav entry goes with it.
let mockMcpEnabled = true;
vi.mock('../../src/services/setup-status.js', () => ({
  checkIsSelfHosted: () => Promise.resolve(mockIsSelfHosted),
  checkMcpEnabled: () => Promise.resolve(mockMcpEnabled),
}));

import Sidebar from '../../src/components/Sidebar';

beforeEach(() => {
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

  it('lists what the account uses under My stack, with a way to add to it', () => {
    const onNavigate = vi.fn();
    const { container } = render(() => <Sidebar onNavigate={onNavigate} />);
    expect(screen.getByText('MY STACK')).toBeDefined();
    expect(container.querySelector('a.sidebar__link[href="/models"]')?.textContent).toBe('Models');
    const add = screen.getByText('+ Add');
    expect(add.getAttribute('href')).toBe('/models?panel=add');
    fireEvent.click(add);
    expect(onNavigate).toHaveBeenCalledTimes(1);
  });

  it('shows no heading for a kind the store does not hold yet', () => {
    render(() => <Sidebar />);
    const stack: string[] = [];
    let next = screen.getByText('MY STACK').nextElementSibling;
    while (next && !next.classList.contains('sidebar__section-label')) {
      stack.push(next.textContent ?? '');
      next = next.nextElementSibling;
    }
    expect(stack).toEqual(['Models']);
  });

  it('has no provider entry', () => {
    const { container } = render(() => <Sidebar />);
    expect(container.querySelector('a[href^="/providers"]')).toBeNull();
    expect(container.textContent).not.toMatch(/providers|subscriptions|usage-based|local/i);
  });

  it('renders the TOOLS section with Playground link', () => {
    const { container } = render(() => <Sidebar />);
    expect(screen.getByText('TOOLS')).toBeDefined();
    expect(container.querySelector('a[href="/playground"]')).not.toBeNull();
  });

  it('keeps exactly the expected sidebar__link set', async () => {
    const { container } = render(() => <Sidebar />);
    await waitFor(() =>
      expect(container.querySelector('a[href="/integrations/mcp"]')).not.toBeNull(),
    );
    const links = Array.from(container.querySelectorAll('a.sidebar__link')).map((a) =>
      a.getAttribute('href'),
    );
    expect(links).toEqual([
      '/overview',
      '/messages',
      '/keys',
      '/models',
      '/integrations/mcp',
      '/integrations/cli',
      '/playground',
    ]);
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
      expect(container.querySelector('a[href="/integrations/mcp"]')).not.toBeNull(),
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

  it.each([
    '/messages',
    '/models',
    '/playground',
  ])('marks the %s link active on its page', (path) => {
    mockPathname = path;
    const { container } = render(() => <Sidebar />);
    const link = container.querySelector(`a[href="${path}"]`);
    expect(link?.getAttribute('aria-current')).toBe('page');
  });

  it('marks Models active on the page of a connection', () => {
    mockPathname = '/models/connections/c1';
    const { container } = render(() => <Sidebar />);
    const link = container.querySelector('a.sidebar__link[href="/models"]');
    expect(link?.getAttribute('aria-current')).toBe('page');
    expect(link?.classList.contains('active')).toBe(true);
  });

  it('does not mark Overview active when on /messages', () => {
    mockPathname = '/messages';
    const { container } = render(() => <Sidebar />);
    const link = container.querySelector('a[href="/overview"]');
    expect(link?.getAttribute('aria-current')).not.toBe('page');
  });
});

describe('Sidebar — keys nav link', () => {
  it('renders Keys as a plain nav link to /keys, with no create button', () => {
    const { container } = render(() => <Sidebar />);
    const link = container.querySelector('a.sidebar__link[href="/keys"]');
    expect(link?.textContent).toBe('Keys');
    expect(container.querySelector('button[aria-label="Create new key"]')).toBeNull();
  });

  it('marks the link active on /keys and its subpages', () => {
    mockPathname = '/keys/alpha/routing';
    const { container } = render(() => <Sidebar />);
    const link = container.querySelector('a.sidebar__link[href="/keys"]');
    expect(link?.classList.contains('active')).toBe(true);
    expect(link?.getAttribute('aria-current')).toBe('page');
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
});

describe('Sidebar — usage card', () => {
  beforeEach(() => {
    // The usage meter only occupies the bottom-left slot in cloud; self-hosted
    // always shows the Autofix card there.
    mockIsSelfHosted = false;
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

describe('Sidebar — no custom development button', () => {
  it('shows no "Custom development" button', () => {
    const { container, queryByText } = render(() => <Sidebar />);
    expect(queryByText('Custom development')).toBeNull();
    expect(container.querySelector('.sidebar-services')).toBeNull();
  });
});
