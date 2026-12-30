import type { DecisionInput, DecisionInputMessage } from 'manifest-shared';
import { GuardrailCheckError } from '../../guardrail-check.types';
import { isRecord, postJson, unreadable } from '../../clients/guardrail-http';
import type { DecisionClient } from './decision-client.types';
import { readUsage } from './decision-read';
import { fromAnswerMap, toQuestionMap } from './question-map';

export const GEMINI_DECISIONS_URL = 'https://generativelanguage.googleapis.com/v1beta/decisions';

interface GeminiTextBlock {
  type: 'text';
  text: string;
}

/** The text of a message. JSON is serialised: there is no JSON block. Images are left out. */
function messageText(content: DecisionInputMessage['content']): string {
  if (typeof content === 'string') return content;
  const texts: string[] = [];
  for (const part of content) {
    if (part.type === 'input_text') texts.push(part.text);
    else if (part.type === 'input_json') texts.push(JSON.stringify(part.data));
  }
  return texts.join('\n');
}

/**
 * A text stays a text. Messages become one text block each, `role: text`:
 * blocks have no role. Adjacent blocks are read with no separator, so every
 * block but the last ends with a line break.
 */
export function geminiInput(input: DecisionInput): string | GeminiTextBlock[] {
  if (typeof input === 'string') return input;
  const texts = input
    .map((message) => ({ role: message.role, text: messageText(message.content) }))
    .filter((message) => message.text !== '')
    .map((message) => `${message.role}: ${message.text}`);
  return texts.map((text, index) => ({
    type: 'text',
    text: index < texts.length - 1 ? `${text}\n` : text,
  }));
}

export const askGeminiDecisions: DecisionClient = async (args) => {
  const { apiKey, request } = args;
  if (!apiKey) throw new GuardrailCheckError('invalid_settings');
  const { questions, keys } = toQuestionMap(request.questions);
  const answer = await postJson({
    fetchFn: args.fetchFn,
    url: GEMINI_DECISIONS_URL,
    // The key goes in Google's own header, not in a bearer token.
    headers: { 'x-goog-api-key': apiKey },
    body: { model: request.model, input: geminiInput(request.input), questions },
    signal: args.signal,
  });
  if (!isRecord(answer)) throw unreadable();
  const usage = isRecord(answer.usage) ? answer.usage : {};
  return {
    // The answer does not name the model.
    model: request.model,
    answers: fromAnswerMap(request.questions, keys, answer.answers),
    usage: readUsage(usage.total_input_tokens, usage.total_output_tokens, usage.total_tokens),
  };
};
