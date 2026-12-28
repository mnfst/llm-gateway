import { ApiClient } from '../client';
import { CliIo, clientFromFlags, printJson } from '../context';
import { CliError } from '../errors';
import {
  parseArgs,
  parseBooleanFlag,
  requirePositional,
  requireString,
  warnRenamedFlags,
} from '../args';
import { slugifyAgentName } from '../slug';
import { assertModelsDiscovered } from './model-check';
import { resolveProviderId } from './provider';

function agentPath(agent: string, suffix: string): string {
  return `/routing/${encodeURIComponent(agent)}${suffix}`;
}

/**
 * The human front door for agent configuration — one verb, one line:
 *
 *   mnfst agent configure <name> --models <primary,fb1,fb2> --provider <p>
 *   mnfst agent configure <name> --tier test --models <primary> --provider <p>
 *   mnfst agent configure <name> --autofix true --recording false
 *
 * --models is the FULL desired chain: first entry is the route, the rest are
 * fallbacks, and stating a single model clears any existing fallbacks.
 * Without --tier the DEFAULT route changes; with --tier <name> the named
 * custom header tier is upserted (created on first use, updated after).
 *
 * Every named model is checked against the agent's discovered models before
 * anything is written; --force skips that check.
 */
export async function agentConfigure(io: CliIo, argv: string[]): Promise<void> {
  const args = parseArgs(argv, {
    strings: [
      'url',
      'models',
      'provider',
      'auth-type',
      'connection',
      'tier',
      'autofix',
      'recording',
    ],
    // C16: --key-label is the former name of --connection.
    aliases: { 'key-label': 'connection' },
    booleans: ['force'],
    maxPositionals: 1,
  });
  warnRenamedFlags(io, args);
  const agent = slugifyAgentName(requirePositional(args, 0, '<agent-name>'));

  // Validate an explicitly empty tier first, so `--tier=` reports the real
  // problem instead of the catch-all "Nothing to configure".
  if (args.strings['tier'] === '') {
    throw new CliError('missing_flag', '--tier must name a custom tier');
  }
  const wantsRoute =
    args.strings['models'] !== undefined ||
    args.strings['provider'] !== undefined ||
    args.strings['auth-type'] !== undefined ||
    args.strings['connection'] !== undefined;
  const wantsAutofix = args.strings['autofix'] !== undefined;
  const wantsRecording = args.strings['recording'] !== undefined;
  if (!wantsRoute && !wantsAutofix && !wantsRecording) {
    throw new CliError(
      'missing_flag',
      'Nothing to configure — pass --models + --provider, --autofix, and/or --recording',
    );
  }
  if (args.strings['tier'] !== undefined && !wantsRoute) {
    throw new CliError('missing_flag', '--tier needs --models and --provider');
  }

  const { client } = clientFromFlags(io, args);
  const output: Record<string, unknown> = { agent };

  if (wantsRoute) {
    const models = requireString(args, 'models')
      .split(',')
      .map((m) => m.trim())
      .filter(Boolean);
    if (models.length === 0) {
      throw new CliError('missing_flag', '--models must be a comma-separated list of model ids');
    }
    const provider = requireString(args, 'provider');
    const authType = args.strings['auth-type'] ?? 'api_key';
    const normalized = await assertModelsDiscovered(
      client,
      agent,
      models,
      Boolean(args.booleans['force']),
      provider,
      authType,
    );
    const route = {
      model: normalized[0].model,
      provider,
      authType,
      ...(args.strings['connection'] ? { providerKeyLabel: args.strings['connection'] } : {}),
    };
    const fallbacks = normalized.slice(1).map((m) => m.model);
    // --connection names a key of --provider, so it goes on every fallback of
    // that provider. Without a label a fallback runs on the provider's first
    // key, which can belong to another app. The backend drops every label when
    // one route is wrong, so a fallback of another provider is sent as its own.
    const connection = args.strings['connection'];
    const providerId = storedProviderId(provider);
    const fallbackRoutes = connection
      ? normalized.slice(1).map((m) => ({
          model: m.model,
          provider: m.provider ?? providerId,
          authType: m.authType ?? authType,
          ...((m.provider ?? providerId) === providerId ? { keyLabel: connection } : {}),
        }))
      : undefined;

    if (args.strings['tier']) {
      const tier = await upsertCustomTier(client, agent, args.strings['tier']);
      output['tier'] = tier;
      output['route'] = await client.request(
        'PUT',
        agentPath(agent, `/header-tiers/${encodeURIComponent(tier.id)}/override`),
        { body: route },
      );
      output['fallbacks'] = await setOrClearFallbacks(
        client,
        agentPath(agent, `/header-tiers/${encodeURIComponent(tier.id)}/fallbacks`),
        fallbacks,
        fallbackRoutes,
      );
    } else {
      output['route'] = await client.request('PUT', agentPath(agent, '/tiers/default'), {
        body: route,
      });
      output['fallbacks'] = await setOrClearFallbacks(
        client,
        agentPath(agent, '/tiers/default/fallbacks'),
        fallbacks,
        fallbackRoutes,
      );
    }
  }

  if (wantsAutofix) {
    const enabled = parseBooleanFlag(args.strings['autofix'] as string, 'autofix');
    output['autofix'] = await client.request('PATCH', agentPath(agent, '/autofix'), {
      body: { enabled },
    });
  }
  if (wantsRecording) {
    const enabled = parseBooleanFlag(args.strings['recording'] as string, 'recording');
    output['recording'] = await client.request('PATCH', agentPath(agent, '/recording'), {
      body: { enabled },
    });
  }

  printJson(io, output);
}

/**
 * The provider id a fallback route is matched on. The backend compares it as
 * is and drops every label when one route does not match, so an alias
 * ("google") has to become its id ("gemini"). Custom providers stay as given.
 */
function storedProviderId(provider: string): string {
  try {
    return resolveProviderId(provider);
  } catch {
    return provider;
  }
}

/** --models states the whole chain: extra entries set fallbacks, a lone entry clears them. */
async function setOrClearFallbacks(
  client: ApiClient,
  path: string,
  fallbacks: string[],
  routes?: Array<{ model: string; provider: string; authType: string; keyLabel?: string }>,
): Promise<unknown> {
  if (fallbacks.length > 0) {
    return client.request('PUT', path, {
      body: { models: fallbacks, ...(routes ? { routes } : {}) },
    });
  }
  await client.request('DELETE', path);
  return [];
}

async function upsertCustomTier(
  client: ApiClient,
  agent: string,
  name: string,
): Promise<{ id: string; name: string; created: boolean }> {
  const rows = (await client.request('GET', agentPath(agent, '/header-tiers'))) as unknown;
  const list = (Array.isArray(rows) ? rows : []).filter(
    (t): t is { id?: string; name?: string } => typeof t === 'object' && t !== null,
  );
  const needle = name.toLowerCase();
  const hit = list.find((t) => typeof t.name === 'string' && t.name.toLowerCase() === needle);
  if (hit?.id) return { id: hit.id, name: hit.name as string, created: false };

  const created = (await client.request('POST', agentPath(agent, '/header-tiers'), {
    body: {
      name,
      header_key: 'x-manifest-tier',
      header_value: name,
      badge_color: 'indigo',
    },
  })) as { id: string };
  return { id: created.id, name, created: true };
}
