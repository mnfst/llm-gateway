import { createSignal } from 'solid-js';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@solidjs/testing-library';
import { mcpServer } from '../helpers/mcp-servers';

const api = vi.hoisted(() => ({
  getAgentMcpServers: vi.fn(),
  setAgentMcpServer: vi.fn(),
  getMcpToolCalls: vi.fn(),
}));
const getAgentKey = vi.hoisted(() => vi.fn());
const copyText = vi.hoisted(() => vi.fn());
const [ping, setPing] = createSignal(0);
const [agentParam, setAgentParam] = createSignal('my%20bot');
vi.mock('../../src/services/api/mcp-servers.js', () => api);
vi.mock('../../src/services/api.js', () => ({ getAgentKey }));
vi.mock('../../src/services/clipboard.js', () => ({ copyText }));
vi.mock('../../src/services/sse.js', () => ({ mcpPing: () => ping() }));
vi.mock('@solidjs/router', () => ({
  useParams: () => ({
    get agentName() {
      return agentParam();
    },
  }),
  A: (props: { href: string; children: unknown }) => (
    <a href={props.href}>{props.children as string}</a>
  ),
}));

import AgentMcpServers from '../../src/pages/AgentMcpServers';
import { nextAllowedTools } from '../../src/components/AgentMcpServerCard';

const call = (over = {}) => ({
  id: 'c1',
  timestamp: '2027-01-02T10:00:00.000Z',
  agent_name: 'my bot',
  agent_display_name: null,
  mcp_server_id: 's1',
  server_name: 'Demo',
  server_slug: 'demo',
  tool: 'logged_tool',
  status: 'success',
  error: null,
  duration_ms: 12,
  ...over,
});

describe('nextAllowedTools', () => {
  const server = mcpServer();
  it('goes from every tool to a list, and back once all are ticked', () => {
    expect(nextAllowedTools(server, 'add', false)).toEqual(['sub']);
    expect(nextAllowedTools({ ...server, allowed_tools: ['sub'] }, 'add', true)).toBeNull();
  });
  it('keeps the name of a tool the server no longer lists', () => {
    const allowed_tools = ['gone', 'add', 'sub'];
    expect(nextAllowedTools({ ...server, allowed_tools }, 'add', false)).toEqual(['gone', 'sub']);
  });
});

describe("a key's MCP servers tab", () => {
  beforeEach(() => {
    for (const mock of [...Object.values(api), getAgentKey, copyText]) mock.mockReset();
    getAgentKey.mockResolvedValue({ keyPrefix: 'mnfst_ab', apiKey: 'mnfst_abcdef' });
    api.getAgentMcpServers.mockResolvedValue([mcpServer(), mcpServer({ id: 's2', name: 'Two' })]);
    api.getMcpToolCalls.mockResolvedValue({ items: [], next_cursor: null });
  });

  it('masks the key in the snippet and copies it whole', async () => {
    const { container } = render(() => <AgentMcpServers />);
    await waitFor(() => expect(container.textContent).toContain('Bearer mnfst_ab...'));
    expect(container.textContent).not.toContain('mnfst_abcdef');
    fireEvent.click(screen.getByRole('tab', { name: 'Codex' }));
    expect(container.textContent).toContain('--bearer-token-env-var');
    const copies = container.querySelectorAll('.modal-terminal__copy');
    fireEvent.click(copies[1]!);
    expect(copyText).toHaveBeenCalledWith(expect.stringContaining('mnfst_abcdef'));
  });

  it('falls back to a placeholder when the key cannot be read', async () => {
    getAgentKey.mockRejectedValue(new Error('no'));
    const { container } = render(() => <AgentMcpServers />);
    await waitFor(() => expect(container.textContent).toContain('mnfst_YOUR_KEY'));
  });

  it('turns a server on, then a tool off', async () => {
    api.setAgentMcpServer
      .mockResolvedValueOnce(mcpServer({ enabled: true }))
      .mockRejectedValueOnce(new Error('shown by fetchMutate'))
      .mockResolvedValueOnce(mcpServer({ enabled: true, allowed_tools: ['sub'] }));
    render(() => <AgentMcpServers />);
    const toggle = await screen.findByRole('switch', { name: 'Use Demo on this key' });
    expect(screen.queryByRole('checkbox')).toBeNull();
    fireEvent.click(toggle);
    await screen.findByText(/all on, with the ones the server adds later/);
    expect(api.setAgentMcpServer).toHaveBeenCalledWith('my bot', 's1', { enabled: true });

    const box = () => screen.getByRole('checkbox', { name: /demo_add/ }) as HTMLInputElement;
    const untick = () => {
      box().checked = false;
      fireEvent.change(box());
    };
    untick();
    await waitFor(() => expect(box().disabled).toBe(false));
    expect(box().checked).toBe(true);
    untick();
    await screen.findByText(/1 of 2 tools on/);
    expect(api.setAgentMcpServer).toHaveBeenLastCalledWith('my bot', 's1', {
      allowed_tools: ['sub'],
    });
    expect(box().checked).toBe(false);
  });

  it('shows nothing of the last key while the next one loads', async () => {
    api.getMcpToolCalls.mockResolvedValue({ items: [call()], next_cursor: null });
    const { container } = render(() => <AgentMcpServers />);
    await screen.findByText('logged_tool');
    await screen.findByText('Two');
    await waitFor(() => expect(container.textContent).toContain('mnfst_ab...'));
    const pending = new Promise(() => {});
    for (const mock of [api.getAgentMcpServers, api.getMcpToolCalls, getAgentKey]) {
      mock.mockReturnValue(pending);
    }
    setAgentParam('other');
    expect(api.getAgentMcpServers.mock.lastCall![0]).toBe('other');
    for (const text of ['logged_tool', 'Two', 'mnfst_ab...']) {
      expect(container.textContent).not.toContain(text);
    }
    setAgentParam('my%20bot');
  });

  it('shows the error of a server, and where to add one', async () => {
    api.getAgentMcpServers.mockResolvedValueOnce([mcpServer({ last_error: 'Down.' })]);
    const { unmount } = render(() => <AgentMcpServers />);
    await screen.findByText('Down.');
    unmount();
    api.getAgentMcpServers.mockResolvedValueOnce([]);
    render(() => <AgentMcpServers />);
    await screen.findByText('No MCP servers yet');
    expect(screen.getByText('MCP servers').getAttribute('href')).toBe('/providers/mcp-servers');
  });

  it('logs calls live, and shows more on demand', async () => {
    api.getMcpToolCalls.mockResolvedValue({
      items: [
        call(),
        call({ id: 'c2', status: 'refused', error: 'Off for the key.', server_name: null }),
        call({ id: 'c3', status: 'failed', server_name: null, server_slug: '' }),
      ],
      next_cursor: 'more',
    });
    render(() => <AgentMcpServers />);
    await screen.findByText('Off for the key.');
    expect(screen.getByText('—')).toBeDefined();
    expect(api.getMcpToolCalls).toHaveBeenLastCalledWith({ agent_name: 'my bot', limit: 20 });
    setPing(1);
    await waitFor(() => expect(api.getMcpToolCalls).toHaveBeenCalledTimes(2));
    fireEvent.click(screen.getByRole('button', { name: 'Show more' }));
    await waitFor(() =>
      expect(api.getMcpToolCalls).toHaveBeenLastCalledWith({ agent_name: 'my bot', limit: 100 }),
    );
    await waitFor(() => expect(screen.queryByText('Show more')).toBeNull());
  });

  it('offers a retry for each part that fails', async () => {
    api.getAgentMcpServers.mockRejectedValueOnce(new Error('servers down'));
    api.getMcpToolCalls.mockRejectedValueOnce(new Error('log down'));
    render(() => <AgentMcpServers />);
    await screen.findByText('servers down');
    await screen.findByText('log down');
    for (const button of screen.getAllByRole('button', { name: 'Try again' })) {
      fireEvent.click(button);
    }
    await screen.findByText('Demo');
    await screen.findByText('No tool calls yet');
  });
});
