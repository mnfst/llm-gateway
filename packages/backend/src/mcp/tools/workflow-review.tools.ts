import { McpServer } from '@modelcontextprotocol/server';
import { z } from 'zod';
import {
  WORKFLOW_REVIEW_PENDING_DAYS,
  WORKFLOW_REVIEW_RETENTION_DAYS,
  WORKFLOW_REVIEW_STATUSES,
} from 'manifest-shared';
import { McpOperator } from '../mcp-auth';
import { McpToolDeps } from '../tool-deps';
import { result } from '../tool-result';
import {
  WORKFLOW_REVIEWS_LIST_DEFAULT,
  WORKFLOW_REVIEWS_LIST_MAX,
} from '../../routing/workflow/workflow-review.service';

/** Said in the tool description and in the guide: it is the rule of this surface. */
export const WORKFLOW_REVIEW_MCP_RULE =
  'No MCP tool reads the text of a held answer, releases it or keeps it back: an answer held ' +
  'for a person is decided by a person, in the dashboard or with the mnfst CLI (mnfst review).';

const LIST_SCHEMA = z.strictObject({
  status: z
    .enum(WORKFLOW_REVIEW_STATUSES)
    .optional()
    .describe(
      'Only the reviews in this state: pending (waiting for a person), approved (released to ' +
        'the caller), rejected (kept back, the answer is deleted) or expired (nobody decided in ' +
        `${WORKFLOW_REVIEW_PENDING_DAYS} days, the answer is deleted). Left out: all of them.`,
    ),
  agent: z
    .string()
    .min(1)
    .max(100)
    .optional()
    .describe('Only the reviews of this key (agent), by its name. Left out: every key.'),
  limit: z
    .number()
    .int()
    .min(1)
    .max(WORKFLOW_REVIEWS_LIST_MAX)
    .optional()
    .describe(`How many reviews, the most recent first (${WORKFLOW_REVIEWS_LIST_DEFAULT}).`),
});

type ListArgs = z.infer<typeof LIST_SCHEMA>;

async function listReviews(deps: McpToolDeps, operator: McpOperator, args: ListArgs) {
  const agent = args.agent
    ? await deps.resolveAgent.resolve(operator.tenantId, args.agent)
    : undefined;
  return deps.workflowReviews.list(operator.tenantId, {
    status: args.status,
    agentId: agent?.id,
    limit: args.limit,
  });
}

/**
 * The answers a workflow step held for a person. One read tool, on purpose:
 * it lists the reviews (never an answer), and nothing here decides one. The
 * service is the one behind `GET /api/v1/workflow-reviews`.
 */
export function registerWorkflowReviewTools(
  server: McpServer,
  deps: McpToolDeps,
  operator: McpOperator,
): void {
  server.registerTool(
    'manifest_workflow_review_list',
    {
      title: 'List the answers held for a person',
      description:
        'The answers a workflow step held for a person, the most recent first, and pending: how ' +
        'many are waiting. Each review has its id, the key (agent_name), the request (request_id; ' +
        'manifest_workflow_runs says which step held it and why), the step (node_id), status, ' +
        'chars (the length of the answer), created_at and decided_at. Never the answer itself. ' +
        `${WORKFLOW_REVIEW_MCP_RULE} A review is kept ${WORKFLOW_REVIEW_RETENTION_DAYS} days.`,
      inputSchema: LIST_SCHEMA,
      annotations: { readOnlyHint: true },
    },
    async (args) => result(listReviews(deps, operator, args)),
  );
}
