import { McpServer } from '@modelcontextprotocol/server';
import { z } from 'zod';
import {
  WORKFLOW_CONDITION_ELSE,
  WORKFLOW_CONDITION_MAX_RULES,
  WORKFLOW_CONDITION_OPERATORS,
  WORKFLOW_CONDITION_SOURCES,
  WORKFLOW_NODE_TYPES,
} from 'manifest-shared';
import { McpOperator, MCP_WRITE_SCOPE } from '../mcp-auth';
import { McpToolDeps } from '../tool-deps';
import { result } from '../tool-result';
import {
  WORKFLOW_RUNS_LIST_DEFAULT,
  WORKFLOW_RUNS_LIST_MAX,
} from '../../routing/workflow/workflow-run.service';
import { WORKFLOW_RUN_RETENTION_DAYS } from '../../routing/workflow/workflow-run-retention.service';

/** Same limit as `POST /api/v1/routing/:agentName/workflow/test`. */
const TEST_MESSAGE_MAX_CHARS = 8_000;

const AGENT = z
  .string()
  .min(1)
  .max(100)
  .describe('The key (agent) name, as manifest_agent_list answers it.');

const DEFINITION = z.record(z.string(), z.unknown());
const IF_STEP_SHAPE =
  'An If step (type "condition") has rules, a list of ' +
  `{ id, label, source: ${WORKFLOW_CONDITION_SOURCES.join(' | ')}, key, ` +
  `operator: ${WORKFLOW_CONDITION_OPERATORS.join(' | ')}, value }, ` +
  `${WORKFLOW_CONDITION_MAX_RULES} at most. Its outputs have one branch per rule id, then ` +
  `"${WORKFLOW_CONDITION_ELSE}" for a request no rule holds for. The rules are checked in order ` +
  'and the first that holds gives the branch. source "tag" reads a tag of the key, which the ' +
  'caller cannot change; "exists" needs no value. ';
const MODEL_STEP_SHAPE =
  'A Model step (type "inference") has source "routing" (the default route of the key, tier: null) ' +
  'or source "tier" with tier, the id of one of the custom tiers of the key ' +
  '(manifest_routing_custom_list). It never holds a model: a model, its fallbacks and its ' +
  'parameters belong to the route. To send some requests to another model, create a custom tier ' +
  'with manifest_routing_custom_create, then use its id in a Model step. ';
const DEFINITION_SHAPE =
  'A definition is { version: 1, start: <id of the start step>, nodes: [...] }. ' +
  `Every step has an id, a label, a type (${WORKFLOW_NODE_TYPES.join(', ')}) and outputs: ` +
  'the id of the next step per branch, or null. Start from the one manifest_workflow_get answers. ' +
  IF_STEP_SHAPE +
  MODEL_STEP_SHAPE +
  'A guard step names a guardrail connection and a decision step a decision model connection ' +
  '(ids from manifest_guardrail_list).';

const RUNS_SCHEMA = z.strictObject({
  agent: AGENT.optional().describe('The key whose last runs to list. Leave out with request_id.'),
  request_id: z
    .string()
    .min(1)
    .max(100)
    .optional()
    .describe(
      'A request id from manifest_requests_get: answers the steps that request went through.',
    ),
  limit: z
    .number()
    .int()
    .min(1)
    .max(WORKFLOW_RUNS_LIST_MAX)
    .optional()
    .describe(`How many runs of the key, the most recent first (${WORKFLOW_RUNS_LIST_DEFAULT}).`),
});

const UPDATE_SCHEMA = z.strictObject({
  agent: AGENT,
  definition: DEFINITION.describe(`The whole workflow to save. ${DEFINITION_SHAPE}`),
  updated_at: z
    .string()
    .max(40)
    .nullable()
    .optional()
    .describe(
      'The updated_at manifest_workflow_get answered (null when the key had no saved workflow). ' +
        'When sent, a workflow someone else saved since is not overwritten: the save is refused. ' +
        'Left out, the last save wins.',
    ),
});

const RESET_SCHEMA = z.strictObject({ agent: AGENT });

const TEXT_ENTRIES = z.record(z.string(), z.string());

const TEST_SCHEMA = z.strictObject({
  agent: AGENT,
  message: z
    .string()
    .min(1)
    .max(TEST_MESSAGE_MAX_CHARS)
    .describe('The user message to run the steps on.'),
  definition: DEFINITION.optional().describe(
    'A draft to test without saving it. Left out, the workflow of the key is tested: the saved ' +
      'one, else the one worked out from its routing.',
  ),
  metadata: TEXT_ENTRIES.optional().describe(
    'Request metadata an If step can read, for example {"private":"true"}.',
  ),
  headers: TEXT_ENTRIES.optional().describe(
    'Request headers an If step can read, for example the header of a custom tier.',
  ),
});

const UPDATE_DESCRIPTION =
  'Save the workflow of a key and answer the saved state. There is no switch: once saved, ' +
  'the workflow applies to every request of the key, and its If steps decide which custom ' +
  'tier answers (the header of a tier no longer selects it by itself). An invalid ' +
  'definition, one with issues (a branch that leads nowhere, an If rule without a key, a ' +
  'Model step without its tier) and a tier that is not one of the key are refused with ' +
  'what to fix, and nothing is saved. manifest_workflow_test tries a draft first.';

const RESET_DESCRIPTION =
  'Delete the saved workflow of a key and answer its state (saved: false). The key is then ' +
  'served by its routing as before: its default route, and each custom tier on its own ' +
  'header. The definition answered is the one worked out from them. The saved steps are ' +
  'gone for good; the custom tiers and their routes are kept.';

const TEST_DESCRIPTION =
  'Run the steps before the model on a message and answer the path taken, step by step. ' +
  'The guardrails and decision models of the steps are called for real, so a test can cost ' +
  'what those services charge; the model is not called. An If step answers the branch it ' +
  'took (detail.branch: a rule id, or "else"), tier is the custom tier of the Model step ' +
  'reached (null for the default route) and preview.sent is the message as the model ' +
  'would get it.';

type RunsArgs = z.infer<typeof RUNS_SCHEMA>;
type UpdateArgs = z.infer<typeof UPDATE_SCHEMA>;
type TestArgs = z.infer<typeof TEST_SCHEMA>;

async function readRuns(deps: McpToolDeps, operator: McpOperator, args: RunsArgs) {
  const { agent: agentName, request_id: requestId, limit } = args;
  if ((agentName === undefined) === (requestId === undefined)) {
    throw new Error('Send one of agent (its last runs) and request_id (the run of one request).');
  }
  if (requestId !== undefined) {
    return { run: await deps.workflowRuns.findByRequest(operator.tenantId, requestId) };
  }
  const agent = await deps.resolveAgent.resolve(operator.tenantId, agentName as string);
  return { runs: await deps.workflowRuns.list(agent.id, limit) };
}

async function saveWorkflow(deps: McpToolDeps, operator: McpOperator, args: UpdateArgs) {
  const agent = await deps.resolveAgent.resolve(operator.tenantId, args.agent);
  return deps.workflow.save(agent.id, agent.tenant_id, args.definition, args.updated_at);
}

async function resetWorkflow(deps: McpToolDeps, operator: McpOperator, agentName: string) {
  const agent = await deps.resolveAgent.resolve(operator.tenantId, agentName);
  return deps.workflow.reset(agent.id, agent.tenant_id);
}

/**
 * A draft sent with the test, else what the key has: its saved workflow, or
 * the one worked out from its routing when it never saved one.
 */
async function testDefinition(
  deps: McpToolDeps,
  agent: { id: string; tenant_id: string },
  draft: unknown,
) {
  if (draft !== undefined) return deps.workflow.prepare(agent.id, agent.tenant_id, draft);
  const state = await deps.workflow.getState(agent.id, agent.tenant_id);
  // An unreadable saved workflow stops every request: a test must not run the default instead.
  if (state.problem) throw new Error(state.problem);
  return state.definition;
}

async function testWorkflow(deps: McpToolDeps, operator: McpOperator, args: TestArgs) {
  const message = args.message.trim();
  if (message === '') throw new Error('Enter a message to test the workflow with');
  await deps.serviceGate.assertAllowed({ tenantId: operator.tenantId, userId: operator.userId });
  const agent = await deps.resolveAgent.resolve(operator.tenantId, args.agent);
  const definition = await testDefinition(deps, agent, args.definition);
  return deps.workflowRuntime.test(
    definition,
    { agentId: agent.id, tenantId: agent.tenant_id, tags: agent.tags ?? {} },
    message,
    { metadata: args.metadata ?? {}, headers: args.headers ?? {} },
  );
}

function registerWorkflowWriteTools(
  server: McpServer,
  deps: McpToolDeps,
  operator: McpOperator,
): void {
  server.registerTool(
    'manifest_workflow_update',
    {
      title: 'Save the workflow of a key',
      description: UPDATE_DESCRIPTION,
      inputSchema: UPDATE_SCHEMA,
      annotations: { idempotentHint: true },
    },
    async (args) => result(saveWorkflow(deps, operator, args)),
  );

  server.registerTool(
    'manifest_workflow_reset',
    {
      title: 'Remove the saved workflow of a key',
      description: RESET_DESCRIPTION,
      inputSchema: RESET_SCHEMA,
      annotations: { destructiveHint: true, idempotentHint: true },
    },
    async ({ agent }) => result(resetWorkflow(deps, operator, agent)),
  );

  server.registerTool(
    'manifest_workflow_test',
    {
      title: 'Test the workflow of a key',
      description: TEST_DESCRIPTION,
      inputSchema: TEST_SCHEMA,
    },
    async (args) => result(testWorkflow(deps, operator, args)),
  );
}

/**
 * The workflow of a key: the steps that run before and after its model call.
 * Every tool calls the services of `workflow.controller.ts`, so a workflow an
 * AI client saves is the one the dashboard shows and the proxy runs.
 */
export function registerWorkflowTools(
  server: McpServer,
  deps: McpToolDeps,
  operator: McpOperator,
): void {
  server.registerTool(
    'manifest_workflow_get',
    {
      title: 'Get the workflow of a key',
      description:
        'The workflow of a key, which its Routing tab shows: its definition (the steps), saved ' +
        '(true: every request of the key goes through it; false: the key has none, it is served ' +
        'by its routing as before, and the definition is the one worked out from its default ' +
        'route and its custom tiers), updated_at, issues (what must be fixed before the ' +
        'definition can be saved) and problem (why saved steps cannot run at all). ' +
        DEFINITION_SHAPE,
      inputSchema: z.strictObject({ agent: AGENT }),
      annotations: { readOnlyHint: true },
    },
    async ({ agent: agentName }) =>
      result(
        (async () => {
          const agent = await deps.resolveAgent.resolve(operator.tenantId, agentName);
          return deps.workflow.getState(agent.id, agent.tenant_id);
        })(),
      ),
  );

  server.registerTool(
    'manifest_workflow_runs',
    {
      title: 'Get workflow runs',
      description:
        'The path requests took through a workflow: the last runs of a key (agent), or the run of ' +
        'one request (request_id; run is null when no workflow ran for it). A run holds its steps ' +
        'with counts, verdicts and probabilities, never the text of a message, and tier: the ' +
        'custom tier that answered, null for the default route. ' +
        `Runs are kept ${WORKFLOW_RUN_RETENTION_DAYS} days.`,
      inputSchema: RUNS_SCHEMA,
      annotations: { readOnlyHint: true },
    },
    async (args) => result(readRuns(deps, operator, args)),
  );

  if (operator.scopes.has(MCP_WRITE_SCOPE)) registerWorkflowWriteTools(server, deps, operator);
}
