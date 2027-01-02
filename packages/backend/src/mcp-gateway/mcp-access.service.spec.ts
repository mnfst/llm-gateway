import type { Repository } from 'typeorm';
import { serverRow } from '../../test/mcp-fixtures';
import type { AgentMcpServerAccess } from '../entities/agent-mcp-server.entity';
import type { McpServerConnection } from '../entities/mcp-server.entity';
import { McpAccessService } from './mcp-access.service';
import type { McpServersService } from './mcp-servers.service';

const accessRow = (over: Partial<AgentMcpServerAccess> = {}) =>
  ({
    agent_id: 'a1',
    mcp_server_id: 's1',
    enabled: true,
    allowed_tools: null,
    server: serverRow(),
    ...over,
  }) as AgentMcpServerAccess;

function setup(row: AgentMcpServerAccess | null = accessRow()) {
  const chain: Record<string, jest.Mock> = {};
  for (const method of [
    'insert',
    'values',
    'orUpdate',
    'innerJoinAndSelect',
    'where',
    'andWhere',
    'orderBy',
  ]) {
    chain[method] = jest.fn(() => chain);
  }
  chain['execute'] = jest.fn().mockResolvedValue(undefined);
  chain['getMany'] = jest.fn().mockResolvedValue(row ? [row] : []);
  const access = {
    find: jest.fn().mockResolvedValue(row ? [row] : []),
    findOne: jest.fn().mockResolvedValue(row),
    createQueryBuilder: jest.fn(() => chain),
  };
  const servers = { findOne: jest.fn().mockResolvedValue(serverRow()) };
  const mcpServers = {
    find: jest.fn().mockResolvedValue(serverRow()),
    findAll: jest.fn().mockResolvedValue([serverRow(), serverRow({ id: 's2', slug: 'two' })]),
  };
  const service = new McpAccessService(
    access as unknown as Repository<AgentMcpServerAccess>,
    servers as unknown as Repository<McpServerConnection>,
    mcpServers as unknown as McpServersService,
  );
  return { access, chain, servers, mcpServers, service };
}

describe('McpAccessService', () => {
  it('lists every server, off unless the key has it on', async () => {
    const { service } = setup(accessRow({ allowed_tools: ['plain'] }));
    expect(await service.listForAgent('t1', 'a1')).toMatchObject([
      { id: 's1', enabled: true, allowed_tools: ['plain'] },
      { id: 's2', enabled: false, allowed_tools: null },
    ]);
  });

  describe('set', () => {
    it('writes only what it was given, off by default on the first write', async () => {
      const { access, chain, mcpServers, service } = setup(null);
      access.findOne
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce(accessRow({ enabled: false, allowed_tools: ['plain'] }));
      const answer = await service.set('t1', 'a1', 's1', { allowed_tools: ['plain', 'plain'] });
      expect(mcpServers.find).toHaveBeenCalledWith('t1', 's1');
      expect(chain['values']).toHaveBeenCalledWith({
        agent_id: 'a1',
        mcp_server_id: 's1',
        enabled: false,
        allowed_tools: ['plain'],
      });
      expect(chain['orUpdate']).toHaveBeenCalledWith(
        ['allowed_tools'],
        ['agent_id', 'mcp_server_id'],
      );
      expect(answer).toMatchObject({ enabled: false, allowed_tools: ['plain'] });
    });

    it('takes null for every tool, and writes nothing for an empty change', async () => {
      const { chain, service } = setup();
      await service.set('t1', 'a1', 's1', { enabled: true, allowed_tools: null });
      expect(chain['values'].mock.calls[0][0]).toMatchObject({
        enabled: true,
        allowed_tools: null,
      });
      await service.set('t1', 'a1', 's1', {});
      expect(chain['execute']).toHaveBeenCalledTimes(1);
    });

    it('refuses a tool it does not know, unless it is already on the list', async () => {
      const { service } = setup(accessRow({ allowed_tools: ['gone'] }));
      await expect(
        service.set('t1', 'a1', 's1', { allowed_tools: ['plain', 'typo'] }),
      ).rejects.toThrow('"Demo" has no tool named "typo".');
      await expect(
        service.set('t1', 'a1', 's1', { allowed_tools: ['plain', 'gone'] }),
      ).resolves.toBeDefined();
    });
  });

  it('grants the allowed tools of the servers that are on, within the tenant', async () => {
    const { chain, service } = setup(accessRow({ allowed_tools: ['titled', 'bad name'] }));
    const [granted] = await service.granted('t1', 'a1');
    expect(granted.tools.map(({ name }) => name)).toEqual(['titled']);
    expect(chain['andWhere']).toHaveBeenCalledWith('s.tenant_id = :tenantId', { tenantId: 't1' });
  });

  describe('lookup', () => {
    it.each([
      [null, 'plain', 'This server is off for the key.'],
      [accessRow({ enabled: false }), 'plain', 'This server is off for the key.'],
      [accessRow(), 'nope', 'This server has no such tool.'],
      [accessRow({ allowed_tools: [] }), 'plain', 'This tool is off for the key.'],
    ])('refuses (%#)', async (row, name, refusal) => {
      const { service } = setup(row);
      expect(await service.lookup('t1', 'a1', 'demo', name)).toMatchObject({ refusal });
    });

    it('finds an allowed tool, and no server for an unknown prefix', async () => {
      const { servers, service } = setup();
      expect(await service.lookup('t1', 'a1', 'demo', 'plain')).toMatchObject({
        tool: { name: 'plain' },
      });
      expect(servers.findOne).toHaveBeenCalledWith({ where: { tenant_id: 't1', slug: 'demo' } });
      servers.findOne.mockResolvedValue(null);
      expect(await service.lookup('t1', 'a1', 'x', 'plain')).toMatchObject({ server: null });
    });
  });
});
