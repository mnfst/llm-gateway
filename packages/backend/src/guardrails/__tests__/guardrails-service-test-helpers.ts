import type { GuardrailConnection } from '../../entities/guardrail-connection.entity';
import { GuardrailsService } from '../guardrails.service';
import { connectionRow } from './guardrail-test-helpers';

export const LOCK_SQL = 'SELECT pg_advisory_xact_lock(hashtext($1))';

export function storedRow(overrides: Partial<GuardrailConnection> = {}): GuardrailConnection {
  return connectionRow({
    settings: { region: 'eu' },
    api_key_encrypted: 'ciphertext',
    ...overrides,
  });
}

/** A saved workflow whose steps call these connections: guardrails, then decision models. */
export function workflowCalling(guardrails: string[], decisions: string[] = []): unknown {
  return {
    nodes: [
      { id: 'start', type: 'start' },
      ...guardrails.map((id) => ({ type: 'guard', guardrail: { id } })),
      ...decisions.map((id) => ({ type: 'decision', decision: { id } })),
    ],
  };
}

export interface ServiceSetupOptions {
  found?: GuardrailConnection | null;
  others?: unknown[];
  /** The saved workflows of the live keys of the tenant, as the query answers them. */
  workflows?: Array<{ key: string; definition: unknown }>;
}

/** What the database puts in a column the service dates with SQL (`utcNow`). */
export const STORED_NOW = '2026-12-30T12:00:00.000Z';

/** A written row as it is read back: a value given as SQL becomes what the database computed. */
function asStored(row: object): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(row).map(([key, value]) => [
      key,
      typeof value === 'function' ? STORED_NOW : value,
    ]),
  );
}

/**
 * The service over fake repositories: a write runs its work at once, in a fake
 * transaction, and the row it wrote is the one read back after it.
 */
export function serviceSetup(options: ServiceSetupOptions = {}) {
  let current = options.found === undefined ? storedRow() : options.found;
  const queryBuilder = {
    innerJoin: jest.fn().mockReturnThis(),
    select: jest.fn().mockReturnThis(),
    addSelect: jest.fn().mockReturnThis(),
    where: jest.fn().mockReturnThis(),
    orderBy: jest.fn().mockReturnThis(),
    getRawMany: jest.fn().mockResolvedValue(options.workflows ?? []),
  };
  const manager = { query: jest.fn().mockResolvedValue([]), getRepository: jest.fn() };
  const connections = {
    find: jest.fn().mockResolvedValue(options.others ?? []),
    findOne: jest.fn(async () => current),
    count: jest.fn().mockResolvedValue(0),
    insert: jest.fn(async (row: Partial<GuardrailConnection>) => {
      current = asStored(row) as never;
    }),
    update: jest.fn(async (_where: object, patch: Partial<GuardrailConnection>) => {
      current = { ...current, ...asStored(patch) } as never;
    }),
    delete: jest.fn().mockResolvedValue(undefined),
    manager: {
      transaction: jest.fn((work: (inside: typeof manager) => Promise<unknown>) => work(manager)),
    },
  };
  manager.getRepository.mockReturnValue(connections);
  const workflows = { createQueryBuilder: jest.fn().mockReturnValue(queryBuilder) };
  const routingCache = { invalidateTenant: jest.fn() };
  const service = new GuardrailsService(
    connections as never,
    workflows as never,
    routingCache as never,
  );
  return { service, connections, manager, workflows, queryBuilder, routingCache };
}

/** The order in which a mock was first called, to compare with another. */
export const calledAt = (mock: jest.Mock): number => mock.mock.invocationCallOrder[0];
