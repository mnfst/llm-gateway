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
  for (const id of added) {
    try {
      await client.request(
        'POST',
        `/providers/connections/${encodeURIComponent(id)}/enable-all-agents`,
      );
      io.stderr(`Enabled the new ${providerId} subscription on every agent.`);
    } catch {
      io.stderr(
        `Signed in, but could not enable connection ${id} on every agent. Run mnfst agent provider enable <agent> ${providerId} --auth-type subscription for each agent.`,
      );
    }
  }
}
