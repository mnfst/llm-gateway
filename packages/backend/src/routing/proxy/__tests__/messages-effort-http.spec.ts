import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { ProviderClient } from '../provider-client';
import { PROVIDER_ENDPOINTS } from '../provider-endpoints';
import { messagesToChatCompletionsRequest } from '../anthropic-messages-adapter';

/** Messages `output_config.effort` must survive translation to a Chat upstream that implements it. */
describe('Messages effort on Chat upstreams (HTTP boundary)', () => {
  let server: Server;
  let received: Record<string, unknown>[];
  const client = new ProviderClient();
  const previousMode = process.env.MANIFEST_MODE;
  const endpoints = ['xai', 'deepseek', 'groq', 'ollama-cloud'];
  const originals = new Map(endpoints.map((key) => [key, PROVIDER_ENDPOINTS[key]]));

  beforeAll(async () => {
    process.env.MANIFEST_MODE = 'selfhosted';
    server = createServer(async (req, res) => {
      const chunks: Buffer[] = [];
      for await (const chunk of req) chunks.push(Buffer.from(chunk));
      received.push(JSON.parse(Buffer.concat(chunks).toString()));
      res.setHeader('Content-Type', 'application/json');
      res.end(
        JSON.stringify({
          id: 'chat-test',
          object: 'chat.completion',
          model: 'm',
          choices: [
            { index: 0, message: { role: 'assistant', content: 'ok' }, finish_reason: 'stop' },
          ],
          usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 },
        }),
      );
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    for (const key of endpoints) PROVIDER_ENDPOINTS[key] = { ...originals.get(key)!, baseUrl };
  });
  beforeEach(() => {
    received = [];
  });
  afterAll(async () => {
    for (const key of endpoints) PROVIDER_ENDPOINTS[key] = originals.get(key)!;
    await new Promise<void>((resolve, reject) =>
      server.close((err) => (err ? reject(err) : resolve())),
    );
    if (previousMode === undefined) delete process.env.MANIFEST_MODE;
    else process.env.MANIFEST_MODE = previousMode;
  });

  const forward = (
    provider: string,
    body: Record<string, unknown>,
    chatOverrides: Record<string, unknown> = {},
  ) =>
    client.forward({
      provider,
      model: 'test-model',
      apiKey: 'test-not-a-secret',
      apiMode: 'messages',
      body,
      resolveChatBody: async () => ({
        ...messagesToChatCompletionsRequest(body),
        ...chatOverrides,
      }),
      stream: false,
    });

  it.each([
    ['xai', 'low'],
    ['xai', 'high'],
    ['deepseek', 'high'],
    ['deepseek', 'max'],
    ['ollama-cloud', 'low'],
  ])('forwards %s effort %s as reasoning_effort', async (provider, effort) => {
    await forward(provider, {
      messages: [{ role: 'user', content: 'hello' }],
      output_config: { effort },
    });
    expect(received[0].reasoning_effort).toBe(effort);
    expect(received[0]).not.toHaveProperty('output_config');
  });

  it.each(['xai', 'deepseek', 'ollama-cloud'])(
    'keeps a resolved reasoning_effort on %s',
    async (provider) => {
      await forward(
        provider,
        { messages: [{ role: 'user', content: 'hello' }], output_config: { effort: 'high' } },
        { reasoning_effort: 'low' },
      );
      expect(received[0].reasoning_effort).toBe('low');
    },
  );

  it.each([
    ['xai', { messages: [{ role: 'user', content: 'hello' }] }],
    ['deepseek', { messages: [{ role: 'user', content: 'hi' }], output_config: { format: {} } }],
    ['groq', { messages: [{ role: 'user', content: 'hi' }], output_config: { effort: 'high' } }],
  ])('sends no reasoning_effort for %s when none applies', async (provider, body) => {
    await forward(provider, body);
    expect(received[0]).not.toHaveProperty('reasoning_effort');
    expect(received[0]).not.toHaveProperty('output_config');
  });
});
