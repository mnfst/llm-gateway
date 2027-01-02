import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, IsNull, LessThan, Repository } from 'typeorm';
import type { QueryDeepPartialEntity } from 'typeorm/query-builder/QueryPartialEntity';
import { v4 as uuid } from 'uuid';
import {
  MCP_SERVER_SLUG_MAX_LENGTH,
  mcpServerSlug,
  type McpServerAuthType,
  type McpServerDetail,
  type McpServerSummary,
} from 'manifest-shared';
import { trackPendingWork } from '../common/utils/pending-work';
import { isUniqueViolationOn } from '../common/utils/unique-violation.util';
import { McpServerConnection } from '../entities/mcp-server.entity';
import { credentialHeaders, encryptHeaders } from './mcp-credentials';
import { TOOLS_MAX_AGE_MS } from './mcp-gateway.config';
import { toServerDetail, toServerSummary } from './mcp-server-view';
import { McpUpstreamService, assertAllowedUrl } from './mcp-upstream.service';

export interface McpServerInput {
  name: string;
  url: string;
  slug?: string;
  auth_type?: McpServerAuthType;
  token?: string;
  headers?: Record<string, unknown>;
}

/** TypeORM's write types cannot describe a tool: its JSON has no fixed shape. */
type ServerFields = Partial<Omit<McpServerConnection, 'tools'>> & { tools?: null };

type Credentials = Pick<
  McpServerConnection,
  'auth_type' | 'credentials_encrypted' | 'header_names'
>;

/** The MCP servers of a tenant. The dashboard, the CLI and the MCP tools all call this. */
@Injectable()
export class McpServersService {
  private readonly logger = new Logger(McpServersService.name);

  constructor(
    @InjectRepository(McpServerConnection)
    private readonly servers: Repository<McpServerConnection>,
    private readonly upstream: McpUpstreamService,
  ) {}

  async list(tenantId: string | null): Promise<McpServerSummary[]> {
    return (await this.findAll(tenantId)).map(toServerSummary);
  }

  /** The stored rows, in the order every surface shows them. */
  async findAll(tenantId: string | null): Promise<McpServerConnection[]> {
    if (!tenantId) return [];
    return this.servers.find({
      where: { tenant_id: tenantId },
      order: { created_at: 'ASC', id: 'ASC' },
    });
  }

  async get(tenantId: string | null, id: string): Promise<McpServerDetail> {
    return toServerDetail(await this.find(tenantId, id));
  }

  /**
   * Saves the server and reads its tools. A server that does not answer is
   * saved all the same, with the reason in `last_error`.
   */
  async create(tenantId: string | null, input: McpServerInput): Promise<McpServerDetail> {
    if (!tenantId) throw new BadRequestException('Create a key before adding an MCP server.');
    await this.assertUrl(input.url);
    const server = {
      id: uuid(),
      tenant_id: tenantId,
      name: input.name,
      url: input.url,
      ...buildCredentials(input.auth_type ?? authTypeOf(input), input),
    };
    await this.insert(server, input.slug ?? (await this.freeSlug(tenantId, input.name)));
    return this.refresh(tenantId, server.id);
  }

  async update(
    tenantId: string | null,
    id: string,
    input: Partial<McpServerInput>,
  ): Promise<McpServerDetail> {
    const server = await this.find(tenantId, id);
    const changes: ServerFields = {};
    if (input.name !== undefined) changes.name = input.name;
    if (input.slug !== undefined) changes.slug = input.slug;
    if (input.url !== undefined && input.url !== server.url) {
      await this.assertUrl(input.url);
      changes.url = input.url;
      // What was read belongs to the former address.
      Object.assign(changes, { tools: null, invalid_tools: [], tools_read_at: null });
      changes.protocol_era = null;
    }
    Object.assign(changes, changedCredentials(server, input));

    if (Object.keys(changes).length > 0) {
      await this.refuseTakenSlug(input.slug, () =>
        this.servers.update({ id, tenant_id: server.tenant_id }, changes),
      );
    }
    return this.refresh(server.tenant_id, id);
  }

  async remove(tenantId: string | null, id: string): Promise<void> {
    const server = await this.find(tenantId, id);
    await this.servers.delete({ id: server.id, tenant_id: server.tenant_id });
  }

  /** Reads the tools again. Also the connection test: the answer carries `last_error`. */
  async refresh(tenantId: string | null, id: string): Promise<McpServerDetail> {
    const server = await this.find(tenantId, id);
    await this.servers.update({ id: server.id }, { refresh_attempted_at: new Date() });
    await this.readTools(server);
    return this.get(tenantId, id);
  }

  /**
   * Reads old tool lists again, without making the caller wait. The attempt is
   * claimed in the database, so one replica reads a server once an hour, and a
   * server that is down is not tried at every `tools/list`.
   */
  refreshStale(servers: McpServerConnection[]): void {
    const cutoff = new Date(Date.now() - TOOLS_MAX_AGE_MS);
    for (const server of servers) {
      if (server.refresh_attempted_at && server.refresh_attempted_at >= cutoff) continue;
      const work = this.claimAndRead(server, cutoff).catch((error: unknown) =>
        this.logger.warn(`Could not refresh the tools of MCP server ${server.id}: ${error}`),
      );
      void trackPendingWork(work);
    }
  }

  async find(tenantId: string | null, id: string): Promise<McpServerConnection> {
    const server = tenantId
      ? await this.servers.findOne({ where: { id, tenant_id: tenantId } })
      : null;
    if (!server) throw new NotFoundException('MCP server not found');
    return server;
  }

  private async claimAndRead(server: McpServerConnection, cutoff: Date): Promise<void> {
    const claimed = await this.servers.update(
      [
        { id: server.id, refresh_attempted_at: IsNull() },
        { id: server.id, refresh_attempted_at: LessThan(cutoff) },
      ],
      { refresh_attempted_at: new Date() },
    );
    if (claimed.affected) await this.readTools(server);
  }

  private async readTools(server: McpServerConnection): Promise<void> {
    let result: Partial<McpServerConnection>;
    try {
      const { tools, invalid, era } = await this.upstream.listTools(server);
      result = {
        tools,
        invalid_tools: invalid,
        protocol_era: era,
        tools_read_at: new Date(),
        last_error: null,
      };
    } catch (error) {
      // The last list that worked stays in place: a server that is down for a
      // minute must not take its tools away from every key.
      result = { last_error: error instanceof Error ? error.message : String(error) };
    }
    // Nothing is written when the address or the credentials changed meanwhile:
    // the answer is the former server's, and the edit started its own read.
    await this.servers.update(
      {
        id: server.id,
        url: server.url,
        credentials_encrypted: server.credentials_encrypted ?? IsNull(),
      },
      result as QueryDeepPartialEntity<McpServerConnection>,
    );
  }

  private async assertUrl(url: string): Promise<void> {
    let parsed: URL;
    try {
      parsed = new URL(url);
    } catch {
      throw new BadRequestException('Enter a full URL, like https://mcp.example.com/mcp.');
    }
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      throw new BadRequestException('The URL must start with https:// or http://.');
    }
    if (parsed.username || parsed.password) {
      throw new BadRequestException(
        'Put credentials in the authentication fields, not in the URL.',
      );
    }
    await assertAllowedUrl(url).catch((error: Error) => {
      throw new BadRequestException(error.message);
    });
  }

  private async insert(server: ServerFields, slug: string): Promise<void> {
    await this.refuseTakenSlug(slug, () => this.servers.insert({ ...server, slug }));
  }

  private async refuseTakenSlug(slug: string | undefined, write: () => Promise<unknown>) {
    try {
      await write();
    } catch (error) {
      if (!isUniqueViolationOn('mcp_servers', error)) throw error;
      throw new ConflictException(`Another MCP server already uses the prefix "${slug}".`);
    }
  }

  /** The slug of the name, with a number when another server has it. */
  private async freeSlug(tenantId: string, name: string): Promise<string> {
    const base = mcpServerSlug(name);
    const candidates = Array.from({ length: 50 }, (_, index) => {
      const suffix = index === 0 ? '' : `-${index + 1}`;
      return base.slice(0, MCP_SERVER_SLUG_MAX_LENGTH - suffix.length) + suffix;
    });
    const taken = await this.servers.find({
      where: { tenant_id: tenantId, slug: In(candidates) },
      select: { slug: true },
    });
    const used = new Set(taken.map(({ slug }) => slug));
    return candidates.find((slug) => !used.has(slug)) ?? base;
  }
}

/** The way to sign in that the given credentials imply, when the caller names none. */
function authTypeOf(input: Partial<McpServerInput>): McpServerAuthType {
  if (input.token !== undefined) return 'bearer';
  return input.headers !== undefined ? 'headers' : 'none';
}

function buildCredentials(
  authType: McpServerAuthType,
  input: Partial<McpServerInput>,
): Credentials {
  if (input.token !== undefined && authType !== 'bearer') {
    throw new BadRequestException('A token goes with the bearer authentication only.');
  }
  if (input.headers !== undefined && authType !== 'headers') {
    throw new BadRequestException('Headers go with the headers authentication only.');
  }
  const headers = credentialHeaders({ ...input, auth_type: authType });
  return {
    auth_type: authType,
    credentials_encrypted: encryptHeaders(headers),
    header_names: Object.keys(headers),
  };
}

/**
 * Stored credentials are kept until new ones arrive, except when the server
 * moves to another origin: they are write-only, and pointing the server
 * elsewhere would otherwise hand them to whoever runs that address.
 */
function changedCredentials(
  server: McpServerConnection,
  input: Partial<McpServerInput>,
): Partial<Credentials> {
  const given = input.token !== undefined || input.headers !== undefined;
  const authType = input.auth_type ?? (given ? authTypeOf(input) : server.auth_type);
  if (given || authType !== server.auth_type) return buildCredentials(authType, input);
  const moved = input.url !== undefined && new URL(input.url).origin !== new URL(server.url).origin;
  if (moved && server.credentials_encrypted) {
    throw new BadRequestException(
      'Enter the credentials again: Manifest does not send the stored ones to another address.',
    );
  }
  return {};
}
