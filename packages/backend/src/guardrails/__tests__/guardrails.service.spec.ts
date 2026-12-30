import { ConflictException } from '@nestjs/common';
import { decrypt } from '../../common/utils/crypto.util';
import { utcNow } from '../../common/utils/postgres-sql';
import type { GuardrailConnection } from '../../entities/guardrail-connection.entity';
import {
  calledAt,
  LOCK_SQL,
  serviceSetup,
  STORED_NOW,
  storedRow,
  workflowCalling,
} from './guardrails-service-test-helpers';

jest.mock('../../common/utils/url-validation', () => ({
  validatePublicUrl: jest.fn().mockResolvedValue(undefined),
}));

const SECRET = 's'.repeat(32);

describe('GuardrailsService', () => {
  const env = { ...process.env };
  beforeEach(() => {
    process.env.MANIFEST_ENCRYPTION_KEY = SECRET;
  });
  afterEach(() => {
    process.env = { ...env };
  });

  describe('list', () => {
    it('answers nothing, without a query, for an account that has no tenant', async () => {
      const { service, connections } = serviceSetup();
      expect(await service.list(null)).toEqual([]);
      expect(connections.find).not.toHaveBeenCalled();
    });

    it('answers the connections of the tenant, never with a key', async () => {
      const stored = new Date(2026, 11, 28, 10, 0, 0);
      const { service, connections } = serviceSetup({
        others: [
          storedRow({ created_at: stored as never }),
          storedRow({ id: 'g2', api_key_encrypted: null, settings: null as never }),
        ],
      });
      const list = await service.list('t1');
      expect(connections.find).toHaveBeenCalledWith({
        where: { tenant_id: 't1' },
        order: { created_at: 'ASC' },
      });
      expect(list[0]).toEqual({
        id: 'g1',
        provider: 'lakera_guard',
        name: 'Injection check',
        settings: { region: 'eu' },
        has_api_key: true,
        used_by: [],
        // The stored UTC wall clock, whatever the time zone of the server.
        created_at: '2026-12-28T10:00:00.000Z',
        updated_at: '2026-12-28T10:00:00.000Z',
      });
      expect(list[1]).toMatchObject({ id: 'g2', has_api_key: false, settings: {} });
      expect(JSON.stringify(list)).not.toContain('ciphertext');
    });

    it('names the keys whose saved workflow calls each connection', async () => {
      const { service, workflows, queryBuilder } = serviceSetup({
        others: [storedRow(), storedRow({ id: 'g2' }), storedRow({ id: 'g3' })],
        workflows: [
          { key: 'Billing bot', definition: workflowCalling(['g1', 'g1'], ['g2']) },
          { key: 'support-bot', definition: workflowCalling(['g1']) },
          { key: 'no steps yet', definition: null },
          { key: 'not a graph', definition: { nodes: 'none' } },
          { key: 'odd steps', definition: { nodes: [null, 'g3', { guardrail: { id: 3 } }] } },
        ],
      });
      const list = await service.list('t1');
      expect(list.map((connection) => connection.used_by)).toEqual([
        ['Billing bot', 'support-bot'],
        ['Billing bot'],
        [],
      ]);
      expect(workflows.createQueryBuilder).toHaveBeenCalledWith('workflow');
      // The workflow of a deleted key stays in the table: it uses nothing.
      expect(queryBuilder.innerJoin).toHaveBeenCalledWith(
        'agents',
        'agent',
        'agent.id = workflow.agent_id AND agent.deleted_at IS NULL',
      );
      expect(queryBuilder.where).toHaveBeenCalledWith('workflow.tenant_id = :tenantId', {
        tenantId: 't1',
      });
    });

    it('does not read the workflows of a tenant that has no connection', async () => {
      const { service, workflows } = serviceSetup();
      expect(await service.list('t1')).toEqual([]);
      expect(workflows.createQueryBuilder).not.toHaveBeenCalled();
    });
  });

  describe('create', () => {
    const input = {
      provider: 'lakera_guard',
      name: ' Injection check ',
      settings: { region: 'eu', unknown: 'dropped' },
      api_key: 'lk-secret',
    };

    it('stores the connection of the tenant with its key encrypted', async () => {
      const { service, connections } = serviceSetup();
      const view = await service.create('t1', input);
      const stored = connections.insert.mock.calls[0][0] as unknown as GuardrailConnection;
      expect(stored).toMatchObject({
        tenant_id: 't1',
        provider: 'lakera_guard',
        name: 'Injection check',
        settings: { region: 'eu' },
      });
      expect(stored.id).toMatch(/^[0-9a-f-]{36}$/);
      expect(stored.api_key_encrypted).not.toContain('lk-secret');
      expect(decrypt(stored.api_key_encrypted as string, SECRET)).toBe('lk-secret');
      expect(view).toEqual({
        id: stored.id,
        provider: 'lakera_guard',
        name: 'Injection check',
        settings: { region: 'eu' },
        has_api_key: true,
        used_by: [],
        // Good test: dated by the database in UTC, then read back, never from a JS date, which
        // the driver would write in the time zone of the server.
        created_at: STORED_NOW,
        updated_at: STORED_NOW,
      });
      expect(stored.created_at).toBe(utcNow);
      expect(stored.updated_at).toBe(utcNow);
      expect(connections.count).toHaveBeenCalledWith({ where: { tenant_id: 't1' } });
      expect(connections.find).toHaveBeenCalledWith({
        select: { id: true, name: true },
        where: { tenant_id: 't1' },
      });
    });

    it('checks the limit and the name under the lock of the tenant, then tells every instance', async () => {
      const { service, connections, manager, routingCache } = serviceSetup();
      await service.create('t1', input);
      expect(connections.manager.transaction).toHaveBeenCalledTimes(1);
      expect(manager.query).toHaveBeenCalledWith(LOCK_SQL, ['guardrail_connections:t1']);
      expect(calledAt(manager.query)).toBeLessThan(calledAt(connections.count));
      expect(calledAt(manager.query)).toBeLessThan(calledAt(connections.find));
      expect(routingCache.invalidateTenant).toHaveBeenCalledWith('t1');
      expect(calledAt(connections.insert)).toBeLessThan(calledAt(routingCache.invalidateTenant));
    });

    it('stores a connection without a key, and without settings in the body', async () => {
      const { service, connections } = serviceSetup();
      const view = await service.create('t1', {
        provider: 'llama_guard',
        name: 'Safety',
        settings: { baseUrl: 'https://api.groq.com/openai/v1', model: 'llama-guard' },
      });
      expect(view.has_api_key).toBe(false);
      expect(connections.insert.mock.calls[0][0].api_key_encrypted).toBeNull();
      await expect(service.create('t1', { provider: 'lakera_guard', name: 'x' })).rejects.toThrow(
        'Lakera API key is required',
      );
    });

    it.each([
      ['a body that is not an object', 'nope', 'Send a JSON object'],
      ['an unknown provider', { ...input, provider: 'acme' }, 'Pick a service'],
      ['no name', { ...input, name: '' }, 'Give the connection a name'],
      ['invalid settings', { ...input, settings: { region: 'mars' } }, 'Region must be empty'],
      ['no key when one is required', { ...input, api_key: '' }, 'Lakera API key is required'],
    ])('refuses %s, before it takes the lock', async (_label, body, message) => {
      const { service, connections, routingCache } = serviceSetup();
      await expect(service.create('t1', body)).rejects.toThrow(message);
      expect(connections.manager.transaction).not.toHaveBeenCalled();
      expect(connections.insert).not.toHaveBeenCalled();
      expect(routingCache.invalidateTenant).not.toHaveBeenCalled();
    });

    it('refuses a name another connection of the tenant has, whatever its case', async () => {
      const { service, connections, routingCache } = serviceSetup({
        others: [{ id: 'g9', name: 'INJECTION CHECK' }],
      });
      await expect(service.create('t1', input)).rejects.toThrow(ConflictException);
      expect(connections.insert).not.toHaveBeenCalled();
      // Nothing was written: no instance has anything to drop.
      expect(routingCache.invalidateTenant).not.toHaveBeenCalled();
    });

    it('stops at 50 connections per tenant', async () => {
      const { service, connections } = serviceSetup();
      connections.count.mockResolvedValue(50);
      await expect(service.create('t1', input)).rejects.toThrow('at most 50 connections');
      expect(connections.insert).not.toHaveBeenCalled();
    });
  });
});
