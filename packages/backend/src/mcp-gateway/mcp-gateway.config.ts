import { optionalPositiveInteger } from '../config/env.util';

const DEFAULT_TOOL_TIMEOUT_MS = 60_000;
const LIST_TIMEOUT_MS = 20_000;
/** The longest delay a Node timer takes. */
const MAX_TIMER_MS = 2_147_483_647;

/** Most bytes one tool call may read from the upstream server. */
export const MAX_CALL_RESPONSE_BYTES = 10 * 1024 * 1024;
/** Most bytes one tool list may take. It is stored and sent at every `tools/list`. */
export const MAX_LIST_RESPONSE_BYTES = 2 * 1024 * 1024;
export const MAX_TOOLS_PER_SERVER = 1000;
/** A stored tool list older than this is read again in the background. */
export const TOOLS_MAX_AGE_MS = 60 * 60 * 1000;

/** How long one tool call may take, connection included (`MCP_TOOL_TIMEOUT_MS`). */
export function toolTimeoutMs(): number {
  const configured = optionalPositiveInteger(process.env['MCP_TOOL_TIMEOUT_MS']);
  return Math.min(configured ?? DEFAULT_TOOL_TIMEOUT_MS, MAX_TIMER_MS);
}

/** Reading a tool list should be quick, and someone may be waiting in the dashboard. */
export function listTimeoutMs(): number {
  return Math.min(toolTimeoutMs(), LIST_TIMEOUT_MS);
}
