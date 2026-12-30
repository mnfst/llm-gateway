import { CliIo, clientFromFlags, printJson } from '../context';
import { ApiClient } from '../client';
import { CliError } from '../errors';
import { ParsedArgs, parseArgs, requirePositional, requireString } from '../args';
import { parsePairs } from '../pairs';
import { slugifyAgentName } from '../slug';
import { readDefinitionFile } from './workflow-file';

/** WORKFLOW_RUNS_LIST_MAX of the backend: the most runs one call answers. */
const RUNS_LIMIT_MAX = 50;

/** What GET and PUT /api/v1/routing/:agent/workflow answer. */
interface WorkflowState {
  enabled: boolean;
  definition: Record<string, unknown>;
  updated_at: string | null;
  problem?: string;
}

function agentOf(args: ParsedArgs): string {
  return slugifyAgentName(requirePositional(args, 0, '<agent-name>'));
}

function workflowPath(agent: string, suffix = ''): string {
  return `/routing/${encodeURIComponent(agent)}/workflow${suffix}`;
}

async function loadState(client: ApiClient, agent: string): Promise<WorkflowState> {
  return (await client.request('GET', workflowPath(agent))) as WorkflowState;
}

/**
 * The workflow of a key: its steps (definition), whether its requests go
 * through it (enabled), and what must be fixed before it can be switched on
 * (issues). GET /api/v1/routing/:agent/workflow.
 */
export async function workflowShow(io: CliIo, argv: string[]): Promise<void> {
  const args = parseArgs(argv, { strings: ['url'], maxPositionals: 1 });
  const agent = agentOf(args);
  const { client } = clientFromFlags(io, args);
  printJson(io, await loadState(client, agent));
}

/**
 * Saves a definition read from a file. The save carries the `updated_at` read
 * just before it, so a workflow someone else saved in between is not
 * overwritten: the server answers 409 and nothing is written.
 */
export async function workflowSet(io: CliIo, argv: string[]): Promise<void> {
  const args = parseArgs(argv, { strings: ['url', 'file'], maxPositionals: 1 });
  const agent = agentOf(args);
  const definition = await readDefinitionFile(io, requireString(args, 'file'));
  const { client } = clientFromFlags(io, args);
  const current = await loadState(client, agent);
  printJson(
    io,
    await client.request('PUT', workflowPath(agent), {
      body: { definition, updated_at: current.updated_at },
    }),
  );
}

/** Switches the saved workflow on or off, with the steps as they were just read. */
async function switchWorkflow(io: CliIo, argv: string[], enabled: boolean): Promise<void> {
  const args = parseArgs(argv, { strings: ['url'], maxPositionals: 1 });
  const agent = agentOf(args);
  const { client } = clientFromFlags(io, args);
  const current = await loadState(client, agent);
  if (current.problem) {
    throw new CliError(
      'workflow_unreadable',
      'The saved steps of this workflow can no longer be read',
      `Save a definition first: mnfst workflow set ${agent} --file <definition.json>`,
    );
  }
  printJson(
    io,
    await client.request('PUT', workflowPath(agent), {
      body: { definition: current.definition, enabled, updated_at: current.updated_at },
    }),
  );
}

/** From now on the requests of the key go through its workflow. */
export function workflowEnable(io: CliIo, argv: string[]): Promise<void> {
  return switchWorkflow(io, argv, true);
}

/** The requests of the key are served as before; the workflow stays saved. */
export function workflowDisable(io: CliIo, argv: string[]): Promise<void> {
  return switchWorkflow(io, argv, false);
}

/**
 * Runs the steps before the model on a message. The guardrails and decision
 * models of the steps are called for real; the model is not. Exit code 1 when
 * the workflow itself is broken (outcome "error"); a blocked message is a
 * result, not a failure.
 */
export async function workflowTest(io: CliIo, argv: string[]): Promise<number> {
  const args = parseArgs(argv, {
    strings: ['url', 'message', 'file'],
    repeatables: ['metadata', 'header'],
    maxPositionals: 1,
  });
  const agent = agentOf(args);
  const message = requireString(args, 'message');
  const metadata = parsePairs(args.lists['metadata'] ?? [], 'metadata');
  const headers = parsePairs(args.lists['header'] ?? [], 'header');
  const file = args.strings['file'];
  const definition = file === undefined ? undefined : await readDefinitionFile(io, file);
  const { client } = clientFromFlags(io, args);
  const result = (await client.request('POST', workflowPath(agent, '/test'), {
    body: { message, metadata, headers, ...(definition ? { definition } : {}) },
  })) as { outcome?: string } | null;
  printJson(io, result);
  return result?.outcome === 'error' ? 1 : 0;
}

function limitOf(args: ParsedArgs): string | undefined {
  const raw = args.strings['limit'];
  if (raw === undefined) return undefined;
  if (!/^\d+$/.test(raw) || Number(raw) < 1 || Number(raw) > RUNS_LIMIT_MAX) {
    throw new CliError(
      'invalid_flag',
      `--limit must be an integer between 1 and ${RUNS_LIMIT_MAX}`,
    );
  }
  return raw;
}

/**
 * The path requests took through a workflow: the last runs of a key, or with
 * --request the run of one request. A run holds counts and verdicts, never
 * the text of a message.
 */
export async function workflowRuns(io: CliIo, argv: string[]): Promise<void> {
  const args = parseArgs(argv, { strings: ['url', 'limit', 'request'], maxPositionals: 1 });
  const requestId = args.strings['request'];
  if (requestId !== undefined) {
    if (args.positionals.length > 0 || args.strings['limit'] !== undefined) {
      throw new CliError('invalid_flag', '--request takes no agent and no --limit');
    }
    const { client } = clientFromFlags(io, args);
    printJson(
      io,
      await client.request('GET', `/workflow-runs/by-request/${encodeURIComponent(requestId)}`),
    );
    return;
  }
  const agent = agentOf(args);
  const limit = limitOf(args);
  const { client } = clientFromFlags(io, args);
  const runs = await client.request('GET', workflowPath(agent, '/runs'), { query: { limit } });
  printJson(io, { agent, runs });
}
