import type { DecisionRequest, DecisionResponse } from 'manifest-shared';
import type { GuardrailFetch } from '../../guardrail-check.types';

/** What a decision client gets: the connection, the request and how to call out. */
export interface DecisionClientArgs {
  settings: Record<string, string>;
  apiKey: string | null;
  /** In the Decisions format, with the model id the service expects. */
  request: DecisionRequest;
  signal: AbortSignal;
  fetchFn: GuardrailFetch;
}

/** Asks one service and answers in the Decisions format. Throws a `GuardrailCheckError`. */
export type DecisionClient = (args: DecisionClientArgs) => Promise<DecisionResponse>;
