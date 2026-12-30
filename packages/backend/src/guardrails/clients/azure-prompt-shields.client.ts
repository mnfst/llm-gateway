import type { GuardrailCheckResult } from 'manifest-shared';
import type { GuardrailClientArgs } from '../guardrail-check.types';
import { postToContentSafety } from './azure-content-safety-api';
import { isRecord, unreadable } from './guardrail-http';

export const PROMPT_ATTACK = 'Prompt attack';
export const DOCUMENT_ATTACK = 'Document attack';

export interface ShieldBody {
  userPrompt?: string;
  documents: string[];
}

/**
 * What the user wrote is read as the user's prompt; everything else (the
 * system prompt, what a tool answered, what the model wrote) as documents.
 * The check service sends at most five texts and 10,000 characters a call,
 * which is what Azure reads.
 */
export function shieldBody(input: GuardrailClientArgs['input']): ShieldBody {
  const fallback = input.phase === 'request' ? 'user' : 'assistant';
  const prompts: string[] = [];
  const documents: string[] = [];
  input.texts.forEach((text, index) => {
    const fromUser = (input.roles?.[index] ?? fallback) === 'user';
    (fromUser ? prompts : documents).push(text);
  });
  return prompts.length === 0 ? { documents } : { userPrompt: prompts.join('\n'), documents };
}

function attackDetected(analysis: unknown): boolean {
  if (!isRecord(analysis) || typeof analysis.attackDetected !== 'boolean') throw unreadable();
  return analysis.attackDetected;
}

/** Reads the verdict on everything that was sent: an answer that skips a part is unreadable. */
export function parseShieldAnswer(answer: unknown, sent: ShieldBody): GuardrailCheckResult {
  if (!isRecord(answer)) throw unreadable();
  const documents: unknown = answer.documentsAnalysis ?? [];
  if (!Array.isArray(documents) || documents.length < sent.documents.length) throw unreadable();
  const inPrompt = sent.userPrompt !== undefined && attackDetected(answer.userPromptAnalysis);
  const inDocuments = (documents as unknown[]).map((item) => attackDetected(item)).some(Boolean);
  const categories = [
    ...(inPrompt ? [PROMPT_ATTACK] : []),
    ...(inDocuments ? [DOCUMENT_ATTACK] : []),
  ];
  return { flagged: categories.length > 0, categories, entities: [] };
}

export async function checkWithAzurePromptShields(
  args: GuardrailClientArgs,
): Promise<GuardrailCheckResult> {
  const body = shieldBody(args.input);
  return parseShieldAnswer(await postToContentSafety(args, 'text:shieldPrompt', body), body);
}
