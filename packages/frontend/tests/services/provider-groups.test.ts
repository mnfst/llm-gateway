import type { AuthType, ConnectionUsage } from 'manifest-shared';
import { describe, expect, it } from 'vitest';
import type { Connection, ProviderChoice } from '../../src/services/connections';
import {
  addWays,
  connectionState,
  groupByProvider,
  modelsOn,
  PAID_BY,
  repairAction,
  signsIn,
  spentText,
} from '../../src/services/provider-groups';
import type { ProviderDef } from '../../src/services/providers';

const connection = (over: Partial<Connection> = {}): Connection => ({
  id: 'c1',
  provider: 'openai',
  name: 'OpenAI',
  label: 'Default',
  authType: 'api_key',
  logoId: 'openai',
  custom: false,
  active: true,
  modelCount: 40,
  activeModelCount: 40,
  newModelCount: 0,
  modelsFetchedAt: null,
  updatedAt: null,
  ...over,
});
const usage = (over: Partial<ConnectionUsage> = {}): ConnectionUsage => ({
  connection_id: 'c1',
  auth_type: 'api_key',
  attempts: 3,
  succeeded: 3,
  tokens: 1200,
  cost_usd: 4.5,
  last_used_at: '2026-01-02T00:00:00.000Z',
  last_success_at: '2026-01-02T00:00:00.000Z',
  last_refused_at: null,
  ...over,
});
const def = (id: string, name: string) => ({ id, name }) as ProviderDef;
const choices = (entries: [AuthType, ProviderDef[]][]): Map<AuthType, ProviderChoice[]> =>
  new Map(
    entries.map(([authType, defs]) => [
      authType,
      defs.map((provider) => ({ provider, authType, connected: 0 })),
    ]),
  );

describe('provider groups', () => {
  it('groups the connections of one provider, providers by name', () => {
    const groups = groupByProvider([
      connection({ id: 'c1' }),
      connection({ id: 'a1', provider: 'anthropic', name: 'Anthropic', logoId: 'anthropic' }),
      connection({ id: 'c2', label: 'Work', authType: 'subscription' }),
    ]);
    expect(groups.map((group) => [group.name, group.connections.map((c) => c.id)])).toEqual([
      ['Anthropic', ['a1']],
      ['OpenAI', ['c1', 'c2']],
    ]);
    expect(groups[1]).toMatchObject({ provider: 'openai', logoId: 'openai' });
  });

  it('says the state of a connection in one or two words', () => {
    expect(connectionState(connection(), usage())).toEqual({ problem: null, label: 'Connected' });
    expect(connectionState(connection({ active: false }), undefined)).toEqual({
      problem: 'disconnected',
      label: 'Disconnected',
    });
    expect(
      connectionState(connection(), usage({ last_refused_at: '2026-01-03T00:00:00.000Z' })).label,
    ).toBe('Refused');
    expect(connectionState(connection({ modelCount: 0 }), undefined).label).toBe('No model');
  });

  it('counts the models the account uses on a connection', () => {
    expect(modelsOn(connection())).toBe('40 models on');
    expect(modelsOn(connection({ activeModelCount: 12 }))).toBe('12 of 40 models on');
    expect(modelsOn(connection({ modelCount: 1, activeModelCount: 1 }))).toBe('1 model on');
    expect(modelsOn(connection({ modelCount: 0, activeModelCount: 0 }))).toBe('No model');
  });

  it('gives dollars for a key and tokens for the rest', () => {
    expect(spentText(undefined, true)).toBe('Reading…');
    expect(spentText(undefined, false)).toBe('No request');
    expect(spentText(usage(), false)).toBe('$4.50');
    expect(spentText(usage({ auth_type: 'subscription', cost_usd: null }), false)).toBe(
      '1.2k tokens',
    );
  });

  it('names one way to pay in the singular', () => {
    expect(PAID_BY).toEqual({
      subscription: 'Subscription',
      api_key: 'Pay per use',
      local: 'Local',
    });
  });

  it('knows which subscriptions sign in', () => {
    expect(signsIn(connection({ authType: 'subscription' }))).toBe(true);
    expect(signsIn(connection())).toBe(false);
    expect(signsIn(connection({ provider: 'custom:1', authType: 'subscription' }))).toBe(false);
  });

  it('picks what gives a connection a new credential', () => {
    expect(repairAction(connection())).toEqual({ label: 'Replace key', kind: 'key', id: 'c1' });
    expect(repairAction(connection({ authType: 'subscription' }))).toEqual({
      label: 'Sign in again',
      kind: 'key',
      id: 'c1',
    });
    expect(repairAction(connection({ active: false }))).toEqual({
      label: 'Reconnect',
      kind: 'connect',
      id: 'api_key:openai',
    });
    expect(repairAction(connection({ custom: true, provider: 'custom:1' }))).toEqual({
      label: 'Edit',
      kind: 'connect',
      id: 'api_key:custom:1',
    });
    expect(repairAction(connection({ authType: 'local', provider: 'ollama' }))).toEqual({
      label: 'Edit',
      kind: 'connect',
      id: 'local:ollama',
    });
  });

  it('offers one more key or subscription where the provider has that way', () => {
    const [group] = groupByProvider([connection()]);
    const offered = choices([
      ['subscription', [def('openai', 'OpenAI')]],
      ['api_key', [def('openai', 'OpenAI'), def('groq', 'Groq')]],
      ['local', [def('openai', 'OpenAI')]],
    ]);
    expect(addWays(group!, offered)).toEqual([
      { authType: 'subscription', label: 'Add a subscription' },
      { authType: 'api_key', label: 'Add a key' },
    ]);
    expect(addWays(group!, choices([['api_key', [def('groq', 'Groq')]]]))).toEqual([]);
  });
});
