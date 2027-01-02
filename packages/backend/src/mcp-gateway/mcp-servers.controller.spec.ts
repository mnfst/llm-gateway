import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';
import type { ResolveAgentService } from '../routing/routing-core/resolve-agent.service';
import {
  CreateMcpServerDto,
  McpToolCallsQueryDto,
  SetMcpAccessDto,
  UpdateMcpServerDto,
} from './dto/mcp-server.dto';
import type { McpAccessService } from './mcp-access.service';
import { McpServersController } from './mcp-servers.controller';
import type { McpServersService } from './mcp-servers.service';
import type { McpToolCallsService } from './mcp-tool-calls.service';

const ctx = { tenantId: 't1', userId: 'u1' };

describe('McpServersController', () => {
  const method = (name: string) => jest.fn().mockResolvedValue(name);
  const servers = {
    list: method('list'),
    create: method('create'),
    get: method('get'),
    update: method('update'),
    remove: method('remove'),
    refresh: method('refresh'),
  };
  const access = { listForAgent: method('listForAgent'), set: method('set') };
  const calls = { list: method('calls') };
  const agents = { resolve: jest.fn().mockResolvedValue({ id: 'a1', tenant_id: 't1' }) };
  const controller = new McpServersController(
    servers as unknown as McpServersService,
    access as unknown as McpAccessService,
    calls as unknown as McpToolCallsService,
    agents as unknown as ResolveAgentService,
  );

  it('passes the tenant to every service call', async () => {
    const body = { name: 'Demo', url: 'https://x.example.com' };
    expect(await controller.list(ctx)).toEqual({ servers: 'list' });
    expect(await controller.create(ctx, body)).toBe('create');
    expect(await controller.get(ctx, 's1')).toBe('get');
    expect(await controller.update(ctx, 's1', { name: 'N' })).toBe('update');
    expect(await controller.remove(ctx, 's1')).toEqual({ deleted: true });
    expect(await controller.refresh(ctx, 's1')).toBe('refresh');
    expect(await controller.listCalls(ctx, { limit: 5 })).toBe('calls');
    for (const mock of [...Object.values(servers), calls.list]) {
      expect(mock.mock.calls[0][0]).toBe('t1');
    }
  });

  it('resolves the key within the tenant', async () => {
    expect(await controller.listForAgent(ctx, 'bot')).toEqual({ servers: 'listForAgent' });
    expect(await controller.setAccess(ctx, 'bot', 's1', { enabled: true })).toBe('set');
    expect(agents.resolve).toHaveBeenCalledWith('t1', 'bot');
    expect(access.listForAgent).toHaveBeenCalledWith('t1', 'a1');
    expect(access.set).toHaveBeenCalledWith('t1', 'a1', 's1', { enabled: true });
  });
});

describe('MCP gateway DTOs', () => {
  const errors = (type: new () => object, body: object) =>
    validateSync(plainToInstance(type, body)).map(({ property }) => property);

  it('trims and checks a server', () => {
    const ok = plainToInstance(CreateMcpServerDto, { name: ' Demo ', url: ' https://x ' });
    expect(ok).toMatchObject({ name: 'Demo', url: 'https://x' });
    expect(validateSync(ok)).toEqual([]);
    expect(errors(CreateMcpServerDto, { name: ' ', url: 3, slug: 'No_Good' }).sort()).toEqual([
      'name',
      'slug',
      'url',
    ]);
    expect(errors(UpdateMcpServerDto, {})).toEqual([]);
    expect(errors(UpdateMcpServerDto, { name: null, auth_type: 'oauth' }).sort()).toEqual([
      'auth_type',
      'name',
    ]);
  });

  it('checks access and log filters', () => {
    expect(errors(SetMcpAccessDto, { enabled: true, allowed_tools: null })).toEqual([]);
    expect(errors(SetMcpAccessDto, { enabled: null, allowed_tools: [1] }).sort()).toEqual([
      'allowed_tools',
      'enabled',
    ]);
    expect(plainToInstance(McpToolCallsQueryDto, { limit: '20' }).limit).toBe(20);
    expect(errors(McpToolCallsQueryDto, { limit: '500', status: 'odd' }).sort()).toEqual([
      'limit',
      'status',
    ]);
  });
});
