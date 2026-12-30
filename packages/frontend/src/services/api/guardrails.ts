import type {
  GuardrailConnection,
  GuardrailConnectionInput,
  GuardrailTestResult,
} from 'manifest-shared';
import { fetchJson, fetchMutate } from './core.js';

export type { GuardrailConnection, GuardrailConnectionInput, GuardrailTestResult };

/** What an edit may change. An omitted `api_key` keeps the stored key. */
export type GuardrailConnectionUpdate = Partial<
  Pick<GuardrailConnectionInput, 'name' | 'settings' | 'api_key'>
>;

export interface GuardrailTestInput {
  text: string;
  phase?: 'request' | 'response';
  /** The yes/no question a decision model is asked about the text. Ignored by a guardrail. */
  question?: string;
}

const JSON_HEADERS = { 'Content-Type': 'application/json' };

// Every write is started from a dialog that shows the refusal next to the
// button that caused it, so none of them also raises a toast.
const SILENT = { silent: true };

const guardrailPath = (id: string, suffix = '') => `/guardrails/${encodeURIComponent(id)}${suffix}`;

/** The guardrails and decision models the account connected. Never cached: the pages edit what they read. */
export function listGuardrails() {
  return fetchJson<GuardrailConnection[]>('/guardrails', undefined, { cache: false });
}

export function createGuardrail(input: GuardrailConnectionInput) {
  return fetchMutate<GuardrailConnection>(
    '/guardrails',
    { method: 'POST', headers: JSON_HEADERS, body: JSON.stringify(input) },
    SILENT,
  );
}

export function updateGuardrail(id: string, changes: GuardrailConnectionUpdate) {
  return fetchMutate<GuardrailConnection>(
    guardrailPath(id),
    { method: 'PATCH', headers: JSON_HEADERS, body: JSON.stringify(changes) },
    SILENT,
  );
}

/** Refused with the server's sentence while a key's workflow still uses the guardrail. */
export async function deleteGuardrail(id: string): Promise<void> {
  await fetchMutate<unknown>(guardrailPath(id), { method: 'DELETE' }, SILENT);
}

/** Runs the guardrail once on a sample text, or asks the decision model one question about it. */
export function testGuardrail(id: string, input: GuardrailTestInput) {
  return fetchMutate<GuardrailTestResult>(
    guardrailPath(id, '/test'),
    { method: 'POST', headers: JSON_HEADERS, body: JSON.stringify(input) },
    SILENT,
  );
}
