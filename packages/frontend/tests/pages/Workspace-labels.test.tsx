import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@solidjs/testing-library';

const navigate = vi.hoisted(() => vi.fn());
vi.mock('@solidjs/router', () => ({
  A: (props: any) => (
    <a href={props.href} class={props.class}>
      {props.children}
    </a>
  ),
  useNavigate: () => navigate,
  useSearchParams: () => [{}, vi.fn()] as const,
}));

vi.mock('@solidjs/meta', () => ({
  Title: (props: any) => <title>{props.children}</title>,
  Meta: () => null,
}));

const mockGetAgents = vi.fn();
vi.mock('../../src/services/api.js', () => ({
  getAgents: (...args: unknown[]) => mockGetAgents(...args),
  deleteAgent: vi.fn(),
}));

vi.mock('../../src/components/AddAgentModal.jsx', () => ({ default: () => null }));
vi.mock('../../src/components/DuplicateAgentModal.jsx', () => ({ default: () => null }));
vi.mock('../../src/components/Sparkline.jsx', () => ({ default: () => null }));
// agentPing is a real signal so a test can reload the list the way a key event does.
vi.mock('../../src/services/sse.js', async () => {
  const { createSignal } = await import('solid-js');
  const [agentPing, setAgentPing] = createSignal(0);
  (globalThis as { bumpAgentPing?: () => void }).bumpAgentPing = () => setAgentPing((n) => n + 1);
  return { analyticsPing: () => 0, agentPing };
});
vi.mock('../../src/services/toast-store.js', () => ({
  toast: { error: vi.fn(), success: vi.fn() },
}));

// The dialogs have their own tests (BulkLabelsModal.test.tsx).
vi.mock('../../src/components/BulkLabelsModal.jsx', () => ({
  default: (props: {
    mode: string;
    agents: string[];
    onClose: () => void;
    onDone: () => Promise<void>;
  }) => (
    <div data-testid="bulk-modal" data-mode={props.mode} data-agents={props.agents.join(',')}>
      <button data-testid="bulk-close" onClick={() => props.onClose()} />
      <button data-testid="bulk-done" onClick={() => void props.onDone()} />
    </div>
  ),
}));

import Workspace from '../../src/pages/Workspace';

const agent = (name: string, labels?: Record<string, string>) => ({
  agent_name: name,
  display_name: name,
  message_count: 1,
  last_active: '2026-12-14',
  total_cost: 0,
  total_tokens: 0,
  sparkline: [],
  ...(labels ? { labels } : {}),
});

const chipTexts = (root: ParentNode) =>
  Array.from(root.querySelectorAll('.label-chip')).map((el) => el.textContent);

describe('Workspace labels', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    mockGetAgents.mockResolvedValue({
      agents: [
        agent('demo-agent', { team: 'growth', user: 'demo' }),
        agent('labelled', { project: 'weflayr', client: 'Acme Corp' }),
        agent('bare'),
      ],
    });
  });

  it('shows label chips on the grid cards', async () => {
    const { container } = render(() => <Workspace />);
    await waitFor(() => expect(container.querySelectorAll('.agent-card')).toHaveLength(3));
    const cards = container.querySelectorAll('.agent-card');
    expect(chipTexts(cards[0]!)).toEqual(['team: growth', 'user: demo']);
    expect(chipTexts(cards[1]!)).toEqual(['client: Acme Corp', 'project: weflayr']);
    expect(cards[2]!.querySelector('.label-chips')).toBeNull();
  });

  it('opens the label page from a grid card chip without following the card link', async () => {
    const { container } = render(() => <Workspace />);
    await waitFor(() => expect(container.querySelectorAll('.agent-card')).toHaveLength(3));
    const card = container.querySelectorAll('.agent-card')[1]!;
    // An <a> cannot sit inside the card's <a>: the chip is a span with the link role.
    expect(card.querySelector('a.label-chip')).toBeNull();
    const chip = card.querySelector('[role="link"][data-href="/labels/project/weflayr"]');
    const click = new MouseEvent('click', { bubbles: true, cancelable: true });
    chip!.dispatchEvent(click);
    expect(click.defaultPrevented).toBe(true);
    expect(navigate).toHaveBeenCalledWith('/labels/project/weflayr');
  });

  it('links each table chip to its label page', async () => {
    localStorage.setItem('manifest_harness_view', 'table');
    const { container } = render(() => <Workspace />);
    await waitFor(() => expect(container.querySelectorAll('tbody tr')).toHaveLength(3));
    const hrefs = Array.from(container.querySelectorAll('tbody a.label-chip'), (a) =>
      a.getAttribute('href'),
    );
    expect(hrefs).toContain('/labels/client/Acme%20Corp');
  });

  it('shows a Labels column after the name in the table', async () => {
    localStorage.setItem('manifest_harness_view', 'table');
    const { container } = render(() => <Workspace />);
    await waitFor(() => expect(container.querySelectorAll('tbody tr')).toHaveLength(3));
    const headers = Array.from(container.querySelectorAll('thead th'), (th) => th.textContent);
    expect(headers.slice(1, 3)).toEqual(['Key', 'Labels']);
    const rows = container.querySelectorAll('tbody tr');
    expect(chipTexts(rows[1]!.querySelectorAll('td')[2]!)).toEqual([
      'client: Acme Corp',
      'project: weflayr',
    ]);
  });

  it('selects rows, opens the bulk dialogs and clears the selection when done', async () => {
    localStorage.setItem('manifest_harness_view', 'table');
    const { container } = render(() => <Workspace />);
    await waitFor(() => expect(container.querySelectorAll('tbody tr')).toHaveLength(3));
    expect(container.querySelector('.workspace-selection')).toBeNull();

    fireEvent.click(screen.getByLabelText('Select demo-agent'));
    fireEvent.click(screen.getByLabelText('Select labelled'));
    expect(screen.getByText('2 keys selected')).toBeTruthy();

    fireEvent.click(screen.getByText('Add label'));
    const modal = screen.getByTestId('bulk-modal');
    expect(modal.getAttribute('data-mode')).toBe('add');
    expect(modal.getAttribute('data-agents')).toBe('demo-agent,labelled');
    fireEvent.click(screen.getByTestId('bulk-close'));
    expect(screen.queryByTestId('bulk-modal')).toBeNull();
    expect(screen.getByText('2 keys selected')).toBeTruthy();

    fireEvent.click(screen.getByText('Remove label'));
    expect(screen.getByTestId('bulk-modal').getAttribute('data-mode')).toBe('remove');
    const loads = mockGetAgents.mock.calls.length;
    fireEvent.click(screen.getByTestId('bulk-done'));
    await waitFor(() => expect(mockGetAgents.mock.calls.length).toBeGreaterThan(loads));
    expect(screen.queryByTestId('bulk-modal')).toBeNull();
    expect(container.querySelector('.workspace-selection')).toBeNull();
  });

  it('selects all from the header and clears with the same box or Clear selection', async () => {
    localStorage.setItem('manifest_harness_view', 'table');
    const { container } = render(() => <Workspace />);
    await waitFor(() => expect(container.querySelectorAll('tbody tr')).toHaveLength(3));
    const all = screen.getByLabelText('Select all keys') as HTMLInputElement;
    fireEvent.click(all);
    expect(screen.getByText('3 keys selected')).toBeTruthy();
    expect(all.checked).toBe(true);
    fireEvent.click(all);
    expect(container.querySelector('.workspace-selection')).toBeNull();

    fireEvent.click(screen.getByLabelText('Select bare'));
    expect(screen.getByText('1 key selected')).toBeTruthy();
    fireEvent.click(screen.getByLabelText('Select bare'));
    expect(container.querySelector('.workspace-selection')).toBeNull();
    fireEvent.click(screen.getByLabelText('Select bare'));
    fireEvent.click(screen.getByText('Clear selection'));
    expect(container.querySelector('.workspace-selection')).toBeNull();
  });

  it('selects keys from the grid cards too', async () => {
    const { container } = render(() => <Workspace />);
    await waitFor(() => expect(container.querySelectorAll('.agent-card')).toHaveLength(3));
    fireEvent.click(screen.getByLabelText('Select labelled'));
    expect(screen.getByText('1 key selected')).toBeTruthy();
    expect((screen.getByLabelText('Select labelled') as HTMLInputElement).checked).toBe(true);
  });

  it('drops a key that left the list from the selection', async () => {
    const { container } = render(() => <Workspace />);
    await waitFor(() => expect(container.querySelectorAll('.agent-card')).toHaveLength(3));
    fireEvent.click(screen.getByLabelText('Select bare'));
    fireEvent.click(screen.getByLabelText('Select labelled'));
    expect(screen.getByText('2 keys selected')).toBeTruthy();
    mockGetAgents.mockResolvedValue({ agents: [agent('labelled'), agent('demo-agent')] });
    (globalThis as { bumpAgentPing?: () => void }).bumpAgentPing!();
    await waitFor(() => expect(container.querySelectorAll('.agent-card')).toHaveLength(2));
    expect(screen.getByText('1 key selected')).toBeTruthy();
    // A reload that keeps every selected key keeps the selection as it is.
    (globalThis as { bumpAgentPing?: () => void }).bumpAgentPing!();
    await waitFor(() => expect(mockGetAgents).toHaveBeenCalledTimes(3));
    expect(screen.getByText('1 key selected')).toBeTruthy();
  });
});
