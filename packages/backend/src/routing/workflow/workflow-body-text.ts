import type { ProxyApiMode } from '../proxy/proxy-types';

/**
 * Reads and rewrites the text of a request body, in the three API shapes the
 * gateway accepts (Chat Completions, Responses, Anthropic Messages).
 *
 * "Text" is what a person or a tool wrote and a provider would read: system
 * prompts, message contents, tool calls and tool results. Tool definitions,
 * images, signed or encrypted reasoning and every setting
 * of the request are left alone.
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

type Json = Record<string, unknown>;

function isObject(value: unknown): value is Json {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function visitField(holder: Json, key: string, visit: (text: string) => string): void {
  const value = holder[key];
  if (typeof value === 'string' && value !== '') holder[key] = visit(value);
}

/**
 * Every string and number inside a JSON value: the arguments a model gave a
 * tool. A number the visitor changes becomes a string.
 */
function visitDeep(holder: Json | unknown[], key: string | number, visit: (t: string) => string) {
  const value = (holder as Record<string | number, unknown>)[key];
  if (typeof value === 'string') {
    if (value !== '') (holder as Record<string | number, unknown>)[key] = visit(value);
  } else if (typeof value === 'number') {
    const written = String(value);
    const seen = visit(written);
    if (seen !== written) (holder as Record<string | number, unknown>)[key] = seen;
  } else if (Array.isArray(value)) {
    value.forEach((_, index) => visitDeep(value, index, visit));
  } else if (isObject(value)) {
    for (const child of Object.keys(value)) visitDeep(value, child, visit);
  }
}

/** A string (with the colon behind it when it is a key) or a number of a valid JSON text. */
const JSON_LEAF_RE = /("[^"\\]*(?:\\.[^"\\]*)*")(\s*:)?|-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?/g;

function isJson(text: string): boolean {
  try {
    JSON.parse(text);
    return true;
  } catch {
    return false;
  }
}

/**
 * A field that holds JSON as text: its strings and numbers are visited as the
 * values they are, without their escapes. Only what the visitor changes is
 * written again, so the rest keeps its exact form (a long number would lose
 * digits if the whole text were parsed and written back). Text that is not
 * valid JSON is visited as it is.
 */
function visitJsonField(holder: Json, key: string, visit: (text: string) => string): void {
  const json = holder[key];
  if (typeof json !== 'string' || json === '') return;
  if (!isJson(json)) return visitField(holder, key, visit);
  holder[key] = json.replace(JSON_LEAF_RE, (leaf: string, quoted?: string, colon?: string) => {
    if (colon !== undefined) return leaf;
    const value = quoted === undefined ? leaf : (JSON.parse(quoted) as string);
    if (value === '') return leaf;
    const seen = visit(value);
    return seen === value ? leaf : JSON.stringify(seen);
  });
}

const TEXT_PART_TYPES = new Set(['text', 'input_text', 'output_text']);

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
  if (!Array.isArray(content)) return;
  for (const part of content) {
    if (!isObject(part)) continue;
    if (TEXT_PART_TYPES.has(String(part.type))) visitText(part, 'text', visit, tool);
    // Anthropic: what the model asked a tool, and what the tool answered.
    else if (part.type === 'tool_use') visitDeep(part, 'input', visit);
    else if (part.type === 'tool_result') visitContent(part, 'content', visit, true);
    else if (part.type === 'document' && isObject(part.source)) {
      visitDocument(part.source, visit);
    }
  }
}

/** Anthropic: a document given as text. One given as a file or a link is left alone. */
function visitDocument(source: Json, visit: (text: string) => string): void {
  if (source.type === 'text') visitField(source, 'data', visit);
  else if (source.type === 'content') visitContent(source, 'content', visit);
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
    if (Array.isArray(message.tool_calls)) {
      for (const call of message.tool_calls) {
        if (isObject(call) && isObject(call.function)) {
          visitJsonField(call.function, 'arguments', on);
        }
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

function visitResponsesInput(body: Json, visit: TextVisitor): void {
  visitField(body, 'instructions', (text) => visit(text, 'system', -1));
  if (typeof body.input === 'string') {
    return visitField(body, 'input', (text) => visit(text, 'user', 0));
  }
  if (!Array.isArray(body.input)) return;
  body.input.forEach((item, index) => {
    if (!isObject(item)) return;
    if (item.type === 'function_call') {
      visitJsonField(item, 'arguments', (text) => visit(text, 'assistant', index));
    } else if (item.type === 'custom_tool_call') {
      visitField(item, 'input', (text) => visit(text, 'assistant', index));
    } else if (item.type === 'function_call_output' || item.type === 'custom_tool_call_output') {
      visitContent(item, 'output', (text) => visit(text, 'tool', index), true);
    } else if (item.type === 'reasoning') {
      visitReasoningSummary(item, (text) => visit(text, 'assistant', index));
    } else if (item.type === undefined || item.type === 'message') {
      const role = roleOf(item.role);
      visitContent(item, 'content', (text) => visit(text, role, index));
    }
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
    for (const part of content) {
      if (!isObject(part)) continue;
      // A user turn carries the tool results; they count as the tool speaking.
      const partRole = part.type === 'tool_result' ? 'tool' : role;
      visitContent({ content: [part] }, 'content', (text) => visit(text, partRole, index));
    }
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

/**
 * The texts of one request, as the steps of a workflow see and change them.
 * A change is applied to the body sent to the provider and to the one routing
 * reads (often the same object), each copied before its first change, so the
 * body the caller sent is never touched.
 */
export class WorkflowRequestTexts {
  private forward: Json;
  private routing: Json;
  private copied = false;

  constructor(
    body: Json,
    routingBody: Json | undefined,
    private readonly apiMode: ProxyApiMode,
  ) {
    this.forward = body;
    this.routing = routingBody ?? body;
  }

  read(): RequestText[] {
    return readRequestTexts(this.forward, this.apiMode);
  }

  rewrite(map: (text: string) => string): void {
    if (!this.copied) {
      const shared = this.routing === this.forward;
      this.forward = structuredClone(this.forward);
      this.routing = shared ? this.forward : structuredClone(this.routing);
      this.copied = true;
    }
    visitRequestTexts(this.forward, this.apiMode, (text) => map(text));
    if (this.routing !== this.forward) {
      visitRequestTexts(this.routing, this.apiMode, (text) => map(text));
    }
  }

  /** True once a step changed the request. */
  changed(): boolean {
    return this.copied;
  }

  /** The body to send to the provider, after the changes. */
  body(): Json {
    return this.forward;
  }

  /** The body routing reads, after the changes. */
  routingBody(): Json {
    return this.routing;
  }
}
