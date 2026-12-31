import type { ConnectionUsage } from 'manifest-shared';
import { describe, expect, it, vi } from 'vitest';
import type { TenantProviderConfig } from '../../src/services/api/providers';
import {
  connectionProblem,
  connectionTitle,
  findConnections,
  listConnections,
  problemText,
  providerChoices,
  readConnectTarget,
  readGetTarget,
  type Connection,
} from '../../src/services/connections';
import { getProviderCatalog } from '../../src/services/api/provider-catalog';
import {
  loadProviderCatalog,
  resetProviderCatalog,
} from '../../src/services/provider-catalog-store';
import { compatibleCatalog } from '../helpers/provider-catalog';

const row = (id: string, over: object = {}) => ({
  id,
  label: 'Default',
  key_prefix: null,
  priority: 0,
  connected_at: '',
  updated_at: '2026-01-02T00:00:00.000Z',
  models_fetched_at: null,
  cached_model_count: 3,
  is_active: true,
  ...over,
});
const group = (
  provider: string,
  auth_type: TenantProviderConfig['auth_type'],
  connections: object[],
  display_name: string | null = null,
) =>
  ({
    provider,
    auth_type,
    display_name,
    connections,
    connection_count: 1,
    total_models: 1,
  }) as TenantProviderConfig;

const ALL = listConnections([
  group('openai', 'api_key', [
    row('off', { is_active: false }),
    row('work', { label: 'Work', updated_at: undefined }),
    row('default', { label: '' }),
  ]),
  group('custom:1', 'local', [row('studio')], 'LM Studio'),
  group('custom:2', 'api_key', [row('mine')], 'Mine'),
  group('gone', 'api_key', [row('gone')]),
]);
const byId = (id: string): Connection => ALL.find((connection) => connection.id === id)!;
const usage = (over: Partial<ConnectionUsage>): ConnectionUsage => ({
  connection_id: 'x',
  attempts: 1,
  succeeded: 0,
  tokens: 0,
  cost_usd: 0,
  last_used_at: '',
  last_success_at: null,
  last_refused_at: null,
  ...over,
});

describe('connections', () => {
  it('lists them by name, the ones that work first, with the logo of a local server', () => {
    expect(ALL.map((connection) => connection.id)).toEqual([
      'gone',
      'studio',
      'mine',
      'default',
      'work',
      'off',
    ]);
    expect(byId('studio')).toMatchObject({ logoId: 'lmstudio', custom: true, name: 'LM Studio' });
    expect(byId('mine').logoId).toBe('custom:2');
    expect(byId('gone').name).toBe('gone');
  });

  it('writes the label only when the name does not tell which', () => {
    expect(connectionTitle(byId('mine'), ALL)).toBe('Mine');
    expect(connectionTitle(byId('default'), ALL)).toBe('OpenAI · Default');
    expect(connectionTitle({ ...byId('mine'), label: 'Two' }, ALL)).toBe('Mine · Two');
  });

  it('says what keeps a connection from working', () => {
    const key = byId('default');
    const problem = (over: Partial<ConnectionUsage>, connection = key) =>
      connectionProblem(connection, usage(over));
    expect(connectionProblem(byId('off'), undefined)).toBe('disconnected');
    expect(connectionProblem(key, undefined)).toBeNull();
    const refused = { last_refused_at: '2026-01-03T00:00:00.000Z' };
    expect(problem(refused)).toBe('refused');
    expect(problem(refused, byId('work'))).toBe('refused');
    expect(problem({ ...refused, last_success_at: '2026-01-04T00:00:00.000Z' })).toBeNull();
    // Refused before the key was replaced.
    expect(problem({ last_refused_at: '2026-01-01T00:00:00.000Z' })).toBeNull();
    expect(problem({}, { ...key, modelCount: 0 })).toBe('no_models');

    expect(problemText('disconnected', key)).toContain('Disconnected');
    expect(problemText('no_models', key)).toContain('no model');
    expect(problemText('refused', key)).toContain('Replace it');
    expect(problemText('refused', { ...key, authType: 'subscription' })).toContain('Sign in again');
  });

  it('finds them by provider or by label', () => {
    expect(findConnections(ALL, ' ')).toEqual([]);
    expect(findConnections(ALL, 'OPENAI').map((c) => c.id)).toEqual(['default', 'work', 'off']);
    expect(findConnections(ALL, 'work').map((c) => c.id)).toEqual(['work']);
  });

  it('offers the providers of the catalog by the way they are paid, with what is connected', async () => {
    expect(providerChoices(ALL, true).get('api_key')).toEqual([]);
    await loadProviderCatalog();
    const choices = providerChoices(ALL, true);
    expect([...choices.keys()]).toEqual(['subscription', 'api_key', 'local']);
    const count = (type: 'api_key' | 'local', id: string) =>
      choices.get(type)!.find((choice) => choice.provider.id === id)?.connected;
    expect(count('api_key', 'openai')).toBe(2);
    expect(count('local', 'lmstudio')).toBe(1);
    expect(count('api_key', 'lmstudio')).toBeUndefined();
    expect(providerChoices(ALL, false).has('local')).toBe(false);
  });

  it('follows the catalog: its providers only, and no refresh where it fills the list', async () => {
    resetProviderCatalog();
    vi.mocked(getProviderCatalog).mockResolvedValueOnce(compatibleCatalog());
    await loadProviderCatalog();
    const choices = providerChoices(ALL, true);
    expect(choices.get('api_key')!.map((choice) => choice.provider.name)).toEqual(['Acme AI']);
    expect(choices.get('subscription')).toEqual([]);
    const acme = { ...byId('default'), provider: 'acme', name: 'Acme AI' };
    expect(problemText('no_models', acme)).toBe('It has no model yet.');
    expect(problemText('no_models', byId('default'))).toContain('Refresh its list');
    resetProviderCatalog();
  });

  it('reads the provider form an address names', () => {
    expect(readConnectTarget('api_key:custom:1')).toEqual({
      authType: 'api_key',
      providerId: 'custom:1',
    });
    expect(readConnectTarget('custom')).toBeNull();
    expect(readConnectTarget('free:openai')).toBeNull();
  });

  it('reads the model an address asks for, whatever its id holds', () => {
    expect(readGetTarget('api_key:openrouter:meta/llama:free')).toEqual({
      authType: 'api_key',
      providerId: 'openrouter',
      model: 'meta/llama:free',
    });
    expect(readGetTarget('api_key:openai')).toBeNull();
    expect(readGetTarget('custom')).toBeNull();
  });

  it('counts the models in use, all of them when the server does not say', () => {
    const [counted, old] = listConnections([
      group('openai', 'api_key', [
        row('a', { active_model_count: 1, new_model_count: 2 }),
        row('b'),
      ]),
    ]);
    expect([counted!.activeModelCount, counted!.newModelCount]).toEqual([1, 2]);
    expect([old!.activeModelCount, old!.newModelCount]).toEqual([3, 0]);
  });
});
