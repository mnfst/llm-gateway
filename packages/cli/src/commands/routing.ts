import { CliIo, clientFromFlags, printJson } from '../context';
import { slugifyAgentName } from '../slug';
import { CliError } from '../errors';
import { parseArgs, parseBooleanFlag, requirePositional, requireString, requireYes } from '../args';
import { ApiClient } from '../client';
import { assertModelsDiscovered } from './model-check';

const URL_ONLY = { strings: ['url'] } as const;

/**
 * The CLI exposes only the routing surfaces Manifest keeps long-term:
 * the DEFAULT route (one model + fallbacks) and CUSTOM header-triggered
 * tiers. The deprecated complexity tiers (simple/standard/complex/reasoning)
 * are deliberately absent.
 *
 * A custom tier is a branch of the key's routing workflow (`mnfst workflow`).
 * The same header-tier API keeps a saved workflow in step: creating a tier
 * adds its branch (409 when it cannot be placed, passed through as is) and
 * deleting one removes it. A key without a saved workflow is served as before.
 */

function agentPath(agent: string, suffix: string): string {
  return `/routing/${encodeURIComponent(agent)}${suffix}`;
}

function parseModelsList(raw: string): string[] {
  const models = raw
    .split(',')
    .map((m) => m.trim())
    .filter(Boolean);
  if (models.length === 0) {
    throw new CliError('missing_flag', '--fallbacks must be a comma-separated list of model ids');
  }
  return models;
}

interface TierAssignmentRow {
  tier?: string;
  override_route?: unknown;
  fallback_routes?: unknown;
}

interface HeaderTierListRow {
  name?: string;
  header_key?: string;
  header_value?: string;
  enabled?: boolean;
  override_route?: unknown;
  fallback_routes?: unknown;
}

/**
 * The composite readback for everything `agent configure` writes: default
 * route + fallbacks, custom tiers with their triggers and routes, and the
 * autofix/recording toggles. (The backend's /status endpoint only reports the
 * deprecated complexity-routing flag, so this composes the real config.)
 */
export async function routingStatus(io: CliIo, argv: string[]): Promise<void> {
  const args = parseArgs(argv, { ...URL_ONLY, maxPositionals: 1 });
  const agent = slugifyAgentName(requirePositional(args, 0, '<agent-name>'));
  const { client } = clientFromFlags(io, args);

  const [tiers, customTiers, autofix, recording] = await Promise.all([
    client.request('GET', agentPath(agent, '/tiers')),
    client.request('GET', agentPath(agent, '/header-tiers')),
    client.request('GET', agentPath(agent, '/autofix')),
    client.request('GET', agentPath(agent, '/recording')),
  ]);

  const defaultTier = (Array.isArray(tiers) ? tiers : [])
    .filter((t): t is TierAssignmentRow => typeof t === 'object' && t !== null)
    .find((t) => t.tier === 'default');

  const custom = (Array.isArray(customTiers) ? customTiers : [])
    .filter((t): t is HeaderTierListRow => typeof t === 'object' && t !== null)
    .map((t) => ({
      name: t.name,
      trigger: `${t.header_key}: ${t.header_value}`,
      enabled: t.enabled,
      route: t.override_route ?? null,
      fallbacks: t.fallback_routes ?? [],
    }));

  printJson(io, {
    agent,
    default: {
      route: defaultTier?.override_route ?? null,
      fallbacks: defaultTier?.fallback_routes ?? [],
    },
    custom_tiers: custom,
    autofix: (autofix as { enabled?: boolean } | null)?.enabled ?? null,
    recording: (recording as { enabled?: boolean } | null)?.enabled ?? null,
  });
}

export async function routingFallbacksGet(io: CliIo, argv: string[]): Promise<void> {
  const args = parseArgs(argv, { ...URL_ONLY, maxPositionals: 1 });
  const agent = slugifyAgentName(requirePositional(args, 0, '<agent-name>'));
  const { client } = clientFromFlags(io, args);
  printJson(io, await client.request('GET', agentPath(agent, '/tiers/default/fallbacks')));
}

export async function routingFallbacksClear(io: CliIo, argv: string[]): Promise<void> {
  const args = parseArgs(argv, { strings: ['url'], booleans: ['yes'], maxPositionals: 1 });
  const agent = slugifyAgentName(requirePositional(args, 0, '<agent-name>'));
  requireYes(args, `clear the default-route fallbacks of "${agent}"`);
  const { client } = clientFromFlags(io, args);
  printJson(io, await client.request('DELETE', agentPath(agent, '/tiers/default/fallbacks')));
}

interface HeaderTierRow {
  id?: string;
  name?: string;
}

async function findCustomTier(
  client: ApiClient,
  agent: string,
  nameOrId: string,
): Promise<{ id: string; name: string }> {
  const rows = (await client.request('GET', agentPath(agent, '/header-tiers'))) as unknown;
  const list = (Array.isArray(rows) ? rows : []).filter(
    (t): t is HeaderTierRow => typeof t === 'object' && t !== null,
  );
  const needle = nameOrId.toLowerCase();
  const hit = list.find(
    (t) => t.id === nameOrId || (typeof t.name === 'string' && t.name.toLowerCase() === needle),
  );
  if (!hit?.id) {
    throw new CliError(
      'not_found',
      `No custom tier "${nameOrId}" on agent "${agent}"`,
      'See mnfst routing custom list',
      404,
    );
  }
  return { id: hit.id, name: typeof hit.name === 'string' ? hit.name : hit.id };
}

export const routingCustom = {
  list: async (io: CliIo, argv: string[]): Promise<void> => {
    const args = parseArgs(argv, { ...URL_ONLY, maxPositionals: 1 });
    const agent = slugifyAgentName(requirePositional(args, 0, '<agent-name>'));
    const { client } = clientFromFlags(io, args);
    printJson(io, await client.request('GET', agentPath(agent, '/header-tiers')));
  },

  /**
   * Create a custom tier and route it in one command. The tier triggers on
   * `<header-key>: <header-value>` (defaults: x-manifest-tier: <name>), so a
   * caller opts in per request with a single header. On a key with a saved
   * workflow the server adds the branch that checks that header.
   *
   * Models are validated against the agent's discovered set — the same gate
   * `agent configure` applies, so the two ways of writing a route cannot
   * disagree — and the check runs BEFORE the tier is created so a typo does
   * not leave an unrouted tier behind. --force skips it.
   */
  create: async (io: CliIo, argv: string[]): Promise<void> => {
    const args = parseArgs(argv, {
      strings: [
        'url',
        'name',
        'model',
        'provider',
        'auth-type',
        'fallbacks',
        'header-key',
        'header-value',
      ],
      booleans: ['force'],
      maxPositionals: 1,
    });
    const agent = slugifyAgentName(requirePositional(args, 0, '<agent-name>'));
    const name = requireString(args, 'name');
    const model = requireString(args, 'model');
    const provider = requireString(args, 'provider');
    const fallbackModels = args.strings['fallbacks']
      ? parseModelsList(args.strings['fallbacks'])
      : [];
    const { client } = clientFromFlags(io, args);
    const normalized = await assertModelsDiscovered(
      client,
      agent,
      [model, ...fallbackModels],
      Boolean(args.booleans['force']),
      provider,
      args.strings['auth-type'] ?? 'api_key',
    );
    const routeModel = normalized[0].model;
    const normalizedFallbacks = normalized.slice(1).map((m) => m.model);

    const tier = (await client.request('POST', agentPath(agent, '/header-tiers'), {
      body: {
        name,
        header_key: args.strings['header-key'] ?? 'x-manifest-tier',
        header_value: args.strings['header-value'] ?? name,
        badge_color: 'indigo',
      },
    })) as { id: string };

    const route = { model: routeModel, provider, authType: args.strings['auth-type'] ?? 'api_key' };
    let routeResult: unknown;
    let fallbacks: unknown;
    try {
      routeResult = await client.request(
        'PUT',
        agentPath(agent, `/header-tiers/${encodeURIComponent(tier.id)}/override`),
        { body: route },
      );
      if (normalizedFallbacks.length > 0) {
        fallbacks = await client.request(
          'PUT',
          agentPath(agent, `/header-tiers/${encodeURIComponent(tier.id)}/fallbacks`),
          { body: { models: normalizedFallbacks } },
        );
      }
    } catch (error) {
      // Roll back the tier so a failed route-write does not leave an enabled,
      // unrouted tier behind. Best-effort: surface the original error.
      await client
        .request('DELETE', agentPath(agent, `/header-tiers/${encodeURIComponent(tier.id)}`))
        .catch(() => undefined);
      throw error;
    }
    printJson(io, {
      agent,
      tier,
      route: routeResult,
      ...(fallbacks !== undefined ? { fallbacks } : {}),
    });
  },

  delete: async (io: CliIo, argv: string[]): Promise<void> => {
    const args = parseArgs(argv, { strings: ['url'], booleans: ['yes'], maxPositionals: 2 });
    const agent = slugifyAgentName(requirePositional(args, 0, '<agent-name>'));
    const nameOrId = requirePositional(args, 1, '<tier-name-or-id>');
    const { client } = clientFromFlags(io, args);
    const tier = await findCustomTier(client, agent, nameOrId);
    requireYes(args, `delete custom tier "${tier.name}" of "${agent}"`);
    printJson(
      io,
      await client.request(
        'DELETE',
        agentPath(agent, `/header-tiers/${encodeURIComponent(tier.id)}`),
      ),
    );
  },
};

function toggleCommand(feature: 'autofix' | 'recording') {
  return {
    get: async (io: CliIo, argv: string[]): Promise<void> => {
      const args = parseArgs(argv, { ...URL_ONLY, maxPositionals: 1 });
      const agent = slugifyAgentName(requirePositional(args, 0, '<agent-name>'));
      const { client } = clientFromFlags(io, args);
      printJson(io, await client.request('GET', agentPath(agent, `/${feature}`)));
    },
    set: async (io: CliIo, argv: string[]): Promise<void> => {
      const args = parseArgs(argv, { strings: ['url', 'enabled'], maxPositionals: 1 });
      const agent = slugifyAgentName(requirePositional(args, 0, '<agent-name>'));
      const enabled = parseBooleanFlag(requireString(args, 'enabled'), 'enabled');
      const { client } = clientFromFlags(io, args);
      printJson(
        io,
        await client.request('PATCH', agentPath(agent, `/${feature}`), { body: { enabled } }),
      );
    },
  };
}

export const routingAutofix = toggleCommand('autofix');
export const routingRecording = toggleCommand('recording');

function tierParamsPath(agent: string, tier: string | undefined): string {
  return agentPath(agent, `/tiers/${encodeURIComponent(tier ?? 'default')}/model-params`);
}

/** `path=value`: the value is JSON when it parses (numbers, booleans, objects), else a string. */
function parseParamAssignment(raw: string): [string, unknown] {
  const eq = raw.indexOf('=');
  if (eq <= 0) {
    throw new CliError(
      'invalid_flag',
      `--set expects <path>=<value>, got "${raw}"`,
      'Example: --set reasoning.effort=high',
    );
  }
  const text = raw.slice(eq + 1);
  let value: unknown = text;
  try {
    value = JSON.parse(text);
  } catch {
    // Not JSON: keep the literal string (e.g. `high`).
  }
  return [raw.slice(0, eq), value];
}

/**
 * Model params of one routed model, addressed as tier + model: `--tier` is
 * `default` (the default) or a custom tier's name, `--model` defaults to the
 * tier's primary and may name one of its fallbacks. Saved params override the
 * values the calling app sends, on requests Manifest routes (`model: "auto"`
 * or a matching custom-tier header); a request naming a model skips them.
 */
export const routingParams = {
  get: async (io: CliIo, argv: string[]): Promise<void> => {
    const args = parseArgs(argv, { strings: ['url', 'tier', 'model'], maxPositionals: 1 });
    const agent = slugifyAgentName(requirePositional(args, 0, '<agent-name>'));
    const { client } = clientFromFlags(io, args);
    printJson(
      io,
      await client.request('GET', tierParamsPath(agent, args.strings['tier']), {
        query: { model: args.strings['model'] },
      }),
    );
  },
  set: async (io: CliIo, argv: string[]): Promise<void> => {
    const args = parseArgs(argv, {
      strings: ['url', 'tier', 'model'],
      repeatables: ['set', 'unset'],
      maxPositionals: 1,
    });
    const agent = slugifyAgentName(requirePositional(args, 0, '<agent-name>'));
    const assignments = (args.lists['set'] ?? []).map(parseParamAssignment);
    const unset = args.lists['unset'] ?? [];
    if (assignments.length === 0 && unset.length === 0) {
      throw new CliError(
        'missing_flag',
        'Pass at least one --set <path>=<value> or --unset <path>',
        `Run mnfst routing params get ${agent} to list the available params`,
      );
    }
    const { client } = clientFromFlags(io, args);
    printJson(
      io,
      await client.request('PATCH', tierParamsPath(agent, args.strings['tier']), {
        query: { model: args.strings['model'] },
        body: {
          ...(assignments.length > 0 ? { set: Object.fromEntries(assignments) } : {}),
          ...(unset.length > 0 ? { unset } : {}),
        },
      }),
    );
  },
};
