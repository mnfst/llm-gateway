import { ProviderClient } from '../provider-client';
import { buildCustomEndpoint } from '../provider-endpoints';

const mockFetch = jest.fn();
(globalThis as unknown as { fetch: typeof fetch }).fetch = mockFetch;

type ApiMode = NonNullable<Parameters<ProviderClient['forward']>[0]['apiMode']>;

const responsesBody = {
  model: 'deepseek-flash',
  input: 'Find the LinkedIn page of Egis.',
};

describe('ProviderClient: Responses requests to an OpenAI-compatible custom provider', () => {
  let client: ProviderClient;

  beforeEach(() => {
    client = new ProviderClient();
    mockFetch.mockReset();
    mockFetch.mockImplementation(async () => new Response('{}', { status: 200 }));
  });

  async function send(
    baseUrl: string,
    body: Record<string, unknown>,
    apiMode: ApiMode = 'responses',
  ) {
    const result = await client.forward({
      provider: 'custom:azure',
      apiKey: 'custom-api-key-test',
      model: 'deepseek-flash',
      body,
      stream: false,
      apiMode,
      customEndpoint: buildCustomEndpoint(baseUrl),
    });
    const [url, init] = mockFetch.mock.calls[0];
    return { result, url: url as string, sent: JSON.parse(init.body) as Record<string, unknown> };
  }

  it('sends a request with a hosted tool to the provider /v1/responses, tool kept', async () => {
    const tools = [{ type: 'web_search' }];
    const { result, url, sent } = await send('https://upstream.example.com/v1', {
      ...responsesBody,
      tools,
    });

    expect(url).toBe('https://upstream.example.com/v1/responses');
    expect(sent.model).toBe('deepseek-flash');
    expect(sent.input).toBe(responsesBody.input);
    expect(sent.tools).toEqual(tools);
    expect(sent.messages).toBeUndefined();
    expect(result.wireFormat).toBe('openai_responses');
    expect(result.wireApiMode).toBe('responses');
  });

  it('keeps an Azure-style base path in front of /v1/responses', async () => {
    const { url } = await send('https://res.openai.azure.com/openai/v1', {
      ...responsesBody,
      tools: [{ type: 'web_search' }],
    });

    expect(url).toBe('https://res.openai.azure.com/openai/v1/responses');
  });

  it('keeps the Chat Completions path for a Responses request without a hosted tool', async () => {
    const { url } = await send('https://upstream.example.com/v1', {
      ...responsesBody,
      tools: [{ type: 'function', name: 'lookup', parameters: { type: 'object' } }],
    });

    expect(url).toBe('https://upstream.example.com/v1/chat/completions');
  });

  it('keeps the Chat Completions path for a chat request', async () => {
    const { url } = await send(
      'https://upstream.example.com/v1',
      { messages: [{ role: 'user', content: 'Hi' }], tools: [{ type: 'web_search' }] },
      'chat_completions',
    );

    expect(url).toBe('https://upstream.example.com/v1/chat/completions');
  });
});
