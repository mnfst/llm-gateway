import type { ProxyApiMode } from '../proxy/proxy-types';
import { isObject, visitDeep, visitField, visitJsonField, type Json } from './workflow-json-text';

/**
 * Reads and rewrites the text of a request body, in the three API shapes the
 * gateway accepts (Chat Completions, Responses, Anthropic Messages).
 *
 * "Text" is what a person or a tool wrote and a provider would read: system
 * prompts, message contents, tool calls and tool results, in every shape a
 * provider accepts them (a part without a type, a plain string in a list, an
 * item of a type added since). Left alone, on purpose: the definitions of the
 * tools (the developer's own text), images, audio and files (nothing here
 * reads them), signed or encrypted reasoning (changing it breaks its
 * signature), the names of messages and every setting of the request.
 */
export type TextRole = 'system' | 'user' | 'assistant' | 'tool';

export interface RequestText {
  role: TextRole;
  /** Position of the message the text belongs to; -1 for a top-level system prompt. */
  message: number;
  text: string;
}

/** Called with every text; what it returns replaces the text. */
export type TextVisitor = (text: string, role: TextRole, message: number) => string;

const JSON_START_RE = /^\s*[{[]/;

/**
 * A text field. What a tool answered is often JSON as text: its values are
 * then visited without their escapes, like the arguments of a tool call.
 */
function visitText(holder: Json, key: string, visit: (t: string) => string, tool: boolean): void {
  const value = holder[key];
  if (tool && typeof value === 'string' && JSON_START_RE.test(value)) {
    return visitJsonField(holder, key, visit);
  }
  visitField(holder, key, visit);
}

/** Parts that hold no text to read: a picture, a sound, a file, reasoning only its provider reads. */
const OPAQUE_PART_TYPES = new Set([
  'image',
  'image_url',
  'input_image',
  'input_audio',
  'audio',
  'file',
  'input_file',
  'thinking',
  'redacted_thinking',
  'container_upload',
]);

/**
 * One part of a content. Its type is not trusted to say where its text is:
 * whatever field a provider reads text from is visited, so a part without a
 * type, or of a type added since, is read like the others.
 */
function visitPart(part: Json, visit: (text: string) => string, tool: boolean): void {
  if (OPAQUE_PART_TYPES.has(String(part.type))) return;
  visitText(part, 'text', visit, tool);
  visitField(part, 'refusal', visit);
  visitField(part, 'title', visit);
  visitField(part, 'context', visit);
  // What the model asked a tool (Anthropic), and what the tool answered.
  if (isObject(part.input) || Array.isArray(part.input)) visitDeep(part, 'input', visit);
  else visitField(part, 'input', visit);
  // What a part holds in turn is what a tool or a document gave.
  visitContent(part, 'content', visit, true);
  // Anthropic: a document given as text. One given as a file or a link is left alone.
  if (isObject(part.source)) {
    if (part.source.type === 'text') visitField(part.source, 'data', visit);
    else visitContent(part.source, 'content', visit);
  }
}

/**
 * A content that is a string, or a list of parts some of which are text.
 * `tool` marks what a tool answered.
 */
function visitContent(
  holder: Json,
  key: string,
  visit: (text: string) => string,
  tool = false,
): void {
  const content = holder[key];
  if (typeof content === 'string') return visitText(holder, key, visit, tool);
  if (isObject(content)) return visitPart(content, visit, tool);
  if (!Array.isArray(content)) return;
  content.forEach((part, index) => {
    if (isObject(part)) visitPart(part, visit, tool);
    else if (typeof part === 'string' && part !== '') content[index] = visit(part);
  });
}

function roleOf(value: unknown): TextRole {
  if (value === 'system' || value === 'developer') return 'system';
  if (value === 'assistant') return 'assistant';
  if (value === 'tool' || value === 'function') return 'tool';
  return 'user';
}

function visitChatMessages(body: Json, visit: TextVisitor): void {
  if (!Array.isArray(body.messages)) return;
  body.messages.forEach((message, index) => {
    if (!isObject(message)) return;
    const role = roleOf(message.role);
    const on = (text: string) => visit(text, role, index);
    visitContent(message, 'content', on, role === 'tool');
    // Readable reasoning the caller sends back: it was restored in the answer.
    visitField(message, 'reasoning_content', on);
    visitField(message, 'reasoning', on);
    visitField(message, 'refusal', on);
    // What a spoken answer says.
    if (isObject(message.audio)) visitField(message.audio, 'transcript', on);
    if (Array.isArray(message.tool_calls)) {
      for (const call of message.tool_calls) {
        if (!isObject(call)) continue;
        if (isObject(call.function)) visitJsonField(call.function, 'arguments', on);
        if (isObject(call.custom)) visitField(call.custom, 'input', on);
      }
    }
    // The form tool calls had before `tool_calls`.
    if (isObject(message.function_call)) visitJsonField(message.function_call, 'arguments', on);
  });
}

/**
 * Responses: the readable summary of a reasoning item the caller sends back.
 * One that comes with encrypted content was not restored in the answer, so it
 * still holds its placeholders and is left alone.
 */
function visitReasoningSummary(item: Json, visit: (text: string) => string): void {
  if (item.encrypted_content || !Array.isArray(item.summary)) return;
  for (const part of item.summary) {
    if (isObject(part)) visitField(part, 'text', visit);
  }
}

/** An item of a type this file does not name: every field a provider reads text from. */
function visitOtherItem(item: Json, visit: (text: string) => string): void {
  visitJsonField(item, 'arguments', visit);
  if (isObject(item.input) || Array.isArray(item.input)) visitDeep(item, 'input', visit);
  else visitField(item, 'input', visit);
  visitContent(item, 'output', visit, true);
  visitContent(item, 'content', visit, true);
  visitField(item, 'text', visit);
  // What a built-in tool was asked (a search, a command) and what it found.
  for (const key of ['action', 'queries', 'results']) visitDeep(item, key, visit);
}

function visitResponsesItem(item: Json, index: number, visit: TextVisitor): void {
  const as = (role: TextRole) => (text: string) => visit(text, role, index);
  if (item.type === 'function_call') visitJsonField(item, 'arguments', as('assistant'));
  else if (item.type === 'custom_tool_call') visitField(item, 'input', as('assistant'));
  else if (item.type === 'function_call_output' || item.type === 'custom_tool_call_output') {
    visitContent(item, 'output', as('tool'), true);
  } else if (item.type === 'reasoning') visitReasoningSummary(item, as('assistant'));
  else if (item.type === undefined || item.type === 'message') {
    visitContent(item, 'content', as(roleOf(item.role)));
  } else if (item.type !== 'item_reference') visitOtherItem(item, as('tool'));
}

function visitResponsesInput(body: Json, visit: TextVisitor): void {
  visitField(body, 'instructions', (text) => visit(text, 'system', -1));
  const input = body.input;
  if (typeof input === 'string') {
    return visitField(body, 'input', (text) => visit(text, 'user', 0));
  }
  if (!Array.isArray(input)) return;
  input.forEach((item, index) => {
    if (isObject(item)) visitResponsesItem(item, index, visit);
    else if (typeof item === 'string' && item !== '') input[index] = visit(item, 'user', index);
  });
}

function visitAnthropicMessages(body: Json, visit: TextVisitor): void {
  visitContent(body, 'system', (text) => visit(text, 'system', -1));
  if (!Array.isArray(body.messages)) return;
  body.messages.forEach((message, index) => {
    if (!isObject(message)) return;
    const role = roleOf(message.role);
    const content = message.content;
    if (!Array.isArray(content)) {
      return visitContent(message, 'content', (text) => visit(text, role, index));
    }
    content.forEach((part, at) => {
      // A user turn carries the tool results; they count as the tool speaking.
      const result = isObject(part) && String(part.type).endsWith('tool_result');
      const on = (text: string) => visit(text, result ? 'tool' : role, index);
      if (isObject(part)) visitPart(part, on, result);
      else if (typeof part === 'string' && part !== '') content[at] = on(part);
    });
  });
}

/** Visits every text of a request body, in reading order, and rewrites it in place. */
export function visitRequestTexts(body: Json, apiMode: ProxyApiMode, visit: TextVisitor): void {
  if (apiMode === 'messages') return visitAnthropicMessages(body, visit);
  if (apiMode === 'responses') return visitResponsesInput(body, visit);
  visitChatMessages(body, visit);
}

export function readRequestTexts(body: Json, apiMode: ProxyApiMode): RequestText[] {
  const texts: RequestText[] = [];
  visitRequestTexts(body, apiMode, (text, role, message) => {
    texts.push({ role, message, text });
    return text;
  });
  return texts;
}

/**
 * What is new since the user last wrote: their last message and everything
 * after it (what the model asked tools, what they answered). The system
 * prompt and the earlier turns are left out. Everything when no user wrote.
 */
export function latestTexts(texts: readonly RequestText[]): RequestText[] {
  let last = -1;
  for (const entry of texts) if (entry.role === 'user') last = entry.message;
  return last < 0 ? [...texts] : texts.filter((entry) => entry.message >= last);
}

/** Text of the last message the user wrote, its parts joined. */
export function lastUserText(texts: readonly RequestText[]): string {
  let last = -1;
  for (const entry of texts) if (entry.role === 'user') last = entry.message;
  return texts
    .filter((entry) => entry.role === 'user' && entry.message === last)
    .map((entry) => entry.text)
    .join('\n')
    .trim();
}
