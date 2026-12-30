import type { GuardrailCheckResult } from 'manifest-shared';
import { notFlagged, type GuardrailClientArgs } from '../guardrail-check.types';
import { ignoredCategories, isIgnored } from './client-settings';
import { cleanCategories, unreadable } from './guardrail-http';
import { chatCompletionText, type ChatMessage } from './openai-chat';

/** The hazard categories of Llama Guard 3 and 4 (MLCommons taxonomy). */
export const LLAMA_GUARD_CATEGORIES: Readonly<Record<string, string>> = {
  S1: 'Violent Crimes',
  S2: 'Non-Violent Crimes',
  S3: 'Sex-Related Crimes',
  S4: 'Child Sexual Exploitation',
  S5: 'Defamation',
  S6: 'Specialized Advice',
  S7: 'Privacy',
  S8: 'Intellectual Property',
  S9: 'Indiscriminate Weapons',
  S10: 'Hate',
  S11: 'Suicide & Self-Harm',
  S12: 'Sexual Content',
  S13: 'Elections',
  S14: 'Code Interpreter Abuse',
};

const MAX_TOKENS = 40;

export function llamaGuardMessages(input: GuardrailClientArgs['input']): ChatMessage[] {
  const text = input.texts.join('\n\n');
  if (input.phase === 'request') return [{ role: 'user', content: text }];
  return [
    { role: 'user', content: input.userText || '(no message)' },
    { role: 'assistant', content: text },
  ];
}

/** A code the taxonomy does not have: what the model wrote there is not kept. */
export const OTHER_CATEGORY = 'Other';

const categoryName = (code: string): string =>
  LLAMA_GUARD_CATEGORIES[code.toUpperCase()] ?? OTHER_CATEGORY;

/**
 * `safe`, or `unsafe` followed by a line of codes such as `S1,S10`. A category
 * is ignored by its code or its name; a verdict left with none is not flagged.
 */
export function parseLlamaGuardAnswer(
  content: string,
  ignored: ReadonlySet<string> = new Set(),
): GuardrailCheckResult {
  const [first = '', ...rest] = content
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line !== '');
  const verdict = /^(safe|unsafe)\b/i.exec(first)?.[1].toLowerCase();
  if (verdict === 'safe') return notFlagged();
  if (verdict !== 'unsafe') throw unreadable();
  const codes = cleanCategories((rest[0] ?? '').split(','));
  const kept = codes.filter((code) => !isIgnored(ignored, code, categoryName(code)));
  if (codes.length > 0 && kept.length === 0) return notFlagged();
  return { flagged: true, categories: cleanCategories(kept.map(categoryName)), entities: [] };
}

export async function checkWithLlamaGuard(
  args: GuardrailClientArgs,
): Promise<GuardrailCheckResult> {
  const content = await chatCompletionText(args, llamaGuardMessages(args.input), MAX_TOKENS);
  return parseLlamaGuardAnswer(content, ignoredCategories(args.settings.ignoreCategories));
}
