import { CliIo, clientFromFlags, printJson } from '../context';
import { CliError } from '../errors';
import { ParsedArgs, parseArgs, requirePositional, requireYes } from '../args';
import { slugifyAgentName } from '../slug';

/** WORKFLOW_REVIEW_STATUSES of the backend. */
const STATUSES = ['pending', 'approved', 'rejected', 'expired'];
/** WORKFLOW_REVIEWS_LIST_MAX of the backend: the most reviews one call answers. */
const LIST_LIMIT_MAX = 100;

function reviewPath(args: ParsedArgs, suffix = ''): string {
  const id = requirePositional(args, 0, '<review-id>');
  return `/workflow-reviews/${encodeURIComponent(id)}${suffix}`;
}

function statusOf(args: ParsedArgs): string | undefined {
  const status = args.strings['status'];
  if (status !== undefined && !STATUSES.includes(status)) {
    throw new CliError('invalid_flag', `--status must be one of: ${STATUSES.join(', ')}`);
  }
  return status;
}

function limitOf(args: ParsedArgs): string | undefined {
  const raw = args.strings['limit'];
  if (raw === undefined) return undefined;
  if (!/^\d+$/.test(raw) || Number(raw) < 1 || Number(raw) > LIST_LIMIT_MAX) {
    throw new CliError(
      'invalid_flag',
      `--limit must be an integer between 1 and ${LIST_LIMIT_MAX}`,
    );
  }
  return raw;
}

/**
 * The answers a workflow step held for a person, the most recent first, and
 * how many are waiting. Never an answer itself: `review show` prints one.
 * GET /api/v1/workflow-reviews.
 */
export async function reviewList(io: CliIo, argv: string[]): Promise<void> {
  const args = parseArgs(argv, {
    strings: ['url', 'status', 'agent', 'limit'],
    maxPositionals: 0,
  });
  const agent = args.strings['agent'];
  const query = {
    status: statusOf(args),
    agent_name: agent === undefined ? undefined : slugifyAgentName(agent),
    limit: limitOf(args),
  };
  const { client } = clientFromFlags(io, args);
  printJson(io, await client.request('GET', '/workflow-reviews', { query }));
}

/**
 * One review with the text of the answer that is held. `text` is null once
 * the answer is deleted (kept back, or nobody decided in time).
 * GET /api/v1/workflow-reviews/:id.
 */
export async function reviewShow(io: CliIo, argv: string[]): Promise<void> {
  const args = parseArgs(argv, { strings: ['url'], maxPositionals: 1 });
  const path = reviewPath(args);
  const { client } = clientFromFlags(io, args);
  printJson(io, await client.request('GET', path));
}

/**
 * Releases a held answer: the caller can then read it at GET /v1/reviews/:id
 * with its key. Refused with 409 when the answer is no longer waiting.
 */
export async function reviewApprove(io: CliIo, argv: string[]): Promise<void> {
  const args = parseArgs(argv, { strings: ['url'], maxPositionals: 1 });
  const path = reviewPath(args, '/decision');
  const { client } = clientFromFlags(io, args);
  printJson(io, await client.request('POST', path, { body: { decision: 'approve' } }));
}

/**
 * Keeps a held answer back. The answer is deleted at once and cannot be
 * released afterwards, hence --yes.
 */
export async function reviewReject(io: CliIo, argv: string[]): Promise<void> {
  const args = parseArgs(argv, { strings: ['url'], booleans: ['yes'], maxPositionals: 1 });
  const path = reviewPath(args, '/decision');
  requireYes(args, 'keep this answer back (it is deleted for good)');
  const { client } = clientFromFlags(io, args);
  printJson(io, await client.request('POST', path, { body: { decision: 'reject' } }));
}
