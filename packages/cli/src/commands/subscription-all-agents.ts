import { ApiClient } from '../client';
import { CliIo } from '../context';
import { activeSubscriptionConnectionIds, subscriptionConnect } from './oauth-connect';

/**
 * `provider connect` without --agent is tenant-wide, but a browser sign-in is
 * tied to the agent it ran for, which alone gets the new connection. Run the
 * sign-in, then enable whatever subscription connection it added on every
 * agent, the same as an API-key connect without --agent.
 */
export async function subscriptionConnectForAllAgents(
  io: CliIo,
  client: ApiClient,
  providerId: string,
  agent: string,
  region?: string,
): Promise<void> {
  const before = activeSubscriptionConnectionIds(
    await client.request('GET', '/providers'),
    providerId,
  );
  await subscriptionConnect(io, client, providerId, agent, region);
  const after = activeSubscriptionConnectionIds(
    await client.request('GET', '/providers'),
    providerId,
  );
  const added = [...after].filter((id) => !before.has(id));
  if (added.length === 0) return;

  const result = (await client.request('GET', '/agents')) as {
    agents?: Array<{ agent_name?: unknown }>;
  } | null;
  const names = (result?.agents ?? [])
    .map((a) => a.agent_name)
    .filter((name): name is string => typeof name === 'string');
  for (const id of added) {
    for (const name of names) {
      await client.request(
        'PUT',
        `/agents/${encodeURIComponent(name)}/enabled-providers/${encodeURIComponent(id)}`,
      );
    }
  }
  io.stderr(`Enabled the new ${providerId} subscription on every agent (${names.length}).`);
}
