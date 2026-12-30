/**
 * Why a step could not get an answer from its guardrail or its decision
 * model, in plain words. A run keeps a short code; nobody should have to read it.
 */
const FAILURE_WORDS: Record<string, string> = {
  timeout: 'no answer in time',
  network: 'could not be reached',
  circuit_open: 'paused after repeated failures',
  too_long: 'text too long to check',
  unreadable: 'answer not understood',
  unlocated: 'values not found in the text',
  invalid_settings: 'settings refused',
  not_found: 'no longer connected',
  model_not_found: 'model not found',
  no_guardrail: 'no guardrail chosen',
  no_decision_model: 'no decision model chosen',
  no_model: 'no model chosen',
  http_401: 'key refused',
  http_403: 'key refused',
  http_408: 'no answer in time',
  http_429: 'too many calls',
};

export function failureWords(reason: string): string {
  const known = FAILURE_WORDS[reason];
  if (known) return known;
  const status = /^http_(\d{3})$/.exec(reason)?.[1];
  if (!status) return 'failed';
  return status.startsWith('5') ? 'service error' : `refused (HTTP ${status})`;
}
