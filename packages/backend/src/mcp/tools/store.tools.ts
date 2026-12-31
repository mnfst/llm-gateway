import { McpServer } from '@modelcontextprotocol/server';
import {
  AUTH_TYPES,
  filterModels,
  lowestInputPrice,
  MODEL_FEATURES,
  MODEL_OUTPUTS,
  type ReplaceUndo,
} from 'manifest-shared';
import { z } from 'zod';
import { MCP_WRITE_SCOPE } from '../../auth/mcp-scopes';
import { McpOperator } from '../mcp-auth';
import { McpToolDeps } from '../tool-deps';
import { result } from '../tool-result';

const DEFAULT_LIMIT = 50;

const ALLOWED_MODELS = z
  .array(
    z.strictObject({
      provider: z.string().min(1),
      authType: z.enum(AUTH_TYPES),
      model: z.string().min(1),
    }),
  )
  .describe('Copied from the models of manifest_agent_models_get');

/** The store: every model Manifest can serve, and the ones the account uses. */
export function registerStoreTools(
  server: McpServer,
  deps: McpToolDeps,
  operator: McpOperator,
): void {
  server.registerTool(
    'manifest_store_list',
    {
      title: 'Find a model',
      description:
        'Search every model Manifest can serve, one line per model whoever serves it. ' +
        '`active` is true when the account uses it. Prices are dollars per million input tokens. ' +
        'Call manifest_store_get for the providers that serve a model and their prices.',
      inputSchema: z.strictObject({
        search: z.string().min(1).max(200).optional(),
        active: z.boolean().optional(),
        makers: z.array(z.string().min(1)).optional(),
        providers: z.array(z.string().min(1)).optional(),
        auth_types: z.array(z.enum(AUTH_TYPES)).optional(),
        features: z.array(z.enum(MODEL_FEATURES)).optional(),
        outputs: z.array(z.enum(MODEL_OUTPUTS)).optional().describe('What the model returns'),
        min_context: z.number().min(0).optional(),
        max_input_price: z.number().min(0).optional(),
        limit: z.number().int().min(1).optional().describe(`Default ${DEFAULT_LIMIT}`),
      }),
      annotations: { readOnlyHint: true },
    },
    async ({ auth_types, min_context, max_input_price, limit, ...filter }) =>
      result(
        (async () => {
          const matches = filterModels(await deps.store.listModels(operator.tenantId), {
            ...filter,
            authTypes: auth_types,
            minContext: min_context,
            maxInputPrice: max_input_price,
          });
          return {
            total: matches.length,
            models: matches.slice(0, limit ?? DEFAULT_LIMIT).map((model) => ({
              id: model.id,
              name: model.name,
              maker: model.maker_name,
              active: model.active,
              context_window: model.context_window,
              features: model.features,
              input_price_from: lowestInputPrice(model),
            })),
          };
        })(),
      ),
  );

  server.registerTool(
    'manifest_store_get',
    {
      title: 'Read a model page',
      description:
        'One model of the store: context, features, and every provider that serves it with its price and the connections of the account that can use it.',
      inputSchema: z.strictObject({ id: z.string().min(1).describe('An id from the store list') }),
      annotations: { readOnlyHint: true },
    },
    async ({ id }) =>
      result(
        (async () => {
          const model = await deps.store.findModel(operator.tenantId, id);
          if (!model) throw new Error(`There is no model "${id}". Search manifest_store_list.`);
          return model;
        })(),
      ),
  );

  server.registerTool(
    'manifest_store_keys',
    {
      title: 'See the keys that use a model',
      description:
        'Every key of the account, seen from one model: `can_use` says whether a request of the key can be served by it, `routes` where its routing holds it, and `named` how many requests of the last 30 days asked for it by name.',
      inputSchema: z.strictObject({ id: z.string().min(1).describe('An id from the store list') }),
      annotations: { readOnlyHint: true },
    },
    async ({ id }) =>
      result(
        (async () => {
          const keys = await deps.storeKeys.listKeys(operator.tenantId, id);
          if (!keys) throw new Error(`There is no model "${id}". Search manifest_store_list.`);
          return { keys };
        })(),
      ),
  );

  server.registerTool(
    'manifest_agent_models_get',
    {
      title: 'See the models a key may use',
      description:
        'The limit of each key: `allowed` is the only models it may use, or null when it may use every active one, future ones included. `routed` is what its routing uses now, and `models` lists the models to choose from.',
      inputSchema: z.strictObject({
        agents: z.array(z.string().min(1)).optional().describe('Every key by default'),
      }),
      annotations: { readOnlyHint: true },
    },
    async ({ agents }) => result(deps.keyLimits.read(operator.tenantId, agents)),
  );

  server.registerTool(
    'manifest_model_uses',
    {
      title: 'See where keys use a model',
      description:
        'Every place a key depends on a model: a route, a fallback or a custom tier (`where`), its own requests that ask for it by name (`named`), or an earlier replacement that sends such requests to it (`redirect`). `choices` are the active models, `keys` what each key may use. Pass `model` for one model, `agent` for every model of one key.',
      inputSchema: z.strictObject({
        model: z.string().min(1).optional().describe('An id from the store list'),
        agent: z.string().min(1).optional(),
      }),
      annotations: { readOnlyHint: true },
    },
    async (where) => result(deps.modelUses.read(operator.tenantId, where)),
  );

  if (!operator.scopes.has(MCP_WRITE_SCOPE)) return;

  server.registerTool(
    'manifest_model_replace',
    {
      title: 'Replace a model',
      description:
        'Replace a model in every route, fallback and custom tier of the keys that use it, and send the requests that name it to the new one. All or nothing. Without `with`, each use takes the closest active model its key may use (same outputs, at least the same context and features, the closest price); `with: null` removes it. Call first with `dry_run: true`, show the person the `changes` and `unresolved` uses, and replace only once they agree. A model already in a rule is not repeated, and parameters saved for the old model do not follow. Keep the `undo` of the answer for manifest_model_replace_undo.',
      inputSchema: z.strictObject({
        model: z.string().min(1).describe('An id from the store list'),
        with: z.string().min(1).nullable().optional().describe('A store id, or null for none'),
        agents: z.array(z.string().min(1)).optional().describe('Only these keys'),
        except: z.array(z.string().min(1)).optional().describe('Every key but these'),
        dry_run: z.boolean().optional(),
      }),
    },
    async ({ dry_run, ...request }) =>
      result(
        deps.modelReplace.replace(operator.tenantId, request, {
          dryRun: dry_run,
          userId: operator.userId,
        }),
      ),
  );

  server.registerTool(
    'manifest_model_replace_undo',
    {
      title: 'Undo a replacement',
      description:
        'Puts back what manifest_model_replace changed, from the `undo` of its answer. Refused when the routing of a key changed since.',
      inputSchema: z.strictObject({
        undo: z.object({ rules: z.array(z.any()), redirects: z.array(z.any()) }),
      }),
    },
    async ({ undo }) =>
      result(
        (async () => {
          await deps.modelReplace.undo(operator.tenantId, undo as ReplaceUndo, operator.userId);
          return { ok: true };
        })(),
      ),
  );

  server.registerTool(
    'manifest_agent_models_update',
    {
      title: 'Limit the models of keys',
      description:
        'Limit one or several keys to some models, all or nothing. Pass `models` for these and no other, `all: true` to remove the limit, or `add` / `remove` to change some. A request of a limited key for another model is refused (M304). A change that leaves a key without a model its routing uses is refused with those uses: pass `replace_with` (a store id such as `openai/gpt-4o-mini`, or null for none) to replace them in the same change, or `without_replacement: true` to leave them. The `undo` of the answer goes to manifest_model_replace_undo.',
      inputSchema: z.strictObject({
        agents: z.array(z.string().min(1)).min(1),
        models: ALLOWED_MODELS.optional(),
        all: z.literal(true).optional(),
        add: ALLOWED_MODELS.optional(),
        remove: ALLOWED_MODELS.optional(),
        replace_with: z.string().min(1).nullable().optional(),
        without_replacement: z.boolean().optional(),
      }),
    },
    async ({ agents, models, all, add, remove, replace_with, without_replacement }) =>
      result(
        (async () => {
          const ways = [models, all, add ?? remove].filter((way) => way !== undefined);
          if (ways.length !== 1) throw new Error('Pass models, or all, or add and remove.');
          const { changes, undo } = await deps.keyLimits.apply(
            operator.tenantId,
            agents,
            { models: all ? null : models, add, remove },
            operator.userId,
            { replace_with, without_replacement },
          );
          const { keys } = await deps.keyLimits.read(operator.tenantId, agents);
          return { keys, changes, undo };
        })(),
      ),
  );
}
