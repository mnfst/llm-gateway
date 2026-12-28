import { ConflictException, NotFoundException } from '@nestjs/common';
import { decrypt } from '../../common/utils/crypto.util';
import { GuardrailConnection } from '../../entities/guardrail-connection.entity';
import { GuardrailsService } from '../guardrails.service';

const SECRET = 's'.repeat(32);

function row(overrides: Partial<GuardrailConnection> = {}): GuardrailConnection {
  return Object.assign(new GuardrailConnection(), {
    id: 'g1',
    tenant_id: 't1',
    provider: 'lakera_guard',
    name: 'Injection check',
    settings: { region: 'eu' },
    api_key_encrypted: 'ciphertext',
    created_at: '2026-12-28T10:00:00.000Z',
    updated_at: '2026-12-28T10:00:00.000Z',
    ...overrides,
  });
}

function setup(options: { found?: GuardrailConnection | null; others?: unknown[] } = {}) {
  const queryBuilder = {
    where: jest.fn().mockReturnThis(),
    andWhere: jest.fn().mockReturnThis(),
    getCount: jest.fn().mockResolvedValue(0),
  };
  const connections = {
    find: jest.fn().mockResolvedValue(options.others ?? []),
    findOne: jest.fn().mockResolvedValue(options.found === undefined ? row() : options.found),
    count: jest.fn().mockResolvedValue(0),
    insert: jest.fn().mockResolvedValue(undefined),
    update: jest.fn().mockResolvedValue(undefined),
    delete: jest.fn().mockResolvedValue(undefined),
  };
  const workflows = { createQueryBuilder: jest.fn().mockReturnValue(queryBuilder) };
  const service = new GuardrailsService(connections as never, workflows as never);
  return { service, connections, workflows, queryBuilder };
}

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
      const { service, connections } = setup();
      expect(await service.list(null)).toEqual([]);
      expect(connections.find).not.toHaveBeenCalled();
    });

    it('answers the connections of the tenant, never with a key', async () => {
      const stored = new Date(2026, 11, 28, 10, 0, 0);
      const { service, connections } = setup({
        others: [
          row({ created_at: stored as never }),
          row({ id: 'g2', api_key_encrypted: null, settings: null as never }),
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
        // The stored UTC wall clock, whatever the time zone of the server.
        created_at: '2026-12-28T10:00:00.000Z',
        updated_at: '2026-12-28T10:00:00.000Z',
      });
      expect(list[1]).toMatchObject({ id: 'g2', has_api_key: false, settings: {} });
      expect(JSON.stringify(list)).not.toContain('ciphertext');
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
      const { service, connections } = setup();
      const view = await service.create('t1', input);
      const stored = connections.insert.mock.calls[0][0] as GuardrailConnection;
      expect(stored).toBeInstanceOf(GuardrailConnection);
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
        created_at: stored.created_at,
        updated_at: stored.created_at,
      });
      expect(connections.count).toHaveBeenCalledWith({ where: { tenant_id: 't1' } });
      expect(connections.find).toHaveBeenCalledWith({
        select: { id: true, name: true },
        where: { tenant_id: 't1' },
      });
    });

    it('stores a connection without a key, and without settings in the body', async () => {
      const { service, connections } = setup();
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
      ['an unknown provider', { ...input, provider: 'acme' }, 'Pick a guardrail'],
      ['no name', { ...input, name: '' }, 'Give the guardrail a name'],
      ['invalid settings', { ...input, settings: { region: 'mars' } }, 'Region must be empty'],
      ['no key when one is required', { ...input, api_key: '' }, 'Lakera API key is required'],
    ])('refuses %s', async (_label, body, message) => {
      const { service, connections } = setup();
      await expect(service.create('t1', body)).rejects.toThrow(message);
      expect(connections.insert).not.toHaveBeenCalled();
    });

    it('refuses a name another connection of the tenant has, whatever its case', async () => {
      const { service, connections } = setup({ others: [{ id: 'g9', name: 'INJECTION CHECK' }] });
      await expect(service.create('t1', input)).rejects.toThrow(ConflictException);
      expect(connections.insert).not.toHaveBeenCalled();
    });

    it('stops at 50 connections per tenant', async () => {
      const { service, connections } = setup();
      connections.count.mockResolvedValue(50);
      await expect(service.create('t1', input)).rejects.toThrow('at most 50 guardrails');
      expect(connections.insert).not.toHaveBeenCalled();
    });
  });

  describe('update', () => {
    it('answers 404 for a connection of another tenant', async () => {
      const { service, connections } = setup({ found: null });
      await expect(service.update('t2', 'g1', { name: 'x' })).rejects.toThrow(NotFoundException);
      expect(connections.findOne).toHaveBeenCalledWith({ where: { id: 'g1', tenant_id: 't2' } });
      expect(connections.update).not.toHaveBeenCalled();
    });

    it('renames and keeps the stored key when none is sent', async () => {
      const { service, connections } = setup();
      const view = await service.update('t1', 'g1', {
        name: ' Renamed ',
        provider: 'lakera_guard',
      });
      expect(view).toMatchObject({
        name: 'Renamed',
        has_api_key: true,
        settings: { region: 'eu' },
      });
      expect(view.updated_at).not.toBe('2026-12-28T10:00:00.000Z');
      expect(view.created_at).toBe('2026-12-28T10:00:00.000Z');
      const [where, changes] = connections.update.mock.calls[0];
      expect(where).toEqual({ id: 'g1', tenant_id: 't1' });
      expect(changes).toMatchObject({ name: 'Renamed', api_key_encrypted: 'ciphertext' });
      // Its own name is not a duplicate.
      expect(connections.find.mock.calls[0][0].where).toMatchObject({ tenant_id: 't1' });
      expect(connections.find.mock.calls[0][0].where.id).toBeDefined();
    });

    it('replaces the settings and the key', async () => {
      const { service, connections } = setup();
      const view = await service.update('t1', 'g1', {
        settings: { projectId: 'project-1' },
        api_key: 'lk-new',
      });
      expect(view.settings).toEqual({ projectId: 'project-1' });
      const changes = connections.update.mock.calls[0][1];
      expect(decrypt(changes.api_key_encrypted as string, SECRET)).toBe('lk-new');
      expect(connections.find).not.toHaveBeenCalled();
    });

    it('removes the key of a provider that works without one, not of one that needs it', async () => {
      const optional = setup({ found: row({ provider: 'llama_guard' }) });
      expect((await optional.service.update('t1', 'g1', { api_key: '' })).has_api_key).toBe(false);
      expect(optional.connections.update.mock.calls[0][1].api_key_encrypted).toBeNull();

      const required = setup();
      await expect(required.service.update('t1', 'g1', { api_key: null })).rejects.toThrow(
        'Lakera API key is required',
      );
      expect(required.connections.update).not.toHaveBeenCalled();
    });

    it.each([
      ['another provider', { provider: 'presidio' }, 'keeps its guardrail'],
      ['invalid settings', { settings: { region: 'mars' } }, 'Region must be empty'],
      ['an empty name', { name: ' ' }, 'Give the guardrail a name'],
      ['a body that is not an object', [], 'Send a JSON object'],
    ])('refuses %s', async (_label, body, message) => {
      const { service, connections } = setup();
      await expect(service.update('t1', 'g1', body)).rejects.toThrow(message);
      expect(connections.update).not.toHaveBeenCalled();
    });

    it('refuses the name of another connection', async () => {
      const { service } = setup({ others: [{ id: 'g2', name: 'pii' }] });
      await expect(service.update('t1', 'g1', { name: 'PII' })).rejects.toThrow(ConflictException);
    });

    it('refuses to change a connection whose provider left the catalogue', async () => {
      const { service } = setup({ found: row({ provider: 'gone' }) });
      await expect(service.update('t1', 'g1', { name: 'x' })).rejects.toThrow(
        'no longer supported',
      );
    });
  });

  describe('remove', () => {
    it('deletes a connection no workflow of the tenant uses', async () => {
      const { service, connections, workflows, queryBuilder } = setup();
      await service.remove('t1', 'g1');
      expect(workflows.createQueryBuilder).toHaveBeenCalledWith('workflow');
      expect(queryBuilder.where).toHaveBeenCalledWith('workflow.tenant_id = :tenantId', {
        tenantId: 't1',
      });
      expect(queryBuilder.andWhere).toHaveBeenCalledWith(
        'CAST(workflow.definition AS text) LIKE :needle',
        { needle: '%g1%' },
      );
      expect(connections.delete).toHaveBeenCalledWith({ id: 'g1', tenant_id: 't1' });
    });

    it.each([
      [1, 'used by a workflow'],
      [3, 'used by 3 workflows'],
    ])('refuses while %i workflow(s) use it', async (count, message) => {
      const { service, connections, queryBuilder } = setup();
      queryBuilder.getCount.mockResolvedValue(count);
      const error = await service.remove('t1', 'g1').catch((caught: unknown) => caught);
      expect(error).toBeInstanceOf(ConflictException);
      expect((error as Error).message).toContain(message);
      expect(connections.delete).not.toHaveBeenCalled();
    });

    it('answers 404 for a connection of another tenant, without looking at workflows', async () => {
      const { service, connections, workflows } = setup({ found: null });
      await expect(service.remove('t2', 'g1')).rejects.toThrow(NotFoundException);
      expect(workflows.createQueryBuilder).not.toHaveBeenCalled();
      expect(connections.delete).not.toHaveBeenCalled();
    });
  });
});
