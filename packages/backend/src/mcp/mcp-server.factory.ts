import { McpServer } from '@modelcontextprotocol/server';
import { McpOperator, MCP_WRITE_SCOPE } from './mcp-auth';
import { McpToolDeps } from './tool-deps';
import { registerAgentTools } from './tools/agents.tools';
import { registerEnvironmentTools, registerGuideTool } from './tools/environment.tools';
import { registerIdentityTools } from './tools/identity.tools';
import { registerTagTools } from './tools/tags.tools';
import { registerListViewTools } from './tools/list-views.tools';
import { registerPageLayoutTools } from './tools/page-layouts.tools';
import { registerModelTools } from './tools/models.tools';
import { registerProviderTools } from './tools/providers.tools';
import { registerRequestTools } from './tools/requests.tools';
import { registerRoutingTools } from './tools/routing.tools';
import { registerWorkflowTools } from './tools/workflow.tools';
import { registerWorkflowReviewTools } from './tools/workflow-review.tools';
import { registerGuardrailTools } from './tools/guardrails.tools';

/**
 * Build the MCP server for ONE request.
 *
 * The transport is stateless — a fresh server per POST — so the acting operator
 * can be closed over instead of threaded through every handler, which is what
 * makes tenant scoping automatic and un-forgeable by the caller.
 */
export function buildMcpServer(deps: McpToolDeps, operator: McpOperator): McpServer {
  const canWrite = operator.scopes.has(MCP_WRITE_SCOPE);
  const server = new McpServer(
    { name: 'manifest', version: '1.0.0' },
    {
      // A server built per POST and closed with it has no channel to push on,
      // and replicas share no event bus, so `notifications/tools/list_changed`
      // can never be sent. Advertising `listChanged` is what invites a client
      // to open a `subscriptions/listen` stream against this endpoint — one
      // that could only ever sit open carrying nothing. `McpServer` turns the
      // bit on by default as soon as a tool is registered, so say no here.
      capabilities: { tools: { listChanged: false } },
      instructions:
        'This is the Manifest control plane. Use these tools to manage keys ' +
        '(agents), provider connections, routing, model catalogs, the workflow of a key ' +
        '(the steps of its Routing tab, around the model call: once saved it always runs) ' +
        'and the guardrails and decision models it calls, ' +
        'and to read the request ledger. An answer a workflow step holds for a person can be ' +
        'listed, never read, released or kept back from here: a person decides it. ' +
        (canWrite
          ? 'This token can also create, update, and delete resources.'
          : 'This token is read-only; reconnect with the mcp:write scope to change anything.'),
    },
  );

  registerIdentityTools(server, deps, operator);
  registerAgentTools(server, deps, operator);
  registerTagTools(server, deps, operator);
  registerListViewTools(server, deps, operator);
  registerPageLayoutTools(server, deps, operator);
  registerEnvironmentTools(server, deps, operator);
  registerProviderTools(server, deps, operator);
  registerRoutingTools(server, deps, operator);
  registerWorkflowTools(server, deps, operator);
  registerWorkflowReviewTools(server, deps, operator);
  registerGuardrailTools(server, deps, operator);
  registerModelTools(server, deps, operator);
  registerRequestTools(server, deps, operator);
  registerGuideTool(server);
  return server;
}
