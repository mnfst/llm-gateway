import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { randomUUID } from 'crypto';
import { Not, Repository } from 'typeorm';
import {
  GUARDRAIL_LIMITS,
  isGuardrailProviderId,
  type GuardrailConnection as GuardrailConnectionView,
  type GuardrailProviderId,
} from 'manifest-shared';
import { encrypt, getEncryptionSecret } from '../common/utils/crypto.util';
import { AgentWorkflow } from '../entities/agent-workflow.entity';
import { GuardrailConnection } from '../entities/guardrail-connection.entity';
import {
  assertApiKeyPresent,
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

export function toGuardrailConnectionView(row: GuardrailConnection): GuardrailConnectionView {
  return {
    id: row.id,
    provider: row.provider as GuardrailProviderId,
    name: row.name,
    settings: row.settings ?? {},
    has_api_key: Boolean(row.api_key_encrypted),
    created_at: isoTimestamp(row.created_at),
    updated_at: isoTimestamp(row.updated_at),
  };
}

/** The guardrails a tenant connected. Every query is scoped by tenant; the key never leaves. */
@Injectable()
export class GuardrailsService {
  constructor(
    @InjectRepository(GuardrailConnection)
    private readonly connections: Repository<GuardrailConnection>,
    @InjectRepository(AgentWorkflow)
    private readonly workflows: Repository<AgentWorkflow>,
  ) {}

  async list(tenantId: string | null): Promise<GuardrailConnectionView[]> {
    if (!tenantId) return [];
    const rows = await this.connections.find({
      where: { tenant_id: tenantId },
      order: { created_at: 'ASC' },
    });
    return rows.map(toGuardrailConnectionView);
  }

  /** `body` is a `GuardrailConnectionInput`, checked here. */
  async create(tenantId: string, body: unknown): Promise<GuardrailConnectionView> {
    const input = parseBody(body);
    const provider = input.provider;
    if (!isGuardrailProviderId(provider)) {
      throw new BadRequestException('Pick a guardrail from the catalogue');
    }
    const name = parseName(input.name);
    const settings = await parseSettings(provider, input.settings ?? {});
    const apiKey = parseApiKey(provider, input.api_key) ?? null;
    assertApiKeyPresent(provider, apiKey !== null);

    const count = await this.connections.count({ where: { tenant_id: tenantId } });
    if (count >= GUARDRAIL_LIMITS.perTenant) {
      throw new BadRequestException(
        `An account holds at most ${GUARDRAIL_LIMITS.perTenant} guardrails`,
      );
    }
    await this.assertNameFree(tenantId, name, null);

    const now = new Date().toISOString();
    const row = Object.assign(new GuardrailConnection(), {
      id: randomUUID(),
      tenant_id: tenantId,
      provider,
      name,
      settings,
      api_key_encrypted: apiKey === null ? null : encrypt(apiKey, getEncryptionSecret()),
      created_at: now,
      updated_at: now,
    });
    await this.connections.insert(row);
    return toGuardrailConnectionView(row);
  }

  /**
   * `body` is `{ name?, settings?, api_key? }`. `settings` replaces the whole
   * map; without `api_key` the stored key is kept, and an empty one removes it.
   */
  async update(tenantId: string, id: string, body: unknown): Promise<GuardrailConnectionView> {
    const input = parseBody(body);
    const row = await this.require(tenantId, id);
    const provider = row.provider;
    if (!isGuardrailProviderId(provider)) {
      throw new BadRequestException('This guardrail is no longer supported: delete it');
    }
    if (input.provider !== undefined && input.provider !== provider) {
      throw new BadRequestException('A connection keeps its guardrail: create another one');
    }
    if (input.name !== undefined) {
      const name = parseName(input.name);
      await this.assertNameFree(tenantId, name, id);
      row.name = name;
    }
    if (input.settings !== undefined) row.settings = await parseSettings(provider, input.settings);
    const apiKey = parseApiKey(provider, input.api_key);
    if (apiKey !== undefined) {
      assertApiKeyPresent(provider, apiKey !== null);
      row.api_key_encrypted = apiKey === null ? null : encrypt(apiKey, getEncryptionSecret());
    }
    row.updated_at = new Date().toISOString();
    await this.connections.update(
      { id, tenant_id: tenantId },
      {
        name: row.name,
        settings: row.settings,
        api_key_encrypted: row.api_key_encrypted,
        updated_at: row.updated_at,
      },
    );
    return toGuardrailConnectionView(row);
  }

  /** Refused while a saved workflow has a step that uses the connection. */
  async remove(tenantId: string, id: string): Promise<void> {
    const row = await this.require(tenantId, id);
    const users = await this.workflows
      .createQueryBuilder('workflow')
      .where('workflow.tenant_id = :tenantId', { tenantId })
      .andWhere('CAST(workflow.definition AS text) LIKE :needle', { needle: `%${row.id}%` })
      .getCount();
    if (users > 0) {
      throw new ConflictException(
        `"${row.name}" is used by ${users === 1 ? 'a workflow' : `${users} workflows`}: remove it from there first`,
      );
    }
    await this.connections.delete({ id: row.id, tenant_id: tenantId });
  }

  private async require(tenantId: string, id: string): Promise<GuardrailConnection> {
    const row = await this.connections.findOne({ where: { id, tenant_id: tenantId } });
    if (!row) throw new NotFoundException('Guardrail not found');
    return row;
  }

  /** One name per tenant, whatever its case. */
  private async assertNameFree(
    tenantId: string,
    name: string,
    exceptId: string | null,
  ): Promise<void> {
    const others = await this.connections.find({
      select: { id: true, name: true },
      where: { tenant_id: tenantId, ...(exceptId ? { id: Not(exceptId) } : {}) },
    });
    const wanted = name.toLowerCase();
    if (others.some((other) => other.name.toLowerCase() === wanted)) {
      throw new ConflictException(`A guardrail named "${name}" already exists`);
    }
  }
}
