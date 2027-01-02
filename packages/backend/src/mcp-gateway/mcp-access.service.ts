import { BadRequestException, Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import type { AgentMcpServer } from 'manifest-shared';
import { AgentMcpServerAccess } from '../entities/agent-mcp-server.entity';
import { McpServerConnection, type StoredMcpTool } from '../entities/mcp-server.entity';
import { offeredTools, toServerDetail } from './mcp-server-view';
import { McpServersService } from './mcp-servers.service';

export interface McpAccessInput {
  enabled?: boolean;
  /** Null gives every tool, now and later. */
  allowed_tools?: string[] | null;
}

/** A server a key may use, with the tools it may call. */
export interface GrantedServer {
  server: McpServerConnection;
  tools: StoredMcpTool[];
}

/** What the gateway knows about the tool a key asked for. */
export type ToolLookup =
  | { server: McpServerConnection; tool: StoredMcpTool }
  | { server: McpServerConnection | null; refusal: string };

/**
 * Which MCP servers and tools each key may use. Everything here reads the
 * database, with no cache, so a change applies to the next call on any replica.
 */
@Injectable()
export class McpAccessService {
  constructor(
    @InjectRepository(AgentMcpServerAccess)
    private readonly access: Repository<AgentMcpServerAccess>,
    @InjectRepository(McpServerConnection)
    private readonly servers: Repository<McpServerConnection>,
    private readonly mcpServers: McpServersService,
  ) {}

  /** Every server of the tenant, as this key sees it. */
  async listForAgent(tenantId: string, agentId: string): Promise<AgentMcpServer[]> {
    const [servers, rows] = await Promise.all([
      this.mcpServers.findAll(tenantId),
      this.access.find({ where: { agent_id: agentId } }),
    ]);
    const byServer = new Map(rows.map((row) => [row.mcp_server_id, row]));
    return servers.map((server) => toAgentServer(server, byServer.get(server.id)));
  }

  /** Changes what one key may do with one server. Fields left out keep their value. */
  async set(
    tenantId: string,
    agentId: string,
    serverId: string,
    input: McpAccessInput,
  ): Promise<AgentMcpServer> {
    // Finds the server within the tenant: a key never gets another tenant's.
    const server = await this.mcpServers.find(tenantId, serverId);
    const key = { agent_id: agentId, mcp_server_id: server.id };
    if (input.allowed_tools) {
      const current = await this.access.findOne({ where: key });
      assertKnownTools(server, current, input.allowed_tools);
    }
    const changes = {
      ...(input.enabled !== undefined ? { enabled: input.enabled } : {}),
      ...(input.allowed_tools !== undefined
        ? { allowed_tools: input.allowed_tools && [...new Set(input.allowed_tools)] }
        : {}),
    };
    if (Object.keys(changes).length > 0) {
      // The first write for a server turns it on only when it says so.
      await this.access
        .createQueryBuilder()
        .insert()
        .values({ ...key, enabled: false, ...changes })
        .orUpdate(Object.keys(changes), ['agent_id', 'mcp_server_id'])
        .execute();
    }
    return toAgentServer(server, (await this.access.findOne({ where: key })) ?? undefined);
  }

  /** The servers that are on for this key, in a stable order. */
  async granted(tenantId: string, agentId: string): Promise<GrantedServer[]> {
    const rows = await this.access
      .createQueryBuilder('a')
      .innerJoinAndSelect('a.server', 's')
      .where('a.agent_id = :agentId', { agentId })
      .andWhere('a.enabled = true')
      .andWhere('s.tenant_id = :tenantId', { tenantId })
      .orderBy('s.slug', 'ASC')
      .getMany();
    return rows.map((row) => ({
      server: row.server,
      tools: offeredTools(row.server).filter((tool) => isAllowed(row, tool.name)),
    }));
  }

  async lookup(
    tenantId: string,
    agentId: string,
    slug: string,
    toolName: string,
  ): Promise<ToolLookup> {
    const server = await this.servers.findOne({ where: { tenant_id: tenantId, slug } });
    if (!server) return { server: null, refusal: 'No MCP server has this prefix.' };
    const row = await this.access.findOne({
      where: { agent_id: agentId, mcp_server_id: server.id },
    });
    if (!row?.enabled) return { server, refusal: 'This server is off for the key.' };
    const tool = offeredTools(server).find(({ name }) => name === toolName);
    if (!tool) return { server, refusal: 'This server has no such tool.' };
    if (!isAllowed(row, toolName)) return { server, refusal: 'This tool is off for the key.' };
    return { server, tool };
  }
}

function isAllowed(row: AgentMcpServerAccess, tool: string): boolean {
  return row.allowed_tools === null || row.allowed_tools.includes(tool);
}

function toAgentServer(
  server: McpServerConnection,
  row: AgentMcpServerAccess | undefined,
): AgentMcpServer {
  return {
    ...toServerDetail(server),
    enabled: row?.enabled ?? false,
    allowed_tools: row?.allowed_tools ?? null,
  };
}

/** A typo must not pass for a restriction. Names already on the list stay valid. */
function assertKnownTools(
  server: McpServerConnection,
  current: AgentMcpServerAccess | null,
  names: string[],
): void {
  const known = new Set([
    ...offeredTools(server).map(({ name }) => name),
    ...(current?.allowed_tools ?? []),
  ]);
  const unknown = names.filter((name) => !known.has(name));
  if (unknown.length > 0) {
    throw new BadRequestException(
      `"${server.name}" has no tool named ${unknown.map((name) => `"${name}"`).join(', ')}.`,
    );
  }
}
