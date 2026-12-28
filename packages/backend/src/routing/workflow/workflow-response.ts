import type { MaskVault } from 'manifest-shared';
import type { ProxyApiMode } from '../proxy/proxy-types';
import {
  Channels,
  createResponsesHandler,
  isObject,
  restoreChatChunk,
  restoreMessagesEvent,
  type EventHandler,
  type Json,
  type StreamEvent,
} from './workflow-response-events';

export { restoreJson } from './workflow-response-events';

export interface ResponseRestoreFilter {
  /** Feeds bytes of the stream as text; returns what can be sent to the caller now. */
  push(text: string): string;
  /** What is left when the stream ends. */
  flush(): string;
  /** Placeholders restored so far. */
  count(): number;
}

const DONE_RE = /^data:\s*\[DONE\]\s*$/m;

function parseEvent(block: string): StreamEvent | null {
  let name: string | null = null;
  const data: string[] = [];
  const other: string[] = [];
  for (const line of block.split(/\r?\n/)) {
    if (line.startsWith('event:')) name = line.slice(6).trim();
    else if (line.startsWith('data:')) data.push(line.slice(5).replace(/^ /, ''));
    else if (line !== '') other.push(line);
  }
  if (data.length === 0) return null;
  try {
    const parsed: unknown = JSON.parse(data.join('\n'));
    return isObject(parsed) ? { name, data: parsed, other } : null;
  } catch {
    return null;
  }
}

function formatEvent(event: StreamEvent): string {
  const head = event.name === null ? '' : `event: ${event.name}\n`;
  const other = (event.other ?? []).map((line) => `${line}\n`).join('');
  return `${head}${other}data: ${JSON.stringify(event.data)}\n\n`;
}

/** One more Chat Completions chunk, for text held back under a `<choice>:<field>` key. */
function textChunk(last: Json, key: string, text: string): StreamEvent {
  const { id, object, created, model } = last;
  const [index, field] = key.split(':');
  const choices = [{ index: Number(index), delta: { [field]: text }, finish_reason: null }];
  return { name: null, data: { id, object, created, model, choices } };
}

/**
 * Restores a streamed answer. The stream is read as server-sent events in the
 * caller's API format; events that carry no text (comments, `[DONE]`,
 * anything unreadable) pass through untouched.
 */
export function createStreamRestoreFilter(
  vault: MaskVault,
  apiMode: ProxyApiMode,
): ResponseRestoreFilter {
  const channels = new Channels(vault);
  const responses = apiMode === 'responses' ? createResponsesHandler(vault) : null;
  const handle: EventHandler =
    responses?.handle ?? (apiMode === 'messages' ? restoreMessagesEvent : restoreChatChunk);
  let buffer = '';
  let lastChunk: Json | null = null;
  const transform = (block: string, end: string): string => {
    const event = parseEvent(block);
    if (!event) return `${DONE_RE.test(block) ? heldBackChunk() : ''}${block}${end}`;
    if (apiMode === 'chat_completions') lastChunk = event.data;
    return handle(event, channels).map(formatEvent).join('');
  };
  /** A chat stream that ends without a finish reason still gets its last characters. */
  const heldBackChunk = (): string => {
    if (!lastChunk) return '';
    const last = lastChunk;
    return channels
      .flushAll('')
      .filter(([key]) => !key.includes(':tool:'))
      .map(([key, rest]) => formatEvent(textChunk(last, key, rest)))
      .join('');
  };
  return {
    push(text) {
      buffer += text;
      let out = '';
      for (;;) {
        const end = /\r?\n\r?\n/.exec(buffer);
        if (!end) break;
        out += transform(buffer.slice(0, end.index), '\n\n');
        buffer = buffer.slice(end.index + end[0].length);
      }
      return out;
    },
    flush() {
      // The last event may have no blank line after it.
      const rest = buffer;
      buffer = '';
      return (rest === '' ? '' : transform(rest, '')) + heldBackChunk();
    },
    count: () => channels.count() || (responses?.extra() ?? 0),
  };
}
