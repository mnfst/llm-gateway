import type { GuardrailClientArgs } from '../guardrail-check.types';
import { isRecord, postJson, unreadable, withoutTrailingSlash } from './guardrail-http';

export interface ChatMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

/**
 * Asks the model of an OpenAI-compatible endpoint and answers the text of its
 * first choice. Reasoning fields are ignored: only `message.content` counts.
 */
export async function chatCompletionText(
  args: GuardrailClientArgs,
  messages: ChatMessage[],
  maxTokens: number,
): Promise<string> {
  const answer = await postJson({
    fetchFn: args.fetchFn,
    url: `${withoutTrailingSlash(args.settings.baseUrl ?? '')}/chat/completions`,
    apiKey: args.apiKey,
    body: { model: args.settings.model, messages, max_tokens: maxTokens, temperature: 0 },
    signal: args.signal,
  });
  const choices = isRecord(answer) ? answer.choices : undefined;
  const first: unknown = Array.isArray(choices) ? choices[0] : undefined;
  const message = isRecord(first) ? first.message : undefined;
  const content = isRecord(message) ? message.content : undefined;
  if (typeof content !== 'string') throw unreadable();
  return content;
}
