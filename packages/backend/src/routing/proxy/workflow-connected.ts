import type { DecisionService } from '../../guardrails/decisions/decision.service';
import type { GuardrailCheckService } from '../../guardrails/guardrail-check.service';
import { GuardrailCheckError } from '../../guardrails/guardrail-check.types';
import type { WorkflowDecide, WorkflowGuardrailCheck } from '../workflow/workflow-steps';

/** A failure of a connected service, as the short reason the trace keeps. */
function reasonOf(error: unknown): Error {
  return new Error(error instanceof GuardrailCheckError ? error.reason : 'error');
}

/**
 * Calls a guardrail of the account. A failure comes back as a short reason.
 * `signal` drops the call when the caller of the request is gone.
 */
export function guardrailCheck(
  guardrails: GuardrailCheckService,
  tenantId: string,
  signal?: AbortSignal,
): WorkflowGuardrailCheck {
  return async (ref, question) => {
    try {
      const options = { timeoutMs: ref.timeoutMs, signal };
      return await guardrails.check(tenantId, ref.id, question, options);
    } catch (error) {
      throw reasonOf(error);
    }
  };
}

/** Asks a decision model of the account one question. A failure comes back as a short reason. */
export function decisionAsk(
  decisions: DecisionService,
  tenantId: string,
  signal?: AbortSignal,
): WorkflowDecide {
  return async (ref, question, input) => {
    try {
      const ask = { model: ref.model, input, questions: [question] };
      const options = { timeoutMs: ref.timeoutMs, signal };
      const response = await decisions.decide(tenantId, ref.id, ask, options);
      return {
        answer: response.answers[0] ?? null,
        model: response.model || ref.model,
        tokens: response.usage?.total_tokens,
        usage: response.usage && {
          inputTokens: response.usage.input_tokens,
          outputTokens: response.usage.output_tokens,
        },
      };
    } catch (error) {
      throw reasonOf(error);
    }
  };
}
