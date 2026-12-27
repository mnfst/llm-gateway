import { ProviderClient } from '../provider-client';
import { buildEndpointOverride } from '../provider-endpoints';
import type { ForwardOptions, ProviderAttemptRef } from '../proxy-types';
import {
  MAX_CONVERSATIONS,
  THINKING_BINDING_BETA,
  ThinkingBindingMemory,
  dropOutdatedThinking,
  isThinkingBindingError,
} from '../thinking-binding';

const mockFetch = jest.fn();
(globalThis as unknown as { fetch: typeof fetch }).fetch = mockFetch;

const BINDING_MESSAGE =
  'messages.1.content.0: Invalid `signature` in `thinking` block. The block is bound to a different conversation. Remove the block, or set `thinking.block_binding.prefix_mismatch_behavior` to "drop_block". The `system` prompt differs from the one this block was created with.';
const DROP_BLOCK = { prefix_mismatch_behavior: 'drop_block' };

const errorResponse = (message: string) =>
  new Response(
    JSON.stringify({ type: 'error', error: { type: 'invalid_request_error', message } }),
    { status: 400 },
  );
const okResponse = () => new Response('{"content":[]}', { status: 200 });

const signedThinking = { type: 'thinking', thinking: '', signature: 'sig' };
const toolUse = { type: 'tool_use', id: 'toolu_1', name: 'read', input: {} };
const history = [
  { role: 'user', content: 'hi' },
  { role: 'assistant', content: [signedThinking, toolUse] },
  { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'toolu_1', content: 'ok' }] },
];

const bedrockRequest: ForwardOptions = {
  provider: 'bedrock',
  apiKey: 'bedrock-key',
  model: 'global.anthropic.claude-sonnet-5-6',
  apiMode: 'messages',
  sessionCacheKey: 'v1:session-a',
  body: { system: 'changed', messages: history },
  stream: false,
};

const sent = (call: number) => ({
  url: mockFetch.mock.calls[call][0] as string,
  beta: mockFetch.mock.calls[call][1].headers['anthropic-beta'] as string | undefined,
  body: JSON.parse(mockFetch.mock.calls[call][1].body as string),
});

describe('thinking block binding recovery', () => {
  let client: ProviderClient;

  beforeEach(() => {
    client = new ProviderClient();
    mockFetch.mockReset();
    mockFetch.mockImplementation(async () => okResponse());
  });

  it('resends a Bedrock request once with drop_block and its beta flag', async () => {
    mockFetch.mockResolvedValueOnce(errorResponse(BINDING_MESSAGE));

    const result = await client.forward(bedrockRequest);

    expect(result.response.status).toBe(200);
    expect(mockFetch).toHaveBeenCalledTimes(2);
    expect(sent(0).beta).toBeUndefined();
    expect(sent(0).body.thinking).toBeUndefined();
    expect(sent(1).url).toBe(
      'https://bedrock-runtime.us-east-1.amazonaws.com/anthropic/v1/messages',
    );
    expect(sent(1).beta).toBe(THINKING_BINDING_BETA);
    // These models think adaptively when `thinking` is omitted.
    expect(sent(1).body).toEqual({
      ...sent(0).body,
      thinking: { type: 'adaptive', block_binding: DROP_BLOCK },
    });
    expect(result.wireRequestBody).toEqual(sent(1).body);
  });

  it('keeps the setting for the conversation, and for that conversation only', async () => {
    mockFetch.mockResolvedValueOnce(errorResponse(BINDING_MESSAGE));
    await client.forward(bedrockRequest);
    mockFetch.mockClear();

    await client.forward(bedrockRequest);
    expect(mockFetch).toHaveBeenCalledTimes(1);
    expect(sent(0).body.thinking.block_binding).toEqual(DROP_BLOCK);
    expect(sent(0).beta).toBe(THINKING_BINDING_BETA);

    await client.forward({ ...bedrockRequest, sessionCacheKey: 'v1:session-b' });
    await client.forward({ ...bedrockRequest, model: 'global.anthropic.claude-opus-5-6' });
    // Nothing to drop: the request goes out unchanged.
    await client.forward({
      ...bedrockRequest,
      body: { messages: [{ role: 'user', content: 'hi' }] },
    });
    for (const call of [1, 2, 3]) {
      expect(sent(call).beta).toBeUndefined();
      expect(sent(call).body.thinking).toBeUndefined();
    }
  });

  it('covers a Bedrock connection with a stored region, streaming, without a session key', async () => {
    mockFetch.mockResolvedValueOnce(errorResponse(BINDING_MESSAGE));

    const result = await client.forward({
      ...bedrockRequest,
      sessionCacheKey: undefined,
      stream: true,
      customEndpoint: buildEndpointOverride(
        'https://bedrock-runtime.eu-west-1.amazonaws.com',
        'bedrock-runtime-anthropic',
      ),
      body: { ...bedrockRequest.body, thinking: { type: 'adaptive', display: 'summarized' } },
    });

    expect(result.response.status).toBe(200);
    expect(sent(1).url).toContain('bedrock-runtime.eu-west-1.amazonaws.com');
    expect(sent(1).body.stream).toBe(true);
    expect(sent(1).body.thinking).toEqual({
      type: 'adaptive',
      display: 'summarized',
      block_binding: DROP_BLOCK,
    });
  });

  it('covers thinking that Manifest replays for a Chat Completions caller', async () => {
    mockFetch.mockResolvedValueOnce(errorResponse(BINDING_MESSAGE));

    const result = await client.forward({
      ...bedrockRequest,
      provider: 'anthropic',
      authType: 'subscription',
      model: 'claude-opus-5-6',
      apiMode: 'chat_completions',
      thinkingLookup: () => [signedThinking],
      body: {
        messages: [
          { role: 'user', content: 'hi' },
          {
            role: 'assistant',
            tool_calls: [
              { id: 'toolu_1', type: 'function', function: { name: 'read', arguments: '{}' } },
            ],
          },
          { role: 'tool', tool_call_id: 'toolu_1', content: 'ok' },
        ],
      },
    });

    expect(result.response.status).toBe(200);
    expect(sent(1).body.thinking).toEqual({ type: 'adaptive', block_binding: DROP_BLOCK });
    // Added to the flags the subscription route needs, not in place of them.
    expect(sent(1).beta).toBe(`${sent(0).beta},${THINKING_BINDING_BETA}`);
  });

  it('removes the thinking blocks when thinking is off', async () => {
    mockFetch.mockResolvedValueOnce(errorResponse(BINDING_MESSAGE));

    await client.forward({
      ...bedrockRequest,
      body: { ...bedrockRequest.body, thinking: { type: 'disabled' } },
    });

    expect(sent(1).beta).toBeUndefined();
    expect(sent(1).body.thinking).toEqual({ type: 'disabled' });
    expect(JSON.stringify(sent(1).body.messages)).not.toContain('"thinking"');
    expect(sent(1).body.messages).toHaveLength(3);
  });

  it('sends the beta flag with a block_binding the caller set, and respects its value', async () => {
    mockFetch.mockResolvedValue(errorResponse(BINDING_MESSAGE));
    const thinking = {
      type: 'adaptive',
      block_binding: { prefix_mismatch_behavior: 'error' },
    };

    const result = await client.forward({
      ...bedrockRequest,
      body: { ...bedrockRequest.body, thinking },
    });

    expect(result.response.status).toBe(400);
    expect(await result.response.text()).toContain('bound to a different conversation');
    expect(mockFetch).toHaveBeenCalledTimes(1);
    expect(sent(0).beta).toBe(THINKING_BINDING_BETA);
    expect(sent(0).body.thinking).toEqual(thinking);
  });

  it('gives up after one resend', async () => {
    mockFetch.mockImplementation(async () => errorResponse(BINDING_MESSAGE));

    const result = await client.forward(bedrockRequest);

    expect(result.response.status).toBe(400);
    expect(mockFetch).toHaveBeenCalledTimes(2);
  });

  it('leaves other 400s alone, with a body that can still be read', async () => {
    mockFetch.mockResolvedValueOnce(errorResponse('max_tokens: required'));

    const result = await client.forward(bedrockRequest);

    expect(mockFetch).toHaveBeenCalledTimes(1);
    expect(await result.response.text()).toContain('max_tokens: required');
  });

  it('records the body that was answered, not the rejected one', async () => {
    mockFetch.mockResolvedValueOnce(errorResponse(BINDING_MESSAGE));
    const attempt = { id: 'attempt-1' } as unknown as ProviderAttemptRef;
    // Same contract as proxy.controller.ts: the first capture wins.
    attempt.startRecording = ({ requestBody }) => {
      attempt.recordingCapture ??= requestBody as never;
    };

    await client.forward({ ...bedrockRequest, attempt });

    expect(attempt.recordingCapture).toEqual(sent(1).body);
  });
});

describe('isThinkingBindingError', () => {
  it('treats an unreadable error body as unrelated', async () => {
    const response = { status: 400, clone: () => ({ text: () => Promise.reject(new Error()) }) };
    expect(await isThinkingBindingError(response as unknown as Response)).toBe(false);
  });
});

describe('dropOutdatedThinking', () => {
  it('drops a turn that held nothing but thinking when thinking is off', () => {
    const redacted = { type: 'redacted_thinking', data: 'x' };
    const result = dropOutdatedThinking({
      thinking: { type: 'between_tools' },
      messages: [history[0], { role: 'assistant', content: [redacted] }],
    });
    expect(result?.messages).toEqual([history[0]]);
  });

  it('leaves a caller that uses the deprecated alias alone', () => {
    const thinking = { type: 'adaptive', block_binding: { mismatch_behavior: 'error' } };
    expect(dropOutdatedThinking({ thinking, messages: history })).toBeNull();
  });
});

describe('ThinkingBindingMemory', () => {
  afterEach(() => jest.useRealTimers());

  it('forgets a conversation after 30 idle minutes', () => {
    jest.useFakeTimers();
    const memory = new ThinkingBindingMemory();
    memory.remember('a');
    jest.advanceTimersByTime(20 * 60 * 1000);
    expect(memory.has('a')).toBe(true);
    jest.advanceTimersByTime(20 * 60 * 1000);
    expect(memory.has('a')).toBe(true);
    jest.advanceTimersByTime(31 * 60 * 1000);
    expect(memory.has('a')).toBe(false);
  });

  it('evicts the least recently used conversation when full', () => {
    const memory = new ThinkingBindingMemory();
    for (let i = 0; i < MAX_CONVERSATIONS; i++) memory.remember(`c${i}`);
    expect(memory.has('c0')).toBe(true);
    memory.remember('new');
    expect(memory.has('c0')).toBe(true);
    expect(memory.has('c1')).toBe(false);
  });
});
