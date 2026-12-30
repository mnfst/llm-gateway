import {
  createStreamRestorer,
  jsonStringEncoding,
  restoreText,
  type MaskVault,
  type StreamRestorer,
} from 'manifest-shared';

/**
 * The Restore step, on the answer the caller receives: every placeholder a
 * guardrail put in the request is turned back into its value.
 *
 * It works on the answer in the caller's own API format, after the gateway
 * converted it, so one implementation covers every provider. A streamed
 * answer is restored piece by piece: the text of each delta goes through a
 * `StreamRestorer`, which holds back a placeholder cut between two deltas.
 */
export type Json = Record<string, unknown>;

export function isObject(value: unknown): value is Json {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Fields whose text is itself JSON (the arguments of a tool call). */
const JSON_TEXT_KEYS = new Set(['arguments', 'partial_json']);

/**
 * Reasoning the provider signed or encrypted. The caller sends it back as it
 * got it, so a changed text would no longer match, and would take the real
 * value to the provider.
 */
function isSealedReasoning(value: Json): boolean {
  if (value.type === 'thinking' || value.type === 'redacted_thinking') return true;
  return value.type === 'reasoning' && Boolean(value.encrypted_content);
}

/**
 * Restores every string of a JSON value in place, except in sealed reasoning;
 * returns how many placeholders it replaced.
 */
export function restoreJson(value: unknown, vault: MaskVault): number {
  let count = 0;
  // `parsed`: inside the input of a tool_use block, where no string is JSON text.
  const visit = (holder: Json | unknown[], key: string | number, parsed: boolean): void => {
    const child = (holder as Record<string | number, unknown>)[key];
    if (typeof child === 'string') {
      const encode = !parsed && JSON_TEXT_KEYS.has(String(key)) ? jsonStringEncoding : undefined;
      const restored = restoreText(child, vault, encode);
      if (restored.count === 0) return;
      (holder as Record<string | number, unknown>)[key] = restored.text;
      count += restored.count;
    } else if (Array.isArray(child)) {
      child.forEach((_, index) => visit(child, index, parsed));
    } else if (isObject(child) && (parsed || !isSealedReasoning(child))) {
      for (const name of Object.keys(child)) {
        visit(child, name, parsed || (child.type === 'tool_use' && name === 'input'));
      }
    }
  };
  visit({ value }, 'value', false);
  return count;
}

/** One event of a stream: its `event:` name, when it has one, and its JSON payload. */
export interface StreamEvent {
  name: string | null;
  data: Json;
  /** Its other lines, as they came: `id:`, `retry:`, comments. */
  other?: string[];
}

/** The restorers of one stream, one per piece of text that arrives in deltas. */
export class Channels {
  private readonly open = new Map<string, StreamRestorer>();

  constructor(private readonly vault: MaskVault) {}

  push(key: string, text: string, json = false): string {
    let channel = this.open.get(key);
    if (!channel) {
      channel = createStreamRestorer(this.vault, json ? jsonStringEncoding : undefined);
      this.open.set(key, channel);
    }
    return channel.push(text);
  }

  /** What a channel still held back; empty when there is nothing. */
  flush(key: string): string {
    return this.open.get(key)?.flush() ?? '';
  }

  /** Flushes every channel whose key starts with a prefix: `[key, text]` pairs with text. */
  flushAll(prefix: string): [string, string][] {
    const rest: [string, string][] = [];
    for (const key of this.open.keys()) {
      if (!key.startsWith(prefix)) continue;
      const text = this.flush(key);
      if (text !== '') rest.push([key, text]);
    }
    return rest;
  }

  count(): number {
    let total = 0;
    for (const channel of this.open.values()) total += channel.count();
    return total;
  }
}

export type EventHandler = (event: StreamEvent, channels: Channels) => StreamEvent[];

const CHAT_TEXT_FIELDS = ['content', 'reasoning_content', 'reasoning'] as const;

function toolCallDelta(delta: Json, index: number): Json {
  const calls = Array.isArray(delta.tool_calls) ? (delta.tool_calls as Json[]) : [];
  delta.tool_calls = calls;
  let call = calls.find((entry) => (entry.index ?? 0) === index);
  if (!call) {
    call = { index, function: { arguments: '' } };
    calls.push(call);
  }
  if (!isObject(call.function)) call.function = { arguments: '' };
  return call.function as Json;
}

/** Chat Completions chunk: `choices[].delta.content` and tool call arguments. */
export const restoreChatChunk: EventHandler = (event, channels) => {
  const choices = Array.isArray(event.data.choices) ? event.data.choices : [];
  for (const choice of choices) {
    if (!isObject(choice)) continue;
    const prefix = `${String(choice.index ?? 0)}:`;
    const delta = isObject(choice.delta) ? choice.delta : null;
    if (delta) {
      for (const field of CHAT_TEXT_FIELDS) {
        const text = delta[field];
        if (typeof text === 'string') delta[field] = channels.push(prefix + field, text);
      }
      for (const call of Array.isArray(delta.tool_calls) ? delta.tool_calls : []) {
        const fn = isObject(call) && isObject(call.function) ? call.function : null;
        if (!fn || typeof fn.arguments !== 'string') continue;
        const key = `${prefix}tool:${String((call as Json).index ?? 0)}`;
        fn.arguments = channels.push(key, fn.arguments, true);
      }
    }
    if (choice.finish_reason === null || choice.finish_reason === undefined) continue;
    // The answer of this choice is over: send what was still held back with it.
    const target = delta ?? (choice.delta = {} as Json);
    for (const [key, rest] of channels.flushAll(prefix)) {
      const field = key.slice(prefix.length);
      if (field.startsWith('tool:')) {
        const fn = toolCallDelta(target as Json, Number(field.slice(5)));
        fn.arguments = `${typeof fn.arguments === 'string' ? fn.arguments : ''}${rest}`;
      } else {
        const current = (target as Json)[field];
        (target as Json)[field] = `${typeof current === 'string' ? current : ''}${rest}`;
      }
    }
  }
  return [event];
};

/** Anthropic Messages event: text and tool input deltas of a content block. */
export const restoreMessagesEvent: EventHandler = (event, channels) => {
  const { data } = event;
  const index = String(data.index ?? 0);
  const delta = isObject(data.delta) ? data.delta : null;
  if (data.type === 'content_block_delta' && delta) {
    // Thinking deltas are signed by the provider: they are never changed.
    if (delta.type === 'text_delta' && typeof delta.text === 'string') {
      delta.text = channels.push(`${index}:text_delta:text`, delta.text);
    } else if (delta.type === 'input_json_delta' && typeof delta.partial_json === 'string') {
      delta.partial_json = channels.push(
        `${index}:input_json_delta:partial_json`,
        delta.partial_json,
        true,
      );
    }
    return [event];
  }
  if (data.type !== 'content_block_stop') return [event];
  const before = channels.flushAll(`${index}:`).map(([key, rest]): StreamEvent => {
    const [, type, field] = key.split(':');
    const flushed = {
      type: 'content_block_delta',
      index: data.index,
      delta: { type, [field]: rest },
    };
    return { name: event.name === null ? null : 'content_block_delta', data: flushed };
  });
  return [...before, event];
};

const RESPONSES_DELTAS: Record<string, { done: string; json: boolean }> = {
  'response.output_text.delta': { done: 'response.output_text.done', json: false },
  'response.refusal.delta': { done: 'response.refusal.done', json: false },
  'response.function_call_arguments.delta': {
    done: 'response.function_call_arguments.done',
    json: true,
  },
  'response.custom_tool_call_input.delta': {
    done: 'response.custom_tool_call_input.done',
    json: false,
  },
  'response.reasoning_summary_text.delta': {
    done: 'response.reasoning_summary_text.done',
    json: false,
  },
};
const RESPONSES_DONE = new Map(
  Object.entries(RESPONSES_DELTAS).map(([delta, entry]) => [entry.done, delta]),
);

function responsesKey(type: string, data: Json): string {
  const part = data.content_index ?? data.summary_index ?? '';
  return [type, data.item_id ?? '', data.output_index ?? '', part].join('|');
}

/** Responses API event: output text and function call argument deltas, then the full items. */
export function createResponsesHandler(vault: MaskVault): {
  handle: EventHandler;
  extra: () => number;
} {
  const templates = new Map<string, Json>();
  let injected = 0;
  // The finished items repeat the text of the deltas: only the fullest one is counted.
  let restoredInDone = 0;
  const renumber = (data: Json): void => {
    if (typeof data.sequence_number === 'number') data.sequence_number += injected;
  };
  const handle: EventHandler = (event, channels) => {
    const { data } = event;
    const type = String(data.type ?? '');
    const delta = RESPONSES_DELTAS[type];
    if (delta && typeof data.delta === 'string') {
      const key = responsesKey(type, data);
      templates.set(key, { ...data });
      data.delta = channels.push(key, data.delta, delta.json);
      renumber(data);
      return [event];
    }
    const out: StreamEvent[] = [];
    const deltaType = RESPONSES_DONE.get(type);
    const key = deltaType ? responsesKey(deltaType, data) : '';
    const rest = deltaType ? channels.flush(key) : '';
    if (rest !== '') {
      // One more delta before the "done" event; every later event moves up by one.
      // It takes the number of the "done" event, which moves up with the others.
      const { sequence_number: number } = data;
      const flushed: Json = { ...templates.get(key), delta: rest, sequence_number: number };
      renumber(flushed);
      injected += 1;
      out.push({ name: event.name === null ? null : String(deltaType), data: flushed });
    }
    restoredInDone = Math.max(restoredInDone, restoreJson(data, vault));
    renumber(data);
    out.push(event);
    return out;
  };
  return { handle, extra: () => restoredInDone };
}
