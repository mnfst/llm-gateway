import { randomUUID } from 'crypto';
import type { ProxyApiMode } from '../proxy/proxy-types';
import { isObject, type Json } from './workflow-response-events';

/**
 * The answer the caller gets in place of the model's when a step placed after
 * the model stops it, in the caller's own API format, whole or as a stream.
 */
const DEFAULT_MODEL = 'manifest';
const BLOCKED_ITEM_ID = 'msg_blocked';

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
