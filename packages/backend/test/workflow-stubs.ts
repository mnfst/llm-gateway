/**
 * The outside world of the workflow e2e specs, stubbed at `global.fetch`: the
 * model provider, and whatever service a spec routes (a guardrail, a decision
 * model). Each route keeps the calls it got.
 */
export const PROVIDER_URL = 'https://api.openai.com/v1/chat/completions';

export interface StubCall {
  url: string;
  body: Record<string, unknown>;
  headers: Record<string, string>;
}
type StubHandler = (call: StubCall) => Response | Promise<Response>;

export function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

/** Everything the gateway calls outside itself, answered by the handlers of a spec. */
export class Outside {
  private original: typeof global.fetch | undefined;
  private readonly routes: Array<{ prefix: string; calls: StubCall[]; handler: StubHandler }> = [];
  /** The addresses that were called without a route to answer them. */
  readonly unrouted: string[] = [];

  /** Answers every call whose URL starts with `prefix`. Returns the calls it got. */
  route(prefix: string, handler: StubHandler): StubCall[] {
    const calls: StubCall[] = [];
    this.routes.push({ prefix, calls, handler });
    return calls;
  }

  install(): void {
    this.original = global.fetch;
    global.fetch = (async (
      input: Parameters<typeof fetch>[0],
      init?: Parameters<typeof fetch>[1],
    ): Promise<Response> => {
      const url =
        typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      const found = this.routes.find((entry) => url.startsWith(entry.prefix));
      if (!found) {
        // Nothing of a spec reaches the network: an address no route answers is down.
        this.unrouted.push(url);
        throw new TypeError('fetch failed');
      }
      const call: StubCall = {
        url,
        body: typeof init?.body === 'string' ? JSON.parse(init.body) : {},
        headers: Object.fromEntries(new Headers(init?.headers).entries()),
      };
      found.calls.push(call);
      return found.handler(call);
    }) as typeof fetch;
  }

  restore(): void {
    if (this.original) global.fetch = this.original;
  }
}

function sse(events: unknown[]): Response {
  const text = events.map((event) => `data: ${JSON.stringify(event)}\n\n`).join('');
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(new TextEncoder().encode(`${text}data: [DONE]\n\n`));
      controller.close();
    },
  });
  return new Response(body, { status: 200, headers: { 'Content-Type': 'text/event-stream' } });
}

function lastUserText(body: Record<string, unknown>): string {
  const messages = (body.messages ?? []) as Array<{ role: string; content: unknown }>;
  const last = [...messages].reverse().find((message) => message.role === 'user');
  return typeof last?.content === 'string' ? last.content : JSON.stringify(last?.content ?? '');
}

/**
 * The model provider. It answers `reply(what the user wrote, as it received
 * it)`, whole or as a stream cut every 5 characters, so a placeholder never
 * arrives in one piece.
 */
export function stubProvider(outside: Outside): {
  calls: StubCall[];
  reply: (userText: string) => string;
} {
  const provider = {
    calls: [] as StubCall[],
    reply: (_userText: string): string => 'ok',
  };
  const head = { id: 'chatcmpl-stub', created: 1, model: 'gpt-4o-mini' };
  const usage = { prompt_tokens: 7, completion_tokens: 3, total_tokens: 10 };
  provider.calls = outside.route(PROVIDER_URL, ({ body }) => {
    const content = provider.reply(lastUserText(body));
    if (body.stream !== true) {
      const message = { role: 'assistant', content };
      const choices = [{ index: 0, message, finish_reason: 'stop' }];
      return json({ ...head, object: 'chat.completion', choices, usage });
    }
    const chunk = (delta: object, finish: string | null = null): object => ({
      ...head,
      object: 'chat.completion.chunk',
      choices: [{ index: 0, delta, finish_reason: finish }],
    });
    const pieces = content.match(/[\s\S]{1,5}/g) ?? [];
    return sse([
      chunk({ role: 'assistant', content: '' }),
      ...pieces.map((piece) => chunk({ content: piece })),
      chunk({}, 'stop'),
      { ...head, object: 'chat.completion.chunk', choices: [], usage },
    ]);
  });
  return provider;
}
