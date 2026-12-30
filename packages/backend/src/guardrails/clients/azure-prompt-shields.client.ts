import type { GuardrailCheckResult } from 'manifest-shared';
import type { GuardrailClientArgs } from '../guardrail-check.types';
import { AZURE_TEXT_MAX_CHARS, postToContentSafety } from './azure-content-safety-api';
import { isRecord, unreadable } from './guardrail-http';
import { cutText } from './text-chunks';

const MAX_DOCUMENTS = 5;
export const PROMPT_ATTACK = 'Prompt attack';
export const DOCUMENT_ATTACK = 'Document attack';

export interface ShieldBody {
  userPrompt?: string;
  documents: string[];
}

/**
 * The last documents Azure takes in one call, cut so that together they hold
 * 10,000 characters at most. A short one leaves its room to the longer ones.
 */
export function fitDocuments(texts: string[]): string[] {
  const documents = texts.slice(-MAX_DOCUMENTS);
  const shortestFirst = documents
    .map((_, index) => index)
    .sort((a, b) => documents[a].length - documents[b].length);
  let room = AZURE_TEXT_MAX_CHARS;
  shortestFirst.forEach((index, rank) => {
    documents[index] = cutText(documents[index], Math.floor(room / (documents.length - rank)));
    room -= documents[index].length;
  });
  return documents;
}

/**
 * A request is read as the user's message, the last text, after the earlier
 * texts as documents. An answer is read as a document, after what the user
 * wrote when it is known.
 */
export function shieldBody(input: GuardrailClientArgs['input']): ShieldBody {
  if (input.phase === 'request') {
    const last = input.texts[input.texts.length - 1] ?? '';
    return {
      userPrompt: cutText(last, AZURE_TEXT_MAX_CHARS),
      documents: fitDocuments(input.texts.slice(0, -1)),
    };
  }
  const documents = fitDocuments(input.texts);
  if (!input.userText) return { documents };
  return { userPrompt: cutText(input.userText, AZURE_TEXT_MAX_CHARS), documents };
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
