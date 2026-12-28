import { isSuccessStatus, type RequestParamDefaults } from 'manifest-shared';
import type { AgentMessage } from '../../entities/agent-message.entity';
import type { ManifestRequest } from '../../entities/request.entity';
import type { PhoenixOperation } from '../../routing/autofix/phoenix.types';
import type { AttemptRecordingDetail, MessageDetailResponse } from './message-details.service';

/**
 * How a request's detail is assembled from its rows: which attempt it shows,
 * how its totals add up, and the response shape. Pure functions, no I/O.
 */
type MessageDetail = MessageDetailResponse['message'];
type AttemptDetail = NonNullable<MessageDetail['attempts']>[number];

export interface RequestTotals {
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheCreationTokens: number;
  cost: number | null;
  duration: number | null;
}

/** The attempt a request's detail shows: its last successful one, else its last one. */
export function displayedAttempt(attempts: AgentMessage[]): AgentMessage | null {
  return (
    [...attempts].reverse().find((attempt) => isSuccessStatus(attempt.status)) ??
    attempts[attempts.length - 1] ??
    null
  );
}

/** What one attempt cost in dollars; the SQL side is `sqlSpend()`. */
function attemptSpend(attempt: AgentMessage): number | null {
  if (attempt.auth_type === 'subscription' || attempt.auth_type === 'local') return null;
  return attempt.cost_usd == null ? null : Number(attempt.cost_usd);
}

/** The dollars of a request, or null when no attempt has a known amount. */
function requestSpend(attempts: AgentMessage[]): number | null {
  if (attempts.length === 0) return 0;
  const known = attempts.map(attemptSpend).filter((cost) => cost !== null);
  return known.length > 0 ? known.reduce((sum, cost) => sum + cost, 0) : null;
}

/** A grouped request adds up its attempts; a lone attempt reports its own values. */
export function requestTotals(
  request: ManifestRequest | null,
  message: AgentMessage | null,
  attempts: AgentMessage[],
): RequestTotals {
  const sumOver = (pick: (attempt: AgentMessage) => number): number =>
    attempts.reduce((sum, attempt) => sum + pick(attempt), 0);
  return {
    inputTokens: request ? sumOver((attempt) => attempt.input_tokens) : message!.input_tokens,
    outputTokens: request ? sumOver((attempt) => attempt.output_tokens) : message!.output_tokens,
    cacheReadTokens: request
      ? sumOver((attempt) => attempt.cache_read_tokens)
      : message!.cache_read_tokens,
    cacheCreationTokens: request
      ? sumOver((attempt) => attempt.cache_creation_tokens)
      : message!.cache_creation_tokens,
    cost: request ? requestSpend(attempts) : attemptSpend(message!),
    duration: request
      ? attempts.length > 0
        ? sumOver((attempt) => attempt.duration_ms ?? 0)
        : request.duration_ms
      : message!.duration_ms,
  };
}

// The drawer renders each attempt's full story (details, error card,
// fallback/autofix context cards, headers/params tabs) — project the whole
// per-attempt surface, not just the summary.
export function toAttemptDetail(
  attempt: AgentMessage,
  recording: AttemptRecordingDetail | null,
): AttemptDetail {
  return {
    id: attempt.id,
    model: attempt.model,
    provider: attempt.provider,
    status: attempt.status,
    auth_type: attempt.auth_type,
    error_message: attempt.error_message,
    error_origin: attempt.error_origin,
    error_class: attempt.error_class,
    error_http_status: attempt.error_http_status,
    duration_ms: attempt.duration_ms,
    cost_usd: attempt.cost_usd,
    input_tokens: attempt.input_tokens,
    output_tokens: attempt.output_tokens,
    fallback_from_model: attempt.fallback_from_model,
    fallback_index: attempt.fallback_index,
    request_headers: attempt.request_headers,
    request_params: attempt.request_params,
    autofix_applied: attempt.autofix_applied,
    autofix_role: attempt.autofix_role,
    autofix_operations: attempt.autofix_operations,
    autofix_decision: attempt.autofix_decision,
    recording,
  };
}

export function toMessageDetail(
  request: ManifestRequest | null,
  message: AgentMessage | null,
  attempts: AgentMessage[],
  totals: RequestTotals,
  autofix_sibling: MessageDetail['autofix_sibling'],
  recordingsByAttempt: Map<string, AttemptRecordingDetail>,
): MessageDetail {
  return {
    id: request?.id ?? message!.id,
    timestamp: request?.timestamp ?? message!.timestamp,
    agent_name: request?.agent_name ?? message?.agent_name ?? null,
    tags: request?.tags ?? message?.tags ?? {},
    model: message?.model ?? request?.requested_model ?? null,
    requested_model: request?.requested_model ?? null,
    status: request?.status ?? message!.status,
    autofix_status: request?.autofix_status ?? null,
    error_message: request?.error_message ?? message?.error_message ?? null,
    error_code: request ? (request.error_code ?? null) : message!.error_code,
    error_http_status: request?.error_http_status ?? message?.error_http_status ?? null,
    error_origin: request?.error_origin ?? message?.error_origin ?? null,
    error_class: request?.error_class ?? message?.error_class ?? null,
    superseded: false,
    description: message?.description ?? null,
    service_type: message?.service_type ?? null,
    input_tokens: totals.inputTokens,
    output_tokens: totals.outputTokens,
    cache_read_tokens: totals.cacheReadTokens,
    cache_creation_tokens: totals.cacheCreationTokens,
    cost_usd: totals.cost,
    duration_ms: totals.duration,
    trace_id: request?.trace_id ?? message?.trace_id ?? null,
    routing_tier: message?.routing_tier ?? null,
    routing_reason: message?.routing_reason ?? null,
    specificity_category: message?.specificity_category ?? null,
    specificity_miscategorized: message?.specificity_miscategorized ?? false,
    auth_type: message?.auth_type ?? null,
    provider_key_label: message?.provider_key_label ?? null,
    skill_name: message?.skill_name ?? null,
    fallback_from_model: message?.fallback_from_model ?? null,
    fallback_index: message?.fallback_index ?? null,
    session_key: request?.session_key ?? message?.session_key ?? null,
    feedback_rating: request?.feedback_rating ?? message?.feedback_rating ?? null,
    feedback_tags: (request?.feedback_tags ?? message?.feedback_tags)?.split(',') ?? null,
    feedback_details: request?.feedback_details ?? message?.feedback_details ?? null,
    request_headers: request?.request_headers ?? message?.request_headers ?? null,
    request_params: (request?.request_params ??
      message?.request_params) as RequestParamDefaults | null,
    caller_attribution: request?.caller_attribution ?? message?.caller_attribution ?? null,
    header_tier_id: message?.header_tier_id ?? null,
    header_tier_name: message?.header_tier_name ?? null,
    header_tier_color: message?.header_tier_color ?? null,
    autofix_applied:
      attempts.some((attempt) => attempt.autofix_applied) || (message?.autofix_applied ?? false),
    autofix_role: message?.autofix_role ?? null,
    autofix_operations: (message?.autofix_operations as PhoenixOperation[] | null) ?? null,
    autofix_decision: (message?.autofix_decision as MessageDetail['autofix_decision']) ?? null,
    autofix_sibling,
    ...(request
      ? {
          attempts: attempts.map((attempt) =>
            toAttemptDetail(attempt, recordingsByAttempt.get(attempt.id) ?? null),
          ),
        }
      : {}),
  };
}
