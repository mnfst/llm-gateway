import { randomUUID } from 'crypto';
import type { ProxyApiMode } from '../proxy/proxy-types';
import { isObject, type Json } from './workflow-response-events';

/**
 * The answer of the model, for a guardrail placed after it: what the model
 * wrote, read from the answer in the caller's own API format, and the answer
 * the caller gets in its place when a guardrail stops it. Reading never
 * throws: a shape it does not know is skipped. Reasoning is left out.
 */
const DEFAULT_MODEL = 'manifest';
const BLOCKED_ITEM_ID = 'msg_blocked';

function objects(value: unknown): Json[] {
  return Array.isArray(value) ? value.filter(isObject) : [];
}

/** The texts among the values, empty ones dropped, one per line. */
function joined(values: unknown[]): string {
  return values
    .filter((value): value is string => typeof value === 'string' && value !== '')
    .join('\n');
}

function jsonText(value: unknown): unknown {
  try {
    return JSON.stringify(value);
  } catch {
    return undefined;
  }
}

function chatTexts(json: Json): unknown[] {
  return objects(json.choices).flatMap((choice) => {
    const message = isObject(choice.message) ? choice.message : {};
    const texts =
      typeof message.content === 'string'
        ? [message.content]
        : objects(message.content)
            .filter((part) => part.type === 'text')
            .map((part) => part.text);
    const calls = objects(message.tool_calls).map((call) =>
      isObject(call.function) ? call.function.arguments : undefined,
    );
    return [...texts, ...calls];
  });
}

function messagesTexts(json: Json): unknown[] {
  return objects(json.content).map((block) => {
    if (block.type === 'text') return block.text;
    return block.type === 'tool_use' ? jsonText(block.input) : undefined;
  });
}

function responsesTexts(json: Json): unknown[] {
  return objects(json.output).flatMap((item) => {
    if (item.type === 'function_call') return [item.arguments];
    if (item.type !== 'message') return [];
    return objects(item.content)
      .filter((part) => part.type === 'output_text')
      .map((part) => part.text);
  });
}

const ANSWER_READERS: Record<ProxyApiMode, (json: Json) => unknown[]> = {
  chat_completions: chatTexts,
  messages: messagesTexts,
  responses: responsesTexts,
};

/**
 * Everything the model wrote in an answer that was not streamed: its text and
 * the arguments of its tool calls, one per line.
 */
export function readAnswerText(json: unknown, apiMode: ProxyApiMode): string {
  return isObject(json) ? joined(ANSWER_READERS[apiMode](json)) : '';
}

/** A piece of a streamed text, under a key that names the text it belongs to. */
type Delta = [key: string, text: unknown];

function chatDeltas(data: Json): Delta[] {
  return objects(data.choices).flatMap((choice) => {
    const delta = isObject(choice.delta) ? choice.delta : {};
    const prefix = String(choice.index ?? 0);
    const calls = objects(delta.tool_calls).map((call): Delta => {
      const args = isObject(call.function) ? call.function.arguments : undefined;
      return [`${prefix}:tool:${String(call.index ?? 0)}`, args];
    });
    return [[`${prefix}:text`, delta.content], ...calls];
  });
}

function messagesDeltas(data: Json): Delta[] {
  const delta = isObject(data.delta) ? data.delta : null;
  if (data.type !== 'content_block_delta' || !delta) return [];
  // A content block holds one kind of delta, so its index names the text.
  const key = String(data.index ?? 0);
  if (delta.type === 'text_delta') return [[key, delta.text]];
  return delta.type === 'input_json_delta' ? [[key, delta.partial_json]] : [];
}

const RESPONSES_DELTA_RE = /^response\.(output_text|function_call_arguments)\.delta$/;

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

const now = (): number => Math.floor(Date.now() / 1000);

const NEW_ID: Record<ProxyApiMode, () => string> = {
  chat_completions: () => `chatcmpl-manifest-${randomUUID()}`,
  messages: () => `msg_${randomUUID().replace(/-/g, '')}`,
  responses: () => `resp_${randomUUID().replace(/-/g, '')}`,
};

function blockedPart(message: string): Json {
  return { type: 'output_text', text: message, annotations: [] };
}

function blockedItem(message: string): Json {
  const content = [blockedPart(message)];
  return { type: 'message', id: BLOCKED_ITEM_ID, status: 'completed', role: 'assistant', content };
}

function blockedChat(original: Json, message: string): Json {
  const reply = { role: 'assistant', content: message };
  return {
    id: NEW_ID.chat_completions(),
    object: 'chat.completion',
    created: now(),
    model: DEFAULT_MODEL,
    ...original,
    choices: [{ index: 0, message: reply, finish_reason: 'content_filter' }],
  };
}

function blockedMessage(original: Json, message: string): Json {
  return {
    id: NEW_ID.messages(),
    type: 'message',
    role: 'assistant',
    model: DEFAULT_MODEL,
    usage: { input_tokens: 0, output_tokens: 0 },
    ...original,
    content: [{ type: 'text', text: message }],
    stop_reason: 'end_turn',
    stop_sequence: null,
  };
}

function blockedResponse(original: Json, message: string): Json {
  return {
    id: NEW_ID.responses(),
    object: 'response',
    created_at: now(),
    model: DEFAULT_MODEL,
    ...original,
    status: 'completed',
    output: [blockedItem(message)],
    // The answer is whole now, whatever cut the one it replaces.
    ...('incomplete_details' in original ? { incomplete_details: null } : {}),
    ...('output_text' in original ? { output_text: message } : {}),
  };
}

const BLOCKED_ANSWERS: Record<ProxyApiMode, (original: Json, message: string) => Json> = {
  chat_completions: blockedChat,
  messages: blockedMessage,
  responses: blockedResponse,
};

/**
 * The answer the caller gets when a guardrail stops the model's: the same
 * envelope (id, model, usage…), one assistant text, the message, and no tool
 * call. Without an answer to start from, the smallest valid one of that API.
 */
export function blockedAnswerJson(original: unknown, apiMode: ProxyApiMode, message: string): Json {
  return BLOCKED_ANSWERS[apiMode](isObject(original) ? original : {}, message);
}

function sseEvent(name: string | null, data: Json): string {
  return `${name === null ? '' : `event: ${name}\n`}data: ${JSON.stringify(data)}\n\n`;
}

function namedEvents(events: Json[]): string {
  return events.map((data) => sseEvent(String(data.type), data)).join('');
}

function chatStream(message: string, id: string, model: string): string {
  const head = { id, object: 'chat.completion.chunk', created: now(), model };
  const chunk = (delta: Json, finish: string | null): string =>
    sseEvent(null, { ...head, choices: [{ index: 0, delta, finish_reason: finish }] });
  const first = chunk({ role: 'assistant', content: message }, null);
  return `${first}${chunk({}, 'content_filter')}data: [DONE]\n\n`;
}

function messagesStream(message: string, id: string, model: string): string {
  // The message as it starts: empty, not stopped yet, no token counted.
  const start = { ...blockedMessage({ id, model }, ''), content: [], stop_reason: null };
  const end = { stop_reason: 'end_turn', stop_sequence: null };
  return namedEvents([
    { type: 'message_start', message: start },
    { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } },
    { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: message } },
    { type: 'content_block_stop', index: 0 },
    { type: 'message_delta', delta: end, usage: { output_tokens: 0 } },
    { type: 'message_stop' },
  ]);
}

function responsesStream(message: string, id: string, model: string): string {
  const item = blockedItem(message);
  const opened = { ...item, status: 'in_progress', content: [] };
  const at = { item_id: BLOCKED_ITEM_ID, output_index: 0, content_index: 0 };
  const completed = blockedResponse({ id, model }, message);
  const response = { ...completed, status: 'in_progress', output: [] };
  const events: Json[] = [
    { type: 'response.created', response },
    { type: 'response.in_progress', response },
    { type: 'response.output_item.added', output_index: 0, item: opened },
    { type: 'response.content_part.added', ...at, part: blockedPart('') },
    { type: 'response.output_text.delta', ...at, delta: message },
    { type: 'response.output_text.done', ...at, text: message },
    { type: 'response.content_part.done', ...at, part: blockedPart(message) },
    { type: 'response.output_item.done', output_index: 0, item },
    { type: 'response.completed', response: completed },
  ];
  return namedEvents(events.map((data, index) => ({ ...data, sequence_number: index })));
}

const BLOCKED_STREAMS: Record<ProxyApiMode, typeof chatStream> = {
  chat_completions: chatStream,
  messages: messagesStream,
  responses: responsesStream,
};

/** A whole stream that gives the message as the answer, in the event order an SDK expects. */
export function blockedAnswerStream(
  apiMode: ProxyApiMode,
  message: string,
  meta: { id?: string; model?: string },
): string {
  const id = meta.id || NEW_ID[apiMode]();
  return BLOCKED_STREAMS[apiMode](message, id, meta.model || DEFAULT_MODEL);
}
