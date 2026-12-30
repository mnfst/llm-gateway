import type { DecisionInput, DecisionInputMessage } from 'manifest-shared';
import { GuardrailCheckError } from '../../guardrail-check.types';
import { isRecord, postJson, unreadable } from '../../clients/guardrail-http';
import type { DecisionClient } from './decision-client.types';
import { readModel, readUsage } from './decision-read';
import { fromAnswerMap, toQuestionMap } from './question-map';

const TYPESAFE_HOSTS: Readonly<Record<string, string>> = {
  '': 'https://api.typesafe.ai',
  us: 'https://api.us.typesafe.ai',
};

/** The System One endpoint of a connection; null when its region is not one TypeSafe has. */
export function typesafeEndpoint(settings: Record<string, string>): string | null {
  const region = (settings.region ?? '').trim();
  return Object.hasOwn(TYPESAFE_HOSTS, region) ? `${TYPESAFE_HOSTS[region]}/v1/systemone` : null;
}

/**
 * What a message says: its text, its JSON data kept as objects, or both in
 * their order. Adjacent texts are joined; images are left out.
 */
function messageContent(content: DecisionInputMessage['content']): unknown {
  if (typeof content === 'string') return content;
  const items: unknown[] = [];
  let textOpen = false;
  for (const part of content) {
    if (part.type === 'input_text') {
      if (textOpen) items[items.length - 1] = `${items[items.length - 1] as string}\n${part.text}`;
      else items.push(part.text);
      textOpen = true;
    } else if (part.type === 'input_json') {
      items.push(part.data);
      textOpen = false;
    }
  }
  if (items.length === 0) return '';
  return items.length === 1 ? items[0] : items;
}

/** The `state` the questions are about: the text as it is, or the messages. */
export function typesafeState(input: DecisionInput): unknown {
  if (typeof input === 'string') return input;
  return input.map((message) => ({
    role: message.role,
    content: messageContent(message.content),
  }));
}

export const askTypesafeJev: DecisionClient = async (args) => {
  const { request } = args;
  const url = typesafeEndpoint(args.settings);
  if (url === null || !args.apiKey) throw new GuardrailCheckError('invalid_settings');
  const { questions, keys } = toQuestionMap(request.questions);
  const answer = await postJson({
    fetchFn: args.fetchFn,
    url,
    apiKey: args.apiKey,
    body: { model: request.model, state: typesafeState(request.input), questions },
    signal: args.signal,
  });
  if (!isRecord(answer)) throw unreadable();
  const usage = isRecord(answer.usage) ? answer.usage : {};
  return {
    model: readModel(answer.model, request.model),
    answers: fromAnswerMap(request.questions, keys, answer.answers),
    // The answer has no total.
    usage: readUsage(usage.input_tokens, usage.output_tokens),
  };
};
