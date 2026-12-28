import { ProviderClient } from '../provider-client';
import { messagesToChatCompletionsRequest } from '../anthropic-messages-adapter';

const mockFetch = jest.fn();
(globalThis as unknown as { fetch: typeof fetch }).fetch = mockFetch;

const RUNTIME_CHAT_URL =
  'https://bedrock-runtime.us-east-1.amazonaws.com/openai/v1/chat/completions';
const GLM = 'global.zai.glm-5.4';
const KIMI = 'global.moonshotai.kimi-k3';
const tools = [
  {
    type: 'function',
    function: { name: 'get_weather', parameters: { type: 'object', properties: {} } },
  },
];
const messages = [{ role: 'user', content: 'Weather in Paris?' }];

/** GLM 5.4 takes reasoning effort low, high or max on Runtime Chat Completions. */
describe('ProviderClient: reasoning effort on Bedrock Runtime non-GPT models', () => {
  const previousMode = process.env['MANIFEST_MODE'];
  let client: ProviderClient;

  beforeEach(() => {
    process.env['MANIFEST_MODE'] = 'selfhosted';
    client = new ProviderClient();
    mockFetch.mockReset();
    mockFetch.mockImplementation(async () => new Response('{}', { status: 200 }));
  });

  afterAll(() => {
    if (previousMode === undefined) delete process.env['MANIFEST_MODE'];
    else process.env['MANIFEST_MODE'] = previousMode;
  });

  const sentChat = async (provider: string, model: string, extra: Record<string, unknown>) => {
    await client.forward({
      provider,
      apiKey: 'bedrock-api-key-test',
      model,
      body: { messages, ...extra },
      stream: false,
      apiMode: 'chat_completions',
    });
    return JSON.parse(mockFetch.mock.calls[0][1].body);
  };

  const sentMessages = async (effort: string) => {
    const body = { max_tokens: 100, messages, output_config: { effort } };
    await client.forward({
      provider: 'bedrock',
      apiKey: 'bedrock-api-key-test',
      model: GLM,
      body,
      resolveChatBody: async () => messagesToChatCompletionsRequest(body),
      stream: false,
      apiMode: 'messages',
    });
    expect(mockFetch.mock.calls[0][0]).toBe(RUNTIME_CHAT_URL);
    return JSON.parse(mockFetch.mock.calls[0][1].body);
  };

  it.each(['low', 'high', 'max'])('forwards the GLM 5.4 effort %s', async (effort) => {
    const sent = await sentChat('bedrock', GLM, { reasoning_effort: effort, tools });

    expect(mockFetch.mock.calls[0][0]).toBe(RUNTIME_CHAT_URL);
    expect(sent.reasoning_effort).toBe(effort);
    expect(sent.max_tokens).toBeUndefined();
  });

  it.each(['medium', 'none', 'minimal'])(
    'drops the effort %s, which GLM 5.4 rejects',
    async (effort) => {
      const sent = await sentChat('bedrock', GLM, { reasoning_effort: effort });

      expect(sent).not.toHaveProperty('reasoning_effort');
    },
  );

  it('never injects an effort for GLM 5.4', async () => {
    const sent = await sentChat('bedrock', GLM, { tools });

    expect(sent).not.toHaveProperty('reasoning_effort');
  });

  it('still drops the effort for Runtime models that list none', async () => {
    const sent = await sentChat('bedrock', KIMI, { reasoning_effort: 'high' });

    expect(sent).not.toHaveProperty('reasoning_effort');
  });

  it('restores an accepted Messages effort as reasoning_effort', async () => {
    const sent = await sentMessages('high');

    expect(sent.reasoning_effort).toBe('high');
    expect(sent).not.toHaveProperty('output_config');
  });

  it('leaves out a Messages effort GLM 5.4 rejects', async () => {
    const sent = await sentMessages('medium');

    expect(sent).not.toHaveProperty('reasoning_effort');
  });
});
