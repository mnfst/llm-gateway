import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  createMcpServer,
  deleteMcpServer,
  getAgentMcpServers,
  getMcpServer,
  getMcpServers,
  getMcpToolCalls,
  refreshMcpServer,
  setAgentMcpServer,
  updateMcpServer,
} from '../../../src/services/api/mcp-servers';

describe('mcp-servers API', () => {
  const fetchMock = vi.fn();
  const answer = (body: unknown, status = 200) =>
    fetchMock.mockImplementation(async () => new Response(JSON.stringify(body), { status }));

  beforeEach(() => vi.stubGlobal('fetch', fetchMock.mockReset()));
  afterEach(() => vi.unstubAllGlobals());

  it('reads live, never from the cache', async () => {
    answer({ servers: [{ id: 's1' }] });
    expect(await getMcpServers()).toEqual([{ id: 's1' }]);
    await getMcpServers();
    expect(await getAgentMcpServers('my bot')).toEqual([{ id: 's1' }]);
    await getMcpServer('s/1');
    await getMcpToolCalls({ agent_name: 'my bot', limit: 20 });
    await getMcpToolCalls({});
    const paths = fetchMock.mock.calls.map(([url]) => String(url).replace(location.origin, ''));
    expect(paths).toEqual([
      '/api/v1/mcp-servers',
      '/api/v1/mcp-servers',
      '/api/v1/agents/my%20bot/mcp-servers',
      '/api/v1/mcp-servers/s%2F1',
      '/api/v1/mcp-tool-calls?agent_name=my+bot&limit=20',
      '/api/v1/mcp-tool-calls',
    ]);
  });

  it('sends each change to its route', async () => {
    answer({});
    await createMcpServer({ name: 'Demo' });
    await updateMcpServer('s1', { name: 'New' });
    await refreshMcpServer('s1');
    await deleteMcpServer('s1');
    await setAgentMcpServer('bot', 's1', { enabled: true });
    expect(fetchMock.mock.calls.map(([url, init]) => [init.method, url, init.body])).toEqual([
      ['POST', '/api/v1/mcp-servers', '{"name":"Demo"}'],
      ['PATCH', '/api/v1/mcp-servers/s1', '{"name":"New"}'],
      ['POST', '/api/v1/mcp-servers/s1/refresh-tools', undefined],
      ['DELETE', '/api/v1/mcp-servers/s1', undefined],
      ['PUT', '/api/v1/agents/bot/mcp-servers/s1', '{"enabled":true}'],
    ]);
  });
});
