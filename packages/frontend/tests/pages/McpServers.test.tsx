import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@solidjs/testing-library';
import { mcpServer } from '../helpers/mcp-servers';

const api = vi.hoisted(() => ({
  getMcpServers: vi.fn(),
  getMcpServer: vi.fn(),
  createMcpServer: vi.fn(),
  updateMcpServer: vi.fn(),
  deleteMcpServer: vi.fn(),
  refreshMcpServer: vi.fn(),
}));
const toast = vi.hoisted(() => ({ error: vi.fn(), success: vi.fn(), warning: vi.fn() }));
vi.mock('../../src/services/api/mcp-servers.js', () => api);
vi.mock('../../src/services/toast-store.js', () => ({ toast }));
vi.mock('@solidjs/meta', () => ({ Title: () => null, Meta: () => null }));

import McpServers from '../../src/pages/providers/McpServers';

const type = (label: string, value: string) =>
  fireEvent.input(screen.getByLabelText(label), { target: { value } });
const click = (name: string) => fireEvent.click(screen.getByRole('button', { name }));
const pickAuth = (from: string, to: string) => {
  click(`Authentication: ${from}`);
  fireEvent.click(screen.getByRole('option', { name: to }));
};

describe('MCP servers page', () => {
  beforeEach(() => {
    for (const mock of [...Object.values(api), ...Object.values(toast)]) mock.mockReset();
    api.getMcpServers.mockResolvedValue([mcpServer()]);
    api.getMcpServer.mockResolvedValue(mcpServer());
  });

  it('lists the servers with their state', async () => {
    api.getMcpServers.mockResolvedValue([
      mcpServer(),
      mcpServer({
        id: 's2',
        name: 'Broken',
        last_error: 'It is down.',
        tool_count: 1,
        skipped_tool_count: 3,
        tools_read_at: null,
      }),
    ]);
    render(() => <McpServers />);
    await screen.findByText('Connected');
    expect(screen.getByText('2 tools')).toBeDefined();
    expect(screen.getByText('It is down.')).toBeDefined();
    expect(screen.getByText(/3 left out, never read/)).toBeDefined();
  });

  it('says what to do with no server, and offers a retry when the list fails', async () => {
    api.getMcpServers.mockResolvedValueOnce([]);
    const { unmount } = render(() => <McpServers />);
    await screen.findByText('No MCP servers yet');
    unmount();
    api.getMcpServers.mockRejectedValueOnce(new Error('offline'));
    render(() => <McpServers />);
    await screen.findByText('offline');
    click('Try again');
    await screen.findByText('Demo');
  });

  it('adds a server, shows why it failed, then the tools once it is fixed', async () => {
    api.createMcpServer.mockRejectedValueOnce(new Error('The URL must start with https://'));
    api.createMcpServer.mockResolvedValueOnce(
      mcpServer({ slug: 'new', tools: [], tool_count: 0, last_error: 'Asks for credentials.' }),
    );
    api.updateMcpServer.mockResolvedValueOnce(
      mcpServer({ skipped_tools: [{ name: 'bad name', reason: 'Not a valid name.' }] }),
    );
    render(() => <McpServers />);
    await screen.findByText('Connected');
    click('Add MCP server');
    type('Name', 'New');
    type('URL', 'https://mcp.example.com/mcp');
    type('Tool prefix', 'new');
    click('Save and connect');
    await screen.findByText('The URL must start with https://');
    click('Save and connect');
    await screen.findByText('Asks for credentials.');

    pickAuth('None', 'Bearer token');
    type('Token', 'abc');
    click('Save and connect');
    await screen.findByText(/Connected\. Demo has 2 tools\./);
    expect(api.updateMcpServer).toHaveBeenCalledWith(
      's1',
      expect.objectContaining({ slug: 'new', auth_type: 'bearer', token: 'abc' }),
    );
    expect(screen.getByText('demo_add')).toBeDefined();
    // Third-party text is shown as text.
    expect(screen.getByText('<b>Adds</b>')).toBeDefined();
    expect(screen.getByText('Not a valid name.')).toBeDefined();
    click('Close');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('edits headers, and says stored credentials stay', async () => {
    const server = mcpServer({
      auth_type: 'headers',
      header_names: ['X-Key'],
      last_error: 'Down.',
    });
    api.getMcpServers.mockResolvedValue([server]);
    api.getMcpServer.mockResolvedValue(server);
    api.updateMcpServer.mockRejectedValueOnce('odd');
    render(() => <McpServers />);
    await screen.findByRole('button', { name: 'Edit Demo' });
    click('Edit Demo');
    await screen.findByText(/Stored: X-Key/);
    await screen.findByText(/Keys keep the 2 tools read before/);
    type('Header 1 name', 'X-New');
    type('Header 1 value', 'v');
    expect(screen.queryByText(/Stored: X-Key/)).toBeNull();
    click('Add header');
    click('Remove header 2');
    fireEvent.submit(screen.getByRole('dialog'));
    await screen.findByText('odd');
    expect(api.updateMcpServer.mock.calls[0]![1].headers).toEqual({ 'X-New': 'v' });
  });

  it('ignores an empty form, and closes on Escape, Cancel and a click outside', async () => {
    api.getMcpServer.mockRejectedValue(new Error('gone'));
    const { container } = render(() => <McpServers />);
    await screen.findByText('Connected');
    const closes = [
      () => fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' }),
      () => click('Cancel'),
      () => fireEvent.click(container.querySelector('.modal-overlay')!),
    ];
    for (const open of ['Add MCP server', 'Edit Demo', 'Delete Demo']) {
      for (const close of closes) {
        click(open);
        if (open === 'Add MCP server') fireEvent.submit(screen.getByRole('dialog'));
        fireEvent.keyDown(screen.getByRole('dialog'), { key: 'a' });
        fireEvent.click(screen.getByRole('dialog'));
        close();
        expect(screen.queryByRole('dialog')).toBeNull();
      }
    }
    expect(api.createMcpServer).not.toHaveBeenCalled();
  });

  it('lets an open menu take the first Escape, and says when the tools cannot be read', async () => {
    api.getMcpServer.mockRejectedValue(new Error('gone'));
    render(() => <McpServers />);
    await screen.findByText('Connected');
    click('Edit Demo');
    await screen.findByText(/Could not read the tools of this server: gone/);
    const menu = screen.getByRole('button', { name: /^Authentication/ });
    fireEvent.click(menu);
    fireEvent.keyDown(menu, { key: 'Escape' });
    expect(screen.getByRole('dialog')).toBeDefined();
    fireEvent.keyDown(menu, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('refreshes the tools and reports the outcome', async () => {
    api.refreshMcpServer
      .mockResolvedValueOnce(mcpServer({ tool_count: 1 }))
      .mockResolvedValueOnce(mcpServer({ last_error: 'Down.' }))
      .mockRejectedValueOnce(new Error('shown by fetchMutate'));
    render(() => <McpServers />);
    await screen.findByText('Connected');
    const refresh = async (calls: number) => {
      click('Refresh the tools of Demo');
      await waitFor(() => expect(api.refreshMcpServer).toHaveBeenCalledTimes(calls));
      await waitFor(() => expect(screen.getByText('Refresh tools')).toBeDefined());
    };
    await refresh(1);
    expect(toast.success).toHaveBeenCalledWith('Demo: 1 tool');
    await refresh(2);
    expect(toast.error).toHaveBeenCalledWith('Down.');
    await refresh(3);
    expect(toast.error).toHaveBeenCalledTimes(1);
  });

  it('deletes after a confirmation', async () => {
    api.deleteMcpServer.mockRejectedValueOnce(new Error('no')).mockResolvedValueOnce(undefined);
    render(() => <McpServers />);
    await screen.findByText('Connected');
    click('Delete Demo');
    click('Delete server');
    await waitFor(() => expect(screen.getByText('Delete server')).toBeDefined());
    expect(toast.success).not.toHaveBeenCalled();
    click('Delete server');
    // Nothing closes the dialog under a running deletion.
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
    expect(screen.getByRole('button', { name: 'Deleting the server' })).toBeDefined();
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(api.deleteMcpServer).toHaveBeenLastCalledWith('s1');
  });
});
