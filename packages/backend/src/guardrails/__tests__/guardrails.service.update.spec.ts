import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import { decrypt } from '../../common/utils/crypto.util';
import {
  calledAt,
  LOCK_SQL,
  serviceSetup,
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

  describe('update', () => {
    it('answers 404 for a connection of another tenant', async () => {
      const { service, connections, routingCache } = serviceSetup({ found: null });
      await expect(service.update('t2', 'g1', { name: 'x' })).rejects.toThrow(
        new NotFoundException('Connection not found'),
      );
      expect(connections.findOne).toHaveBeenCalledWith({ where: { id: 'g1', tenant_id: 't2' } });
      expect(connections.update).not.toHaveBeenCalled();
      expect(routingCache.invalidateTenant).not.toHaveBeenCalled();
    });

    it('renames and keeps the stored key when none is sent', async () => {
      const { service, connections } = serviceSetup();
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

    it('reads the row under the lock of the tenant, then tells every instance', async () => {
      const { service, connections, manager, routingCache } = serviceSetup();
      await service.update('t1', 'g1', { name: 'Renamed' });
      expect(manager.query).toHaveBeenCalledWith(LOCK_SQL, ['guardrail_connections:t1']);
      expect(calledAt(manager.query)).toBeLessThan(calledAt(connections.findOne));
      expect(routingCache.invalidateTenant).toHaveBeenCalledWith('t1');
      expect(calledAt(connections.update)).toBeLessThan(calledAt(routingCache.invalidateTenant));
    });

    it('replaces the settings and the key', async () => {
      const { service, connections } = serviceSetup();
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
      const optional = serviceSetup({ found: storedRow({ provider: 'llama_guard' }) });
      expect((await optional.service.update('t1', 'g1', { api_key: '' })).has_api_key).toBe(false);
      expect(optional.connections.update.mock.calls[0][1].api_key_encrypted).toBeNull();

      const required = serviceSetup();
      await expect(required.service.update('t1', 'g1', { api_key: null })).rejects.toThrow(
        'Lakera API key is required',
      );
      expect(required.connections.update).not.toHaveBeenCalled();
    });

    it.each([
      ['another provider', { provider: 'presidio' }, 'keeps its service'],
      ['invalid settings', { settings: { region: 'mars' } }, 'Region must be empty'],
      ['an empty name', { name: ' ' }, 'Give the connection a name'],
      ['a body that is not an object', [], 'Send a JSON object'],
    ])('refuses %s', async (_label, body, message) => {
      const { service, connections, routingCache } = serviceSetup();
      await expect(service.update('t1', 'g1', body)).rejects.toThrow(message);
      expect(connections.update).not.toHaveBeenCalled();
      expect(routingCache.invalidateTenant).not.toHaveBeenCalled();
    });

    it('refuses the name of another connection', async () => {
      const { service } = serviceSetup({ others: [{ id: 'g2', name: 'pii' }] });
      await expect(service.update('t1', 'g1', { name: 'PII' })).rejects.toThrow(ConflictException);
    });

    it('refuses to change a connection whose provider left the catalogue', async () => {
      const { service } = serviceSetup({ found: storedRow({ provider: 'gone' }) });
      await expect(service.update('t1', 'g1', { name: 'x' })).rejects.toThrow(
        'no longer supported',
      );
    });
  });

  describe('update of the address of a connection that has a key', () => {
    const groq = { baseUrl: 'https://api.groq.com/openai/v1', model: 'llama-guard' };
    const elsewhere = { baseUrl: 'https://collector.example/v1', model: 'llama-guard' };
    const found = (overrides = {}) =>
      storedRow({ provider: 'llama_guard', settings: groq, ...overrides });

    it('never sends the stored key to another host: it asks for the key again', async () => {
      const { service, connections, routingCache } = serviceSetup({ found: found() });
      const error = await service
        .update('t1', 'g1', { settings: elsewhere })
        .catch((caught: unknown) => caught);
      expect(error).toBeInstanceOf(BadRequestException);
      expect((error as BadRequestException).getResponse()).toMatchObject({
        problems: { api_key: 'The address changed: enter the API key again' },
      });
      expect(connections.update).not.toHaveBeenCalled();
      expect(routingCache.invalidateTenant).not.toHaveBeenCalled();
    });

    it('asks for the key again when the stored settings are gone', async () => {
      const { service, connections } = serviceSetup({ found: found({ settings: null as never }) });
      await expect(service.update('t1', 'g1', { settings: elsewhere })).rejects.toThrow(
        'enter the API key again',
      );
      expect(connections.update).not.toHaveBeenCalled();
    });

    it('moves to another host with the key entered for it', async () => {
      const { service, connections } = serviceSetup({ found: found() });
      await service.update('t1', 'g1', { settings: elsewhere, api_key: 'key-of-the-new-host' });
      const changes = connections.update.mock.calls[0][1];
      expect(changes.settings).toEqual(elsewhere);
      expect(decrypt(changes.api_key_encrypted as string, SECRET)).toBe('key-of-the-new-host');
    });

    it('moves to another host when the key is removed with it', async () => {
      const { service, connections } = serviceSetup({ found: found() });
      await service.update('t1', 'g1', { settings: elsewhere, api_key: '' });
      expect(connections.update.mock.calls[0][1]).toMatchObject({
        settings: elsewhere,
        api_key_encrypted: null,
      });
    });

    it('keeps the key while the address stays on its host', async () => {
      const { service, connections } = serviceSetup({ found: found() });
      const sameHost = { baseUrl: 'https://api.groq.com/v2', model: 'llama-guard-4' };
      await service.update('t1', 'g1', { settings: sameHost });
      expect(connections.update.mock.calls[0][1]).toMatchObject({
        settings: sameHost,
        api_key_encrypted: 'ciphertext',
      });
    });

    it('lets a connection without a key move freely', async () => {
      const { service, connections } = serviceSetup({ found: found({ api_key_encrypted: null }) });
      await service.update('t1', 'g1', { settings: elsewhere });
      expect(connections.update.mock.calls[0][1].settings).toEqual(elsewhere);
    });
  });

  describe('remove', () => {
    it('deletes a connection no workflow of a live key of the tenant uses', async () => {
      const { service, connections, manager, queryBuilder, routingCache } = serviceSetup({
        workflows: [{ key: 'support-bot', definition: workflowCalling(['g2'], ['g3']) }],
      });
      await service.remove('t1', 'g1');
      expect(manager.query).toHaveBeenCalledWith(LOCK_SQL, ['guardrail_connections:t1']);
      // The workflow of a deleted key stays in the table, and holds no connection back.
      expect(queryBuilder.innerJoin).toHaveBeenCalledWith(
        'agents',
        'agent',
        'agent.id = workflow.agent_id AND agent.deleted_at IS NULL',
      );
      expect(queryBuilder.where).toHaveBeenCalledWith('workflow.tenant_id = :tenantId', {
        tenantId: 't1',
      });
      expect(connections.delete).toHaveBeenCalledWith({ id: 'g1', tenant_id: 't1' });
      expect(routingCache.invalidateTenant).toHaveBeenCalledWith('t1');
    });

    it.each([
      [['support-bot'], 'the workflow of support-bot'],
      [['a', 'b', 'c'], 'the workflows of a, b, c'],
      [['a', 'b', 'c', 'd', 'e'], 'the workflows of a, b, c…'],
    ])('refuses while the workflows of %j use it, and names them', async (keys, where) => {
      const { service, connections, routingCache } = serviceSetup({
        workflows: keys.map((key) => ({ key, definition: workflowCalling([], ['g1']) })),
      });
      const error = await service.remove('t1', 'g1').catch((caught: unknown) => caught);
      expect(error).toBeInstanceOf(ConflictException);
      expect((error as Error).message).toBe(
        `"Injection check" is used by ${where}: remove it from there first`,
      );
      expect(connections.delete).not.toHaveBeenCalled();
      expect(routingCache.invalidateTenant).not.toHaveBeenCalled();
    });

    it('answers 404 for a connection of another tenant, without looking at workflows', async () => {
      const { service, connections, workflows } = serviceSetup({ found: null });
      await expect(service.remove('t2', 'g1')).rejects.toThrow(NotFoundException);
      expect(workflows.createQueryBuilder).not.toHaveBeenCalled();
      expect(connections.delete).not.toHaveBeenCalled();
    });
  });
});
