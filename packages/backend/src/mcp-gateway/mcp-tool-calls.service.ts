import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { v4 as uuid } from 'uuid';
import type { McpToolCallPage, McpToolCallRow, McpToolCallStatus } from 'manifest-shared';
import { IngestEventBusService } from '../common/services/ingest-event-bus.service';
import { trackPendingWork } from '../common/utils/pending-work';
import { scrubSecrets } from '../common/utils/secret-scrub';
import { Agent } from '../entities/agent.entity';
import { McpServerConnection } from '../entities/mcp-server.entity';
import { McpToolCall } from '../entities/mcp-tool-call.entity';

const DEFAULT_PAGE_SIZE = 50;
const MAX_NAME_LENGTH = 200;
const MAX_ERROR_LENGTH = 500;

export interface ToolCallRecord {
  tenantId: string;
  agentId: string;
  serverId: string | null;
  serverSlug: string;
  tool: string;
  status: McpToolCallStatus;
  error?: string;
  startedAt: number;
}

export interface ToolCallFilters {
  agent_name?: string;
  server_id?: string;
  status?: McpToolCallStatus;
  limit?: number;
  cursor?: string;
}

/** The log of tool calls. Apart from the LLM ledger, and without arguments or results. */
@Injectable()
export class McpToolCallsService {
  private readonly logger = new Logger(McpToolCallsService.name);

  constructor(
    @InjectRepository(McpToolCall)
    private readonly calls: Repository<McpToolCall>,
    private readonly eventBus: IngestEventBusService,
  ) {}

  /** Writes the call without holding its answer. A failed write is only logged. */
  record(call: ToolCallRecord): void {
    const write = this.calls
      .insert({
        id: uuid(),
        tenant_id: call.tenantId,
        agent_id: call.agentId,
        mcp_server_id: call.serverId,
        server_slug: storable(call.serverSlug, MAX_NAME_LENGTH),
        tool: storable(call.tool, MAX_NAME_LENGTH),
        status: call.status,
        error: call.error ? storable(scrubSecrets(call.error), MAX_ERROR_LENGTH) : null,
        duration_ms: Date.now() - call.startedAt,
        timestamp: new Date(call.startedAt),
      })
      .then(() => this.eventBus.emit(call.tenantId, 'mcp'))
      .catch((error: unknown) => this.logger.warn(`Failed to record an MCP tool call: ${error}`));
    void trackPendingWork(write);
  }

  async list(tenantId: string | null, filters: ToolCallFilters): Promise<McpToolCallPage> {
    if (!tenantId) return { items: [], next_cursor: null };
    const limit = filters.limit ?? DEFAULT_PAGE_SIZE;
    const qb = this.calls
      .createQueryBuilder('c')
      .innerJoin(Agent, 'a', 'a.id = c.agent_id')
      .leftJoin(McpServerConnection, 's', 's.id = c.mcp_server_id AND s.tenant_id = c.tenant_id')
      .select('c.id', 'id')
      .addSelect('c.timestamp', 'timestamp')
      .addSelect('a.name', 'agent_name')
      .addSelect('a.display_name', 'agent_display_name')
      .addSelect('c.mcp_server_id', 'mcp_server_id')
      .addSelect('s.name', 'server_name')
      .addSelect('c.server_slug', 'server_slug')
      .addSelect('c.tool', 'tool')
      .addSelect('c.status', 'status')
      .addSelect('c.error', 'error')
      .addSelect('c.duration_ms', 'duration_ms')
      .where('c.tenant_id = :tenantId', { tenantId })
      .orderBy('c.timestamp', 'DESC')
      .addOrderBy('c.id', 'DESC')
      .limit(limit + 1);
    if (filters.agent_name) {
      // A deleted key's name can be in use again: its calls are not the new key's.
      qb.andWhere('a.name = :agentName AND a.deleted_at IS NULL', {
        agentName: filters.agent_name,
      });
    }
    if (filters.server_id) {
      qb.andWhere('c.mcp_server_id = :serverId', { serverId: filters.server_id });
    }
    if (filters.status) qb.andWhere('c.status = :status', { status: filters.status });
    if (filters.cursor) {
      const { timestamp, id } = parseCursor(filters.cursor);
      qb.andWhere('(c.timestamp, c.id) < (:timestamp::timestamptz, :id)', { timestamp, id });
    }

    const rows = await qb.getRawMany<Omit<McpToolCallRow, 'timestamp'> & { timestamp: Date }>();
    const items = rows
      .slice(0, limit)
      .map((row) => ({ ...row, timestamp: row.timestamp.toISOString() }));
    const last = items[items.length - 1];
    return {
      items,
      next_cursor: rows.length > limit && last ? `${last.timestamp}|${last.id}` : null,
    };
  }
}

/** PostgreSQL text cannot hold a NUL, and the name comes from the caller. */
function storable(value: string, maxLength: number): string {
  return value.replaceAll('\0', '').slice(0, maxLength);
}

function parseCursor(cursor: string): { timestamp: string; id: string } {
  const [timestamp, id] = cursor.split('|');
  if (!id || Number.isNaN(Date.parse(timestamp))) throw new BadRequestException('Invalid cursor');
  return { timestamp: new Date(timestamp).toISOString(), id };
}
