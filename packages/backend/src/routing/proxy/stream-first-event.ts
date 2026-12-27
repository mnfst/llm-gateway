import { createParser, type EventSourceMessage } from 'eventsource-parser';
import {
  hasOutput,
  inBodyError,
  noOutputFailure,
  type ProviderBodyFailure,
} from './empty-completion-qualifier';

/** Past this size the stream is let through, whatever it holds. */
const MAX_INSPECTED_CHARS = 64 * 1024;
const SSE_FIELD_RE = /^(?::|(?:data|event|id|retry)(?::|$))/;

export type FirstEventVerdict =
  /** Only comments, half an event or chunks with no output so far. */
  | { kind: 'pending' }
  /** The provider started answering, or the body is not an event stream. */
  | { kind: 'started' }
  /** The provider failed, or ended its reply, before any output. */
  | { kind: 'error'; failure: ProviderBodyFailure };

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

function isEventStreamLine(line: string): boolean {
  return line === '' || SSE_FIELD_RE.test(line);
}

function parseData(event: EventSourceMessage): unknown {
  try {
    return JSON.parse(event.data);
  } catch {
    return undefined;
  }
}

function eventError(event: EventSourceMessage, data: unknown): Record<string, unknown> | null {
  if (data === undefined) return event.event === 'error' ? { message: event.data } : null;
  if (!isRecord(data)) return null;
  if (isRecord(data.error)) return { status: data.status, ...data.error };
  if (typeof data.error === 'string' && data.error) return { message: data.error };

  const type = event.event || data.type;
  if (type === 'response.failed') {
    const response = isRecord(data.response) ? data.response : {};
    return isRecord(response.error) ? response.error : {};
  }
  if (type !== 'error') return null;
  // The Responses API also sends flat errors: { type: 'error', code, message }.
  return { message: data.message, code: data.code, status: data.status };
}

/** The Chat Completions chunks received so far, as long as none has any output. */
class SilentReply {
  private readonly finishReasons: { finish_reason: unknown }[] = [];
  private usage: unknown;
  started = false;

  /** Returns false when the event is not a Chat Completions chunk, or has output. */
  add(data: unknown): boolean {
    if (!isRecord(data) || !Array.isArray(data.choices)) return false;
    for (const choice of data.choices) {
      if (!isRecord(choice) || hasOutput(choice.delta) || hasOutput(choice.message)) return false;
      if (choice.finish_reason != null) {
        this.finishReasons.push({ finish_reason: choice.finish_reason });
      }
    }
    this.started = true;
    this.usage = data.usage ?? this.usage;
    return true;
  }

  /** The reply ended without output: a failure, unless something says the model ran. */
  finish(): FirstEventVerdict {
    const failure = noOutputFailure(this.finishReasons, this.usage);
    return failure ? { kind: 'error', failure } : { kind: 'started' };
  }
}

/**
 * Reads the start of a streaming 200 until the provider answers or fails.
 * Providers such as OpenRouter commit the 200 (and send keep-alive comments)
 * before the upstream fails, then report the failure as the first event, or end
 * a Chat Completions stream that never had any output.
 */
export class FirstEventInspector {
  private readonly decoder = new TextDecoder();
  private readonly parser = createParser({
    onEvent: (event) => {
      this.decision ??= this.judge(event);
    },
  });
  private decision: FirstEventVerdict | null = null;
  private readonly silentReply = new SilentReply();
  private isEventStream = true;
  /** Characters received since the start, comments and blank lines left out. */
  private heldChars = 0;
  private lastLine = '';

  feed(chunk: Uint8Array): FirstEventVerdict {
    const text = this.decoder.decode(chunk, { stream: true });
    this.track(text);
    this.parser.feed(text);
    return this.verdict();
  }

  /** The stream ended: its last event may lack the closing blank line. */
  end(): FirstEventVerdict {
    this.parser.feed('\n\n');
    if (!this.decision && this.silentReply.started) return this.silentReply.finish();
    return this.verdict();
  }

  /** What an event settles, or null when the next one is needed. */
  private judge(event: EventSourceMessage): FirstEventVerdict | null {
    const data = parseData(event);
    const error = eventError(event, data);
    if (error) return { kind: 'error', failure: inBodyError(error) };
    if (event.data === '[DONE]' && this.silentReply.started) return this.silentReply.finish();
    return this.silentReply.add(data) ? null : { kind: 'started' };
  }

  private verdict(): FirstEventVerdict {
    if (this.decision) return this.decision;
    const { heldChars, lastLine } = this;
    const isEventStream = this.isEventStream && isEventStreamLine(lastLine);
    const isTooLarge = heldChars + lastLine.length > MAX_INSPECTED_CHARS;
    return { kind: isEventStream && !isTooLarge ? 'pending' : 'started' };
  }

  private track(text: string): void {
    const lines = (this.lastLine + text).split(/\r\n|\r|\n/);
    this.lastLine = lines.pop()!;
    for (const line of lines) {
      this.isEventStream &&= isEventStreamLine(line);
      if (!line.startsWith(':')) this.heldChars += line.length;
    }
  }
}
