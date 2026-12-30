import type { ProxyApiMode } from '../proxy/proxy-types';
import { readRequestTexts } from './workflow-body-text';
import { isObject, type Json } from './workflow-response-events';

/**
 * The answer of the model, for a guardrail placed after it: everything the
 * caller would be given to read (text, refusals, readable reasoning, what the
 * model asks its tools), read from the answer in the caller's own API format.
 * Reading never throws: a shape it does not know is skipped.
 */
function objects(value: unknown): Json[] {
  return Array.isArray(value) ? value.filter(isObject) : [];
}

/** The texts among the values, empty ones dropped, one per line. */
function joined(values: unknown[]): string {
  return values
    .filter((value): value is string => typeof value === 'string' && value !== '')
    .join('\n');
}

/**
 * An answer holds what a request holds when the caller sends it back, so it
 * is read the same way: one reader for both, and nothing one of them skips.
 */
function readAs(body: Json, apiMode: ProxyApiMode): string[] {
  return readRequestTexts(body, apiMode).map((entry) => entry.text);
}

function chatTexts(json: Json): unknown[] {
  const messages = objects(json.choices).map((choice) => choice.message);
  return readAs({ messages: messages.filter(isObject) }, 'chat_completions');
}

function messagesTexts(json: Json): unknown[] {
  // Reasoning the caller is shown. In a request it is left alone, as it is signed.
  const thinking = objects(json.content).map((block) => block.thinking);
  const message = { role: 'assistant', content: json.content };
  return [...thinking, ...readAs({ messages: [message] }, 'messages')];
}

function responsesTexts(json: Json): unknown[] {
  const items = objects(json.output);
  const reasoning = items
    .filter((item) => item.type === 'reasoning')
    .flatMap((item) => [...objects(item.summary), ...objects(item.content)])
    .map((part) => part.text);
  const input = items.filter((item) => item.type !== 'reasoning');
  return [...reasoning, ...readAs({ input }, 'responses')];
}

const ANSWER_READERS: Record<ProxyApiMode, (json: Json) => unknown[]> = {
  chat_completions: chatTexts,
  messages: messagesTexts,
  responses: responsesTexts,
};

/** Everything the model wrote in an answer that was not streamed, one text per line. */
export function readAnswerText(json: unknown, apiMode: ProxyApiMode): string {
  return isObject(json) ? joined(ANSWER_READERS[apiMode](json)) : '';
}

/** A piece of a streamed text, under a key that names the text it belongs to. */
type Delta = [key: string, text: unknown];

/** The fields of a streamed Chat Completions message that carry text. */
const CHAT_DELTA_FIELDS = ['content', 'refusal', 'reasoning_content', 'reasoning'] as const;

function chatDeltas(data: Json): Delta[] {
  return objects(data.choices).flatMap((choice) => {
    const delta = isObject(choice.delta) ? choice.delta : {};
    const prefix = String(choice.index ?? 0);
    const calls = objects(delta.tool_calls).flatMap((call): Delta[] => {
      const key = `${prefix}:tool:${String(call.index ?? 0)}`;
      const args = isObject(call.function) ? call.function.arguments : undefined;
      const input = isObject(call.custom) ? call.custom.input : undefined;
      return [
        [key, args],
        [`${key}:custom`, input],
      ];
    });
    // The form tool calls had before `tool_calls`, and what a spoken answer says.
    const legacy = isObject(delta.function_call) ? delta.function_call.arguments : undefined;
    const spoken = isObject(delta.audio) ? delta.audio.transcript : undefined;
    const fields = CHAT_DELTA_FIELDS.map((field): Delta => [`${prefix}:${field}`, delta[field]]);
    return [...fields, ...calls, [`${prefix}:function`, legacy], [`${prefix}:audio`, spoken]];
  });
}

/** The pieces of an Anthropic content block: its text, its reasoning, the input of a tool call. */
const MESSAGES_DELTA_FIELDS: Readonly<Record<string, string>> = {
  text_delta: 'text',
  thinking_delta: 'thinking',
  input_json_delta: 'partial_json',
};

function messagesDeltas(data: Json): Delta[] {
  // A content block holds one kind of delta, so its index names the text.
  const key = String(data.index ?? 0);
  if (data.type === 'content_block_start' && isObject(data.content_block)) {
    // A block that comes whole (what a built-in tool found) or starts with some text.
    const message = { role: 'assistant', content: [data.content_block] };
    return [[`${key}:start`, joined(readAs({ messages: [message] }, 'messages'))]];
  }
  const delta = isObject(data.delta) ? data.delta : null;
  if (data.type !== 'content_block_delta' || !delta) return [];
  const field = MESSAGES_DELTA_FIELDS[String(delta.type)];
  return field ? [[key, delta[field]]] : [];
}

/** Every piece of text of a Responses stream. Sound comes as base64: only what it says is read. */
const RESPONSES_DELTA_RE = /^response\.(?!audio\.delta$)[a-z_.]+\.delta$/;

function responsesDeltas(data: Json): Delta[] {
  const type = String(data.type ?? '');
  if (!RESPONSES_DELTA_RE.test(type)) return [];
  const { item_id: item, output_index: output, content_index: part } = data;
  return [[[type, item ?? '', output ?? '', part ?? ''].join('|'), data.delta]];
}

const STREAM_READERS: Record<ProxyApiMode, (data: Json) => Delta[]> = {
  chat_completions: chatDeltas,
  messages: messagesDeltas,
  responses: responsesDeltas,
};

function parseObject(text: string): Json | null {
  try {
    const parsed: unknown = JSON.parse(text);
    return isObject(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

/** The JSON payloads of a stream. Comments, `[DONE]` and unreadable data are skipped. */
function streamPayloads(sse: string): Json[] {
  return sse.split(/\r?\n\r?\n/).flatMap((block) => {
    const lines = block
      .split(/\r?\n/)
      .filter((line) => line.startsWith('data:'))
      .map((line) => line.slice(5).replace(/^ /, ''));
    const whole = parseObject(lines.join('\n'));
    if (whole) return [whole];
    // Events that came without a blank line between them: one payload per line.
    return lines.map(parseObject).filter((data): data is Json => data !== null);
  });
}

/**
 * The same as `readAnswerText`, for all the bytes of a streamed answer. The
 * deltas of one text (a content part, the arguments of one tool call) are
 * put back together, and the texts come one per line in the order they began.
 */
export function readStreamAnswerText(sse: string, apiMode: ProxyApiMode): string {
  const read = STREAM_READERS[apiMode];
  const texts = new Map<string, string>();
  for (const data of streamPayloads(sse)) {
    for (const [key, text] of read(data)) {
      if (typeof text === 'string') texts.set(key, (texts.get(key) ?? '') + text);
    }
  }
  return joined([...texts.values()]);
}
