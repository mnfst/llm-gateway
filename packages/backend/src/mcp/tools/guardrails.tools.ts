import { McpServer } from '@modelcontextprotocol/server';
import { z } from 'zod';
import {
  GUARDRAIL_CATEGORIES,
  GUARDRAIL_CATEGORY_IDS,
  GUARDRAIL_LIMITS,
  GUARDRAIL_PROVIDERS,
  GUARDRAIL_PROVIDER_BY_ID,
  GUARDRAIL_PROVIDER_IDS,
  isDecisionProvider,
  type GuardrailCategory,
  type GuardrailProviderId,
} from 'manifest-shared';
import { McpOperator, MCP_WRITE_SCOPE } from '../mcp-auth';
import { McpToolDeps } from '../tool-deps';
import { result } from '../tool-result';
import { assertKnownGuardrailSettings, findGuardrailConnection } from './guardrail-connection-ref';

const KINDS = ['guardrail', 'decision'] as const;
type Kind = (typeof KINDS)[number];

const KIND = z
  .enum(KINDS)
  .optional()
  .describe('"guardrail": the services that check a text. "decision": the decision models.');
const CONNECTION = z
  .string()
  .min(1)
  .max(100)
  .describe('The name of a connection, or its id, from manifest_guardrail_list.');
const SETTINGS = z.record(z.string(), z.string());
const API_KEY_RULE =
  'The key is stored encrypted and never answered back: a connection only says has_api_key.';

function kindOf(provider: GuardrailProviderId): Kind {
  return isDecisionProvider(provider) ? 'decision' : 'guardrail';
}

/** A service that left the catalogue has no category: its connection matches no category filter. */
function categoriesOf(provider: GuardrailProviderId): readonly GuardrailCategory[] {
  return GUARDRAIL_PROVIDER_BY_ID[provider]?.categories ?? [];
}

const LIST_SCHEMA = z.strictObject({
  kind: KIND,
  category: z
    .enum(GUARDRAIL_CATEGORY_IDS)
    .optional()
    .describe('Keep the connections to services of one category.'),
});

const CONNECT_SCHEMA = z.strictObject({
  service: z.enum(GUARDRAIL_PROVIDER_IDS).describe('A service id from manifest_guardrail_catalog.'),
  name: z
    .string()
    .min(1)
    .max(GUARDRAIL_LIMITS.name)
    .describe('The name of the connection, unique in the account. Workflow steps show it.'),
  settings: SETTINGS.optional().describe(
    'The settings of the service, by field key (fields in manifest_guardrail_catalog), ' +
      'for example {"baseUrl":"https://api.groq.com/openai/v1","model":"meta-llama/llama-guard-4-12b"}.',
  ),
  api_key: z
    .string()
    .min(1)
    .optional()
    .describe(
      `The API key of the service, when it takes one (apiKey in the catalogue). ${API_KEY_RULE}`,
    ),
});

const UPDATE_SCHEMA = z.strictObject({
  connection: CONNECTION,
  name: z.string().min(1).max(GUARDRAIL_LIMITS.name).optional().describe('A new name.'),
  settings: SETTINGS.optional().describe(
    'The settings to change, by field key. The others are kept; an empty value removes one.',
  ),
  api_key: z
    .string()
    .nullable()
    .optional()
    .describe(`A new API key. Left out, the stored key is kept; null removes it. ${API_KEY_RULE}`),
});

const TEST_SCHEMA = z.strictObject({
  connection: CONNECTION,
  text: z.string().min(1).max(GUARDRAIL_LIMITS.testText).describe('The text to check.'),
  phase: z
    .enum(['request', 'response'])
    .optional()
    .describe('Check it as a message sent to the model (request, the default) or as its answer.'),
  question: z
    .string()
    .min(1)
    .max(GUARDRAIL_LIMITS.testQuestion)
    .optional()
    .describe('Decision model only: the yes or no question to ask about the text.'),
});

type Register = (server: McpServer, deps: McpToolDeps, operator: McpOperator) => void;

/** The connection a call names, among the ones of the operator's account. */
async function find(deps: McpToolDeps, operator: McpOperator, ref: string) {
  return findGuardrailConnection(await deps.guardrails.list(operator.tenantId), ref);
}

const registerList: Register = (server, deps, operator) => {
  server.registerTool(
    'manifest_guardrail_list',
    {
      title: 'List guardrail and decision model connections',
      description:
        'The guardrails and decision models the account connected. Each connection has its id, ' +
        'name, service (provider), kind, settings, has_api_key and used_by: the keys whose saved ' +
        'workflow has a step that calls it. ' +
        API_KEY_RULE,
      inputSchema: LIST_SCHEMA,
      annotations: { readOnlyHint: true },
    },
    async ({ kind, category }) =>
      result(
        (async () => {
          const all = await deps.guardrails.list(operator.tenantId);
          const connections = all
            .map((connection) => ({ ...connection, kind: kindOf(connection.provider) }))
            .filter((connection) => kind === undefined || connection.kind === kind)
            .filter(
              (connection) =>
                category === undefined || categoriesOf(connection.provider).includes(category),
            );
          return { connections };
        })(),
      ),
  );
};

const registerCatalog: Register = (server) => {
  server.registerTool(
    'manifest_guardrail_catalog',
    {
      title: 'List connectable guardrails and decision models',
      description:
        'The services an account can connect: guardrails (data protection, content and policy, ' +
        'prompt injection) and decision models. Each service has its id, what it detects, what it ' +
        'returns (a verdict, the entities found, or a decision), apiKey (required, optional or ' +
        'none: whether it takes an API key) and fields: the settings a connection needs, with ' +
        'their key, whether they are required and the value a new connection starts with.',
      inputSchema: z.strictObject({ kind: KIND }),
      annotations: { readOnlyHint: true },
    },
    async ({ kind }) =>
      result(
        (async () => ({
          categories: GUARDRAIL_CATEGORIES,
          services: GUARDRAIL_PROVIDERS.map((def) => ({ ...def, kind: kindOf(def.id) })).filter(
            (def) => kind === undefined || def.kind === kind,
          ),
        }))(),
      ),
  );
};

const registerConnect: Register = (server, deps, operator) => {
  server.registerTool(
    'manifest_guardrail_connect',
    {
      title: 'Connect a guardrail or a decision model',
      description:
        'Connect a service of the catalogue to the account and answer the connection. ' +
        'A workflow step can then call it. An invalid setting is refused with what is wrong.',
      inputSchema: CONNECT_SCHEMA,
    },
    async ({ service, name, settings, api_key }) =>
      result(
        (async () => {
          assertKnownGuardrailSettings(service, settings);
          return deps.guardrails.create(operator.tenantId, {
            provider: service,
            name,
            settings: settings ?? {},
            ...(api_key === undefined ? {} : { api_key }),
          });
        })(),
      ),
  );
};

const registerUpdate: Register = (server, deps, operator) => {
  server.registerTool(
    'manifest_guardrail_update',
    {
      title: 'Change a guardrail or decision model connection',
      description:
        'Rename a connection, change its settings or replace its API key, and answer the connection. ' +
        'The service of a connection cannot change: connect another one. ' +
        'The workflows that call the connection use the change at once.',
      inputSchema: UPDATE_SCHEMA,
      annotations: { idempotentHint: true },
    },
    async ({ connection, name, settings, api_key }) =>
      result(
        (async () => {
          const current = await find(deps, operator, connection);
          assertKnownGuardrailSettings(current.provider, settings);
          return deps.guardrails.update(operator.tenantId, current.id, {
            ...(name === undefined ? {} : { name }),
            ...(settings === undefined ? {} : { settings: { ...current.settings, ...settings } }),
            ...(api_key === undefined ? {} : { api_key }),
          });
        })(),
      ),
  );
};

const registerRemove: Register = (server, deps, operator) => {
  server.registerTool(
    'manifest_guardrail_remove',
    {
      title: 'Remove a guardrail or decision model connection',
      description:
        'Delete a connection and its stored API key. Refused while the saved workflow of a key ' +
        'has a step that calls it (used_by): remove the step first.',
      inputSchema: z.strictObject({ connection: CONNECTION }),
      annotations: { destructiveHint: true },
    },
    async ({ connection }) =>
      result(
        (async () => {
          const current = await find(deps, operator, connection);
          await deps.guardrails.remove(operator.tenantId, current.id);
          return { ok: true, removed: { id: current.id, name: current.name } };
        })(),
      ),
  );
};

const registerTest: Register = (server, deps, operator) => {
  server.registerTool(
    'manifest_guardrail_test',
    {
      title: 'Test a guardrail or decision model connection',
      description:
        'Run a guardrail on a text, or ask a decision model a question about it. The service is ' +
        'called for real, so a test can cost what it charges. A check that cannot run answers ' +
        'ok: false with the reason; result is what a guardrail answered, answer what a decision ' +
        'model answered.',
      inputSchema: TEST_SCHEMA,
    },
    async ({ connection, text, phase, question }) =>
      result(
        (async () => {
          const { tenantId, userId } = operator;
          await deps.serviceGate.assertAllowed({ tenantId, userId });
          const current = await find(deps, operator, connection);
          return deps.guardrailChecks.test(tenantId, current.id, { text, phase, question });
        })(),
      ),
  );
};

/**
 * The guardrails and decision models an account connected, which the steps of
 * a workflow call. Every tool calls the services of `guardrails.controller.ts`.
 */
export function registerGuardrailTools(
  server: McpServer,
  deps: McpToolDeps,
  operator: McpOperator,
): void {
  for (const register of [registerList, registerCatalog]) register(server, deps, operator);
  if (!operator.scopes.has(MCP_WRITE_SCOPE)) return;
  for (const register of [registerConnect, registerUpdate, registerRemove, registerTest]) {
    register(server, deps, operator);
  }
}
