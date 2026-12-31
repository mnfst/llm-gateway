import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@solidjs/testing-library';

const navigate = vi.hoisted(() => vi.fn());
vi.mock('@solidjs/router', () => ({
  A: (props: any) => (
    <a href={props.href} class={props.class} classList={props.classList} onClick={props.onClick}>
      {props.children}
    </a>
  ),
  useNavigate: () => navigate,
  useSearchParams: () => [{}, vi.fn()] as const,
}));

// The panel has its own tests (keyLimits.test.tsx).
const showPanel = vi.hoisted(() => vi.fn());
vi.mock('../../src/services/panel.js', () => ({ usePanel: () => ({ show: showPanel }) }));
vi.mock('../../src/components/store/LimitModelsPanel.jsx', () => ({
  default: (props: { onSaved: () => void }) => (
    <button data-testid="limit-saved" onClick={() => props.onSaved()} />
  ),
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

// The dialogs have their own tests (BulkTagsModal.test.tsx).
vi.mock('../../src/components/BulkTagsModal.jsx', () => ({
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

const agent = (name: string, tags?: Record<string, string>, model_limit: number | null = null) => ({
  agent_name: name,
  model_limit,
  display_name: name,
  message_count: 1,
  last_active: '2026-12-14',
  total_cost: 0,
  total_tokens: 0,
  sparkline: [],
  ...(tags ? { tags } : {}),
});

const chipTexts = (root: ParentNode) =>
  Array.from(root.querySelectorAll('.tag-chip')).map((el) => el.textContent);

describe('Workspace tags', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    // The grid tests need the grid chosen; the table tests choose the table themselves.
    localStorage.setItem('manifest_harness_view', 'grid');
    mockGetAgents.mockResolvedValue({
      agents: [
        agent('demo-agent', { team: 'growth', user: 'demo' }),
        agent('tagged', { project: 'weflayr', client: 'Acme Corp' }),
        agent('bare'),
      ],
    });
  });

  it('shows tag chips on the grid cards', async () => {
    const { container } = render(() => <Workspace />);
    await waitFor(() => expect(container.querySelectorAll('.agent-card')).toHaveLength(3));
    const cards = container.querySelectorAll('.agent-card');
    expect(chipTexts(cards[0]!)).toEqual(['team: growth', 'user: demo']);
    expect(chipTexts(cards[1]!)).toEqual(['client: Acme Corp', 'project: weflayr']);
    expect(cards[2]!.querySelector('.tag-chips')).toBeNull();
  });

  it('opens the tag page from a grid card chip without following the card link', async () => {
    const { container } = render(() => <Workspace />);
    await waitFor(() => expect(container.querySelectorAll('.agent-card')).toHaveLength(3));
    const card = container.querySelectorAll('.agent-card')[1]!;
    // An <a> cannot sit inside the card's <a>: the chip is a span with the link role.
    expect(card.querySelector('a.tag-chip')).toBeNull();
    const chip = card.querySelector('[role="link"][data-href="/tags/project/weflayr"]');
    const click = new MouseEvent('click', { bubbles: true, cancelable: true });
    chip!.dispatchEvent(click);
    expect(click.defaultPrevented).toBe(true);
    expect(navigate).toHaveBeenCalledWith('/tags/project/weflayr');
  });

  it('links each tag value of the table to its tag page', async () => {
    localStorage.setItem('manifest_harness_view', 'table');
    const { container } = render(() => <Workspace />);
    await waitFor(() => expect(container.querySelectorAll('tbody tr')).toHaveLength(3));
    const hrefs = Array.from(container.querySelectorAll('tbody a.list-view-tag-value'), (a) =>
      a.getAttribute('href'),
    );
    expect(hrefs).toContain('/tags/client/Acme%20Corp');
  });

  it('gives each tag name its own column after the name, and no Tags column', async () => {
    localStorage.setItem('manifest_harness_view', 'table');
    const { container } = render(() => <Workspace />);
    await waitFor(() => expect(container.querySelectorAll('tbody tr')).toHaveLength(3));
    const headers = Array.from(container.querySelectorAll('thead th'), (th) => th.textContent);
    expect(headers.slice(1, 4)).toEqual(['Key', 'client', 'project']);
    expect(headers).not.toContain('Tags');
    const cells = container.querySelectorAll('tbody tr')[1]!.querySelectorAll('td');
    expect([cells[2]!.textContent, cells[3]!.textContent]).toEqual(['Acme Corp', 'weflayr']);
    expect(container.querySelector('tbody .tag-chip')).toBeNull();
  });

  it('limits the models of the selected keys, or of one, and shows the limits', async () => {
    mockGetAgents.mockResolvedValue({
      agents: [
        agent('one'),
        agent('two', undefined, 0),
        agent('three', undefined, 1),
        agent('four', undefined, 5),
      ],
    });
    render(() => <Workspace />);
    fireEvent.click(await screen.findByLabelText('Select one'));
    fireEvent.click(screen.getByLabelText('Select two'));
    fireEvent.click(screen.getByText('Limit models'));
    expect(showPanel).toHaveBeenLastCalledWith('limit', 'one,two');
    fireEvent.click(screen.getByTestId('limit-saved'));
    await waitFor(() => expect(screen.queryByText('Limit models')).toBeNull());
    fireEvent.click(screen.getByLabelText('Actions for three'));
    fireEvent.click(await screen.findByText('Limit models'));
    expect(showPanel).toHaveBeenLastCalledWith('limit', 'three');
    const badges = [...document.querySelectorAll('.key-limit-badge')].map((el) => el.textContent);
    expect(badges).toEqual(['No model', '1 model', '5 models']);
  });

  it('selects rows, opens the bulk dialogs and clears the selection when done', async () => {
    localStorage.setItem('manifest_harness_view', 'table');
    const { container } = render(() => <Workspace />);
    await waitFor(() => expect(container.querySelectorAll('tbody tr')).toHaveLength(3));
    expect(container.querySelector('.workspace-selection')).toBeNull();

    fireEvent.click(screen.getByLabelText('Select demo-agent'));
    fireEvent.click(screen.getByLabelText('Select tagged'));
    expect(screen.getByText('2 keys selected')).toBeTruthy();

    fireEvent.click(screen.getByText('Add tag'));
    const modal = screen.getByTestId('bulk-modal');
    expect(modal.getAttribute('data-mode')).toBe('add');
    expect(modal.getAttribute('data-agents')).toBe('demo-agent,tagged');
    fireEvent.click(screen.getByTestId('bulk-close'));
    expect(screen.queryByTestId('bulk-modal')).toBeNull();
    expect(screen.getByText('2 keys selected')).toBeTruthy();

    fireEvent.click(screen.getByText('Remove tag'));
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

  it('opens a key from its card while nothing is selected', async () => {
    const { container } = render(() => <Workspace />);
    await waitFor(() => expect(container.querySelectorAll('.agent-card')).toHaveLength(3));
    const card = container.querySelectorAll('.agent-card')[0]!;
    // fireEvent returns false when the click's default (following the link) was prevented.
    expect(fireEvent.click(card)).toBe(true);
    expect(screen.queryByText(/selected$/)).toBeNull();
  });

  it('toggles a card instead of opening it once a key is selected', async () => {
    const { container } = render(() => <Workspace />);
    await waitFor(() => expect(container.querySelectorAll('.agent-card')).toHaveLength(3));
    fireEvent.click(screen.getByLabelText('Select tagged'));
    const cards = [...container.querySelectorAll('.agent-card')];
    const bare = cards.find((c) => c.textContent?.includes('bare'))!;
    // A pointer click carries detail >= 1.
    expect(fireEvent.click(bare, { detail: 1 })).toBe(false);
    expect(screen.getByText('2 keys selected')).toBeTruthy();
    expect(bare.classList.contains('agent-card--selected')).toBe(true);
    expect((screen.getByLabelText('Select bare') as HTMLInputElement).checked).toBe(true);
    expect(fireEvent.click(bare, { detail: 1 })).toBe(false);
    expect(screen.getByText('1 key selected')).toBeTruthy();
    expect(bare.classList.contains('agent-card--selected')).toBe(false);
  });

  it('still opens a card with a modifier, a middle click or the keyboard', async () => {
    const { container } = render(() => <Workspace />);
    await waitFor(() => expect(container.querySelectorAll('.agent-card')).toHaveLength(3));
    fireEvent.click(screen.getByLabelText('Select tagged'));
    const bare = [...container.querySelectorAll('.agent-card')].find((c) =>
      c.textContent?.includes('bare'),
    )!;
    expect(fireEvent.click(bare, { detail: 1, ctrlKey: true })).toBe(true);
    expect(fireEvent.click(bare, { detail: 1, metaKey: true })).toBe(true);
    expect(fireEvent.click(bare, { detail: 1, button: 1 })).toBe(true);
    // Enter on the focused card link: a click with no pointer (detail 0) opens it.
    expect(fireEvent.click(bare, { detail: 0 })).toBe(true);
    expect(screen.getByText('1 key selected')).toBeTruthy();
  });

  it('drops a key that left the list from the selection', async () => {
    const { container } = render(() => <Workspace />);
    await waitFor(() => expect(container.querySelectorAll('.agent-card')).toHaveLength(3));
    fireEvent.click(screen.getByLabelText('Select bare'));
    fireEvent.click(screen.getByLabelText('Select tagged'));
    expect(screen.getByText('2 keys selected')).toBeTruthy();
    mockGetAgents.mockResolvedValue({ agents: [agent('tagged'), agent('demo-agent')] });
    (globalThis as { bumpAgentPing?: () => void }).bumpAgentPing!();
    await waitFor(() => expect(container.querySelectorAll('.agent-card')).toHaveLength(2));
    expect(screen.getByText('1 key selected')).toBeTruthy();
    // A reload that keeps every selected key keeps the selection as it is.
    (globalThis as { bumpAgentPing?: () => void }).bumpAgentPing!();
    await waitFor(() => expect(mockGetAgents).toHaveBeenCalledTimes(3));
    expect(screen.getByText('1 key selected')).toBeTruthy();
  });
});
