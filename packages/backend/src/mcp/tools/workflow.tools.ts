import { McpServer } from '@modelcontextprotocol/server';
import { z } from 'zod';
import { WORKFLOW_NODE_TYPES } from 'manifest-shared';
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
const DEFINITION_SHAPE =
  'A definition is { version: 1, start: <id of the start step>, nodes: [...] }. ' +
  `Every step has an id, a label, a type (${WORKFLOW_NODE_TYPES.join(', ')}) and outputs: ` +
  'the id of the next step per branch, or null. Start from the one manifest_workflow_get answers. ' +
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
  definition: DEFINITION.optional().describe(
    `The whole workflow to save. Leave it out to only switch the saved one on or off. ${DEFINITION_SHAPE}`,
  ),
  enabled: z
    .boolean()
    .optional()
    .describe(
      'true: the requests of the key go through the workflow. false: they are served as before. ' +
        'Left out, the switch stays where it is.',
    ),
  updated_at: z
    .string()
    .max(40)
    .nullable()
    .optional()
    .describe(
      'The updated_at manifest_workflow_get answered (null when the workflow was never saved). ' +
        'When sent, a workflow someone else saved since is not overwritten: the save is refused. ' +
        'Left out with a definition, the last save wins.',
    ),
});

const TEXT_ENTRIES = z.record(z.string(), z.string());

const TEST_SCHEMA = z.strictObject({
  agent: AGENT,
  message: z
    .string()
    .min(1)
    .max(TEST_MESSAGE_MAX_CHARS)
    .describe('The user message to run the steps on.'),
  definition: DEFINITION.optional().describe(
    'A draft to test without saving it. Left out, the saved workflow is tested.',
  ),
  metadata: TEXT_ENTRIES.optional().describe(
    'Request metadata a condition step can read, for example {"private":"true"}.',
  ),
  headers: TEXT_ENTRIES.optional().describe('Request headers a condition step can read.'),
});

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
  const { agent: agentName, definition, enabled, updated_at: loadedAt } = args;
  if (definition === undefined && enabled === undefined) {
    throw new Error('Send a definition to save, enabled to switch the workflow, or both.');
  }
  const agent = await deps.resolveAgent.resolve(operator.tenantId, agentName);
  if (definition !== undefined) {
    return deps.workflow.save(agent.id, agent.tenant_id, definition, enabled, loadedAt);
  }
  // Only the switch: the saved steps are written back as they were read, and
  // the save is refused if someone else changed them in between.
  const state = await deps.workflow.getState(agent.id, agent.tenant_id);
  if (state.problem) {
    throw new Error(
      'The saved steps of this workflow can no longer be read: send a definition with the switch.',
    );
  }
  const guard = loadedAt === undefined ? state.updated_at : loadedAt;
  return deps.workflow.save(agent.id, agent.tenant_id, state.definition, enabled, guard);
}

async function testWorkflow(deps: McpToolDeps, operator: McpOperator, args: TestArgs) {
  const message = args.message.trim();
  if (message === '') throw new Error('Enter a message to test the workflow with');
  await deps.serviceGate.assertAllowed({ tenantId: operator.tenantId, userId: operator.userId });
  const agent = await deps.resolveAgent.resolve(operator.tenantId, args.agent);
  const definition =
    args.definition === undefined
      ? await deps.workflow.getStored(agent.id, agent.tenant_id)
      : await deps.workflow.prepare(agent.id, agent.tenant_id, args.definition);
  if (!definition) throw new Error('Save the workflow, or send a definition with the test');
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
      title: 'Save or switch the workflow of a key',
      description:
        'Save the workflow of a key, switch it on or off, or both, and answer the saved state. ' +
        'An invalid definition is refused with what is wrong. A workflow with issues can be saved ' +
        'but not switched on. A workflow that is switched on applies to every request of the key.',
      inputSchema: UPDATE_SCHEMA,
      annotations: { idempotentHint: true },
    },
    async (args) => result(saveWorkflow(deps, operator, args)),
  );

  server.registerTool(
    'manifest_workflow_test',
    {
      title: 'Test the workflow of a key',
      description:
        'Run the steps before the model on a message and answer the path taken, step by step. ' +
        'The guardrails and decision models of the steps are called for real, so a test can cost ' +
        'what those services charge; the model is not called. preview.sent is the message as the ' +
        'model would get it.',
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
        'The workflow of a key: its definition (the steps), enabled (whether requests go through it), ' +
        'saved (false while it is the default one), updated_at, issues (what must be fixed before it ' +
        'can be switched on) and problem (why saved steps cannot run at all). ' +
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
        'with counts, verdicts and probabilities, never the text of a message. ' +
        `Runs are kept ${WORKFLOW_RUN_RETENTION_DAYS} days.`,
      inputSchema: RUNS_SCHEMA,
      annotations: { readOnlyHint: true },
    },
    async (args) => result(readRuns(deps, operator, args)),
  );

  if (operator.scopes.has(MCP_WRITE_SCOPE)) registerWorkflowWriteTools(server, deps, operator);
}
