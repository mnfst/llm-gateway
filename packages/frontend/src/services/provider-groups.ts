import type { AuthType, ConnectionUsage } from 'manifest-shared';
import { formatNumber } from './formatters.js';
import {
  connectionProblem,
  type Connection,
  type ConnectionProblem,
  type ProviderChoice,
} from './connections.js';
import { getProvider } from './provider-utils.js';
import { usageSummary } from './store-view.js';

/** One provider of the account, with every way the account is connected to it. */
export interface ProviderGroup {
  provider: string;
  name: string;
  logoId: string;
  connections: Connection[];
}

/** The account's connections by provider, by name. A provider's connections keep their order. */
export function groupByProvider(connections: readonly Connection[]): ProviderGroup[] {
  const groups = new Map<string, ProviderGroup>();
  for (const connection of connections) {
    const group = groups.get(connection.provider) ?? {
      provider: connection.provider,
      name: connection.name,
      logoId: connection.logoId,
      connections: [],
    };
    group.connections.push(connection);
    groups.set(connection.provider, group);
  }
  return [...groups.values()].sort((a, b) => a.name.localeCompare(b.name));
}

const PROBLEM_LABELS: Record<ConnectionProblem, string> = {
  disconnected: 'Disconnected',
  refused: 'Refused',
  no_models: 'No model',
};

/** The state of a connection in one or two words; `problem` is null when it works. */
export function connectionState(
  connection: Connection,
  usage: ConnectionUsage | undefined,
): { problem: ConnectionProblem | null; label: string } {
  const problem = connectionProblem(connection, usage);
  return { problem, label: problem ? PROBLEM_LABELS[problem] : 'Connected' };
}

/** "12 of 40 models on": how many of its models the account uses. */
export function modelsOn(connection: Connection): string {
  const { modelCount, activeModelCount } = connection;
  if (modelCount === 0) return 'No model';
  const all = modelCount === 1 ? '1 model' : `${modelCount} models`;
  return activeModelCount === modelCount ? `${all} on` : `${activeModelCount} of ${all} on`;
}

/** What a connection served over 30 days: dollars for a key, tokens otherwise. */
export function spentText(usage: ConnectionUsage | undefined, loading: boolean): string {
  if (loading) return 'Reading…';
  if (!usage) return 'No request';
  return usage.auth_type === 'api_key'
    ? usageSummary([usage])
    : `${formatNumber(usage.tokens)} tokens`;
}

/** How one connection is paid, in the singular: a line names one. */
export const PAID_BY: Record<AuthType, string> = {
  subscription: 'Subscription',
  api_key: 'Pay per use',
  local: 'Local',
};

/** A subscription renewed by signing in, not by pasting a token. */
export function signsIn(connection: Connection): boolean {
  const mode = getProvider(connection.provider)?.subscriptionAuthMode;
  return connection.authType === 'subscription' && !!mode && mode !== 'token';
}

/** What gives a connection a new credential: its name, and the panel view that does it. */
export function repairAction(connection: Connection): { label: string; kind: string; id: string } {
  const form = { kind: 'connect', id: `${connection.authType}:${connection.provider}` };
  if (connection.custom) return { label: 'Edit', ...form };
  if (!connection.active) return { label: 'Reconnect', ...form };
  if (connection.authType === 'local') return { label: 'Edit', ...form };
  return {
    label: signsIn(connection) ? 'Sign in again' : 'Replace key',
    kind: 'key',
    id: connection.id,
  };
}

const ADD_LABELS: Partial<Record<AuthType, string>> = {
  api_key: 'Add a key',
  subscription: 'Add a subscription',
};

/** The ways the account can connect once more to a provider it has: a key, a subscription. */
export function addWays(
  group: ProviderGroup,
  choices: ReadonlyMap<AuthType, readonly ProviderChoice[]>,
): { authType: AuthType; label: string }[] {
  return [...choices].flatMap(([authType, offered]) => {
    const label = ADD_LABELS[authType];
    return label && offered.some((choice) => choice.provider.id === group.provider)
      ? [{ authType, label }]
      : [];
  });
}
