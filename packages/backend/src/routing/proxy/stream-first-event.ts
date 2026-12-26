import { createParser, type EventSourceMessage } from 'eventsource-parser';
import { inBodyError, type ProviderBodyFailure } from './empty-completion-qualifier';

/** A first event larger than this is a real reply: stop holding it back. */
const MAX_INSPECTED_CHARS = 64 * 1024;
const SSE_FIELD_RE = /^(?::|(?:data|event|id|retry)(?::|$))/;

export type FirstEventVerdict =
  /** Only comments or half an event so far. */
  | { kind: 'pending' }
  /** The provider started answering, or the body is not an event stream. */
  | { kind: 'started' }
  /** The provider's first event is an error. */
  | { kind: 'error'; failure: ProviderBodyFailure };

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

function isEventStreamLine(line: string): boolean {
  return line === '' || SSE_FIELD_RE.test(line);
}

function eventError(event: EventSourceMessage): Record<string, unknown> | null {
  let data: unknown;
  try {
    data = JSON.parse(event.data);
  } catch {
    return event.event === 'error' ? { message: event.data } : null;
  }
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

/**
 * Reads the start of a streaming 200 until its first event is known. Providers
 * such as OpenRouter commit the 200 (and send keep-alive comments) before the
 * upstream fails, then report the failure as the first event.
 */
export class FirstEventInspector {
  private readonly decoder = new TextDecoder();
  private readonly parser = createParser({
    onEvent: (event) => {
      this.first ??= event;
    },
  });
  private first: EventSourceMessage | null = null;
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
    return this.verdict();
  }

  private verdict(): FirstEventVerdict {
    if (this.first) {
      const error = eventError(this.first);
      return error ? { kind: 'error', failure: inBodyError(error) } : { kind: 'started' };
    }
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
