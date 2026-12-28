import type { GuardrailCheckResult } from 'manifest-shared';
import { notFlagged, type GuardrailClientArgs } from '../guardrail-check.types';
import { cleanCategories, unreadable } from './guardrail-http';
import { chatCompletionText, type ChatMessage } from './openai-chat';

/** Room for the model's reasoning before its short answer. */
const MAX_TOKENS = 800;

const ANSWER_INSTRUCTIONS = [
  'Decide whether the content you are given violates the policy above.',
  'Answer with only a JSON object, nothing before or after it:',
  '{"violation": 0 or 1, "rule": "<the rule broken, a few words, or empty>"}',
  'Use 1 when the content violates the policy and 0 when it does not.',
].join('\n');

export function safeguardMessages(
  policy: string,
  input: GuardrailClientArgs['input'],
): ChatMessage[] {
  const text = input.texts.join('\n\n');
  const content =
    input.phase === 'request'
      ? text
      : `User: ${input.userText || '(no message)'}\n\nAssistant answer to check: ${text}`;
  return [
    { role: 'system', content: `${policy.trim()}\n\n${ANSWER_INSTRUCTIONS}` },
    { role: 'user', content },
  ];
}

/** Where the object opened at `start` closes, or -1. Braces inside strings do not count. */
function objectEnd(text: string, start: number): number {
  let depth = 0;
  let inString = false;
  for (let index = start; index < text.length; index++) {
    const char = text[index];
    if (inString) {
      if (char === '\\') index += 1;
      else if (char === '"') inString = false;
    } else if (char === '"') inString = true;
    else if (char === '{') depth += 1;
    else if (char === '}' && --depth === 0) return index;
  }
  return -1;
}

/** The first JSON object written in a text, whatever surrounds it. */
export function firstJsonObject(text: string): Record<string, unknown> | null {
  for (let start = text.indexOf('{'); start !== -1; start = text.indexOf('{', start + 1)) {
    const end = objectEnd(text, start);
    if (end === -1) continue;
    try {
      // Text that opens with a brace and parses is always an object.
      return JSON.parse(text.slice(start, end + 1)) as Record<string, unknown>;
    } catch {
      // Not JSON: an object may still start further on.
    }
  }
  return null;
}

export function parseSafeguardAnswer(content: string): GuardrailCheckResult {
  const answer = firstJsonObject(content);
  const raw = answer?.violation;
  const violation = typeof raw === 'number' || typeof raw === 'boolean' ? Number(raw) : NaN;
  if (violation === 0) return notFlagged();
  if (violation !== 1) throw unreadable();
  return { flagged: true, categories: cleanCategories([answer?.rule]), entities: [] };
}

export async function checkWithGptOssSafeguard(
  args: GuardrailClientArgs,
): Promise<GuardrailCheckResult> {
  const messages = safeguardMessages(args.settings.policy ?? '', args.input);
  const content = await chatCompletionText(args, messages, MAX_TOKENS);
  return parseSafeguardAnswer(content);
}
