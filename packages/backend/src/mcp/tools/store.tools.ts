import { McpServer } from '@modelcontextprotocol/server';
import {
  AUTH_TYPES,
  filterModels,
  lowestInputPrice,
  MODEL_FEATURES,
  MODEL_OUTPUTS,
} from 'manifest-shared';
import { z } from 'zod';
import { McpOperator } from '../mcp-auth';
import { McpToolDeps } from '../tool-deps';
import { result } from '../tool-result';

const DEFAULT_LIMIT = 50;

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
}
