import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { randomUUID } from 'crypto';
import { utcNow } from '../common/utils/postgres-sql';
import { Not, Repository, type EntityManager } from 'typeorm';
import {
  GUARDRAIL_LIMITS,
  isGuardrailProviderId,
  type GuardrailConnection as GuardrailConnectionView,
  type GuardrailProviderId,
} from 'manifest-shared';
import { encrypt, getEncryptionSecret } from '../common/utils/crypto.util';
import { AgentWorkflow } from '../entities/agent-workflow.entity';
import { GuardrailConnection } from '../entities/guardrail-connection.entity';
import { RoutingCacheService } from '../routing/routing-core/routing-cache.service';
import {
  assertApiKeyPresent,
  assertKeyFollowsAddress,
  parseApiKey,
  parseBody,
  parseName,
  parseSettings,
} from './guardrail-input';

/**
 * `timestamp` columns hold a UTC wall clock, which the driver reads back as
 * local time: shift a Date back, and pass on what is already text.
 */
function isoTimestamp(value: string | Date): string {
  if (value instanceof Date) {
    return new Date(value.getTime() - value.getTimezoneOffset() * 60_000).toISOString();
  }
  return value;
}

export function toGuardrailConnectionView(
  row: GuardrailConnection,
  usedBy: string[] = [],
): GuardrailConnectionView {
  return {
    id: row.id,
    provider: row.provider as GuardrailProviderId,
    name: row.name,
    settings: row.settings ?? {},
    has_api_key: Boolean(row.api_key_encrypted),
    used_by: usedBy,
    created_at: isoTimestamp(row.created_at),
    updated_at: isoTimestamp(row.updated_at),
  };
}

interface WorkflowOfKey {
  key: string;
  definition: unknown;
}

/** The ids of the connections the steps of a saved workflow call. */
function connectionIds(definition: unknown): string[] {
  const nodes: unknown = (definition as { nodes?: unknown } | null)?.nodes;
  if (!Array.isArray(nodes)) return [];
  return (nodes as Array<Record<string, { id?: unknown } | null> | null>).flatMap((node) =>
    [node?.guardrail?.id, node?.decision?.id].filter((id): id is string => typeof id === 'string'),
  );
}

/**
 * The connections a tenant has to guardrails and decision models. Every query
 * is scoped by tenant; the key never leaves. A write takes a lock per tenant,
 * so two of them never both pass the same check, and tells every instance to
 * drop what it kept of the tenant's connections.
 */
@Injectable()
export class GuardrailsService {
  constructor(
    @InjectRepository(GuardrailConnection)
    private readonly connections: Repository<GuardrailConnection>,
    @InjectRepository(AgentWorkflow)
    private readonly workflows: Repository<AgentWorkflow>,
    private readonly routingCache: RoutingCacheService,
  ) {}

  async list(tenantId: string | null): Promise<GuardrailConnectionView[]> {
    if (!tenantId) return [];
    const rows = await this.connections.find({
      where: { tenant_id: tenantId },
      order: { created_at: 'ASC' },
    });
    if (rows.length === 0) return [];
    const users = await this.usersByConnection(tenantId);
    return rows.map((row) => toGuardrailConnectionView(row, users.get(row.id) ?? []));
  }

  /** The live keys whose saved workflow calls each connection, by connection id. */
  private async usersByConnection(tenantId: string): Promise<Map<string, string[]>> {
    const workflows = await this.workflows
      .createQueryBuilder('workflow')
      .innerJoin('agents', 'agent', 'agent.id = workflow.agent_id AND agent.deleted_at IS NULL')
      .select('COALESCE(agent.display_name, agent.name)', 'key')
      .addSelect('workflow.definition', 'definition')
      .where('workflow.tenant_id = :tenantId', { tenantId })
      .orderBy('agent.name', 'ASC')
      .getRawMany<WorkflowOfKey>();
    const users = new Map<string, string[]>();
    for (const { key, definition } of workflows) {
      for (const id of new Set(connectionIds(definition))) {
        users.set(id, [...(users.get(id) ?? []), key]);
      }
    }
    return users;
  }

  /** Runs a write alone among the writes to the tenant's connections, then tells every instance. */
  private async write<T>(
    tenantId: string,
    work: (manager: EntityManager) => Promise<T>,
  ): Promise<T> {
    const done = await this.connections.manager.transaction(async (manager) => {
      const lock = `guardrail_connections:${tenantId}`;
      await manager.query('SELECT pg_advisory_xact_lock(hashtext($1))', [lock]);
      return work(manager);
    });
    this.routingCache.invalidateTenant(tenantId);
    return done;
  }

  /** `body` is a `GuardrailConnectionInput`, checked here. */
  async create(tenantId: string, body: unknown): Promise<GuardrailConnectionView> {
    const input = parseBody(body);
    const provider = input.provider;
    if (!isGuardrailProviderId(provider)) {
      throw new BadRequestException('Pick a service from the catalogue');
    }
    const name = parseName(input.name);
    const settings = await parseSettings(provider, input.settings ?? {});
    const apiKey = parseApiKey(provider, input.api_key) ?? null;
    assertApiKeyPresent(provider, apiKey !== null);

    const id = randomUUID();
    return this.write(tenantId, async (manager) => {
      const connections = manager.getRepository(GuardrailConnection);
      const count = await connections.count({ where: { tenant_id: tenantId } });
      if (count >= GUARDRAIL_LIMITS.perTenant) {
        throw new BadRequestException(
          `An account holds at most ${GUARDRAIL_LIMITS.perTenant} connections`,
        );
      }
      await this.assertNameFree(connections, tenantId, name, null);
      await connections.insert({
        id,
        tenant_id: tenantId,
        provider,
        name,
        settings,
        api_key_encrypted: apiKey === null ? null : encrypt(apiKey, getEncryptionSecret()),
        created_at: utcNow,
        updated_at: utcNow,
      });
      return toGuardrailConnectionView(await this.require(tenantId, id, connections));
    });
  }

  /**
   * `body` is `{ name?, settings?, api_key? }`. `settings` replaces the whole
   * map; without `api_key` the stored key is kept, and an empty one removes it.
   */
  async update(tenantId: string, id: string, body: unknown): Promise<GuardrailConnectionView> {
    const input = parseBody(body);
    return this.write(tenantId, async (manager) => {
      const connections = manager.getRepository(GuardrailConnection);
      const row = await this.require(tenantId, id, connections);
      const provider = row.provider;
      if (!isGuardrailProviderId(provider)) {
        throw new BadRequestException('This service is no longer supported: delete the connection');
      }
      if (input.provider !== undefined && input.provider !== provider) {
        throw new BadRequestException('A connection keeps its service: create another one');
      }
      if (input.name !== undefined) {
        const name = parseName(input.name);
        await this.assertNameFree(connections, tenantId, name, id);
        row.name = name;
      }
      const apiKey = parseApiKey(provider, input.api_key);
      if (input.settings !== undefined) {
        const settings = await parseSettings(provider, input.settings);
        // A stored key is not sent to another address than the one it was given for.
        if (row.api_key_encrypted && apiKey === undefined) {
          assertKeyFollowsAddress(provider, row.settings ?? {}, settings);
        }
        row.settings = settings;
      }
      if (apiKey !== undefined) {
        assertApiKeyPresent(provider, apiKey !== null);
        row.api_key_encrypted = apiKey === null ? null : encrypt(apiKey, getEncryptionSecret());
      }
      await connections.update(
        { id, tenant_id: tenantId },
        {
          name: row.name,
          settings: row.settings,
          api_key_encrypted: row.api_key_encrypted,
          updated_at: utcNow,
        },
      );
      return toGuardrailConnectionView(await this.require(tenantId, id, connections));
    });
  }

  /**
   * Refused while the saved workflow of a live key has a step that uses the
   * connection. A deleted key keeps its workflow row, which holds nothing back.
   */
  async remove(tenantId: string, id: string): Promise<void> {
    await this.write(tenantId, async (manager) => {
      const connections = manager.getRepository(GuardrailConnection);
      const row = await this.require(tenantId, id, connections);
      const users = (await this.usersByConnection(tenantId)).get(row.id) ?? [];
      if (users.length > 0) {
        const keys = users.slice(0, 3).join(', ') + (users.length > 3 ? '…' : '');
        const where = users.length === 1 ? `the workflow of ${keys}` : `the workflows of ${keys}`;
        throw new ConflictException(
          `"${row.name}" is used by ${where}: remove it from there first`,
        );
      }
      await connections.delete({ id: row.id, tenant_id: tenantId });
    });
  }

  private async require(
    tenantId: string,
    id: string,
    connections: Repository<GuardrailConnection>,
  ): Promise<GuardrailConnection> {
    const row = await connections.findOne({ where: { id, tenant_id: tenantId } });
    if (!row) throw new NotFoundException('Connection not found');
    return row;
  }

  /** One name per tenant, whatever its case. */
  private async assertNameFree(
    connections: Repository<GuardrailConnection>,
    tenantId: string,
    name: string,
    exceptId: string | null,
  ): Promise<void> {
    const others = await connections.find({
      select: { id: true, name: true },
      where: { tenant_id: tenantId, ...(exceptId ? { id: Not(exceptId) } : {}) },
    });
    const wanted = name.toLowerCase();
    if (others.some((other) => other.name.toLowerCase() === wanted)) {
      throw new ConflictException(`A connection named "${name}" already exists`);
    }
  }
}
