import { RouteTestRefusal, RouteTestService } from './route-test.service';
import type { ApiKeyGeneratorService } from '../../otlp/services/api-key.service';
import type { ConfigService } from '@nestjs/config';

/** A ConfigService that answers `app.*` from a plain object. */
const configWith = (app: Record<string, unknown>) =>
  ({
    get: (path: string, fallback?: unknown) => app[path.replace(/^app\./, '')] ?? fallback,
  }) as unknown as ConfigService;

describe('RouteTestService', () => {
  const originalFetch = global.fetch;
  const originalEnv = { ...process.env };
  let getKeyForAgent: jest.Mock;
  let service: RouteTestService;

  beforeEach(() => {
    getKeyForAgent = jest.fn().mockResolvedValue({ keyPrefix: 'mnfst_ab', fullKey: 'mnfst_abc' });
    service = new RouteTestService(
      { getKeyForAgent } as unknown as ApiKeyGeneratorService,
      configWith({ port: 38123, bindAddress: '127.0.0.1' }),
    );
  });

  afterEach(() => {
    global.fetch = originalFetch;
    process.env = { ...originalEnv };
  });

  const key = { agent_name: 'default', agent_platform: null };
  const completion = (content: string) =>
    new Response(
      JSON.stringify({
        model: 'gpt-4o-mini',
        choices: [{ message: { content } }],
        usage: { prompt_tokens: 3, completion_tokens: 1 },
      }),
      { status: 200 },
    );

  it('sends a chat completion to its own listener by default, with the key secret', async () => {
    // The public URL may not be reachable from inside the process: it is not used.
    process.env['BETTER_AUTH_URL'] = 'http://localhost:39999/';
    const fetchMock = jest.fn().mockResolvedValue(completion('OK'));
    global.fetch = fetchMock;

    const result = await service.run('tenant-1', key, {});

    expect(getKeyForAgent).toHaveBeenCalledWith('tenant-1', 'default');
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('http://127.0.0.1:38123/v1/chat/completions');
    expect((init.headers as Record<string, string>)['Authorization']).toBe('Bearer mnfst_abc');
    expect(JSON.parse(init.body as string)).toEqual({
      model: 'auto',
      messages: [{ role: 'user', content: 'Reply with exactly: OK' }],
    });
    expect(result).toMatchObject({
      agent: 'default',
      ok: true,
      surface: 'chat_completions',
      requested_model: 'auto',
      served_model: 'gpt-4o-mini',
      tokens: 4,
      reply: 'OK',
    });
    expect(result).not.toHaveProperty('platform');
  });

  it('reaches a wildcard bind on loopback, and port 3001 when none is configured', async () => {
    const fetchMock = jest.fn().mockResolvedValue(completion('OK'));
    global.fetch = fetchMock;
    const onWildcard = new RouteTestService(
      { getKeyForAgent } as unknown as ApiKeyGeneratorService,
      configWith({ bindAddress: '0.0.0.0' }),
    );

    await onWildcard.run('tenant-1', key, {});

    expect(fetchMock.mock.calls[0][0]).toBe('http://127.0.0.1:3001/v1/chat/completions');
  });

  it('refuses, without a request, on a gateway bound to a scoped IPv6 address', async () => {
    const fetchMock = jest.fn();
    global.fetch = fetchMock;
    const onScoped = new RouteTestService(
      { getKeyForAgent } as unknown as ApiKeyGeneratorService,
      configWith({ port: 3001, bindAddress: 'fe80::1%eth0' }),
    );

    await expect(onScoped.run('tenant-1', key, {})).rejects.toThrow(RouteTestRefusal);
    await expect(onScoped.run('tenant-1', key, {})).rejects.toThrow('fe80::1%eth0');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("uses the surface of the key's tool and an explicit origin", async () => {
    const fetchMock = jest
      .fn()
      .mockResolvedValue(
        new Response(JSON.stringify({ content: [{ type: 'text', text: 'HI' }] }), { status: 200 }),
      );
    global.fetch = fetchMock;
    const result = await service.run(
      'tenant-1',
      { agent_name: 'cc', agent_platform: 'claude-code' },
      {},
      'http://gw',
    );
    expect(fetchMock.mock.calls[0][0]).toBe('http://gw/v1/messages');
    expect(result).toMatchObject({ surface: 'messages', platform: 'claude-code', reply: 'HI' });
  });

  it('throws the text of a Manifest error the proxy answered', async () => {
    global.fetch = jest
      .fn()
      .mockResolvedValue(completion('[🦚 Manifest M101] No provider is connected yet.'));
    await expect(service.run('tenant-1', key, {}, 'http://gw')).rejects.toThrow(
      '[🦚 Manifest M101] No provider is connected yet.',
    );
  });

  it('throws when the key has no readable secret', async () => {
    getKeyForAgent.mockResolvedValueOnce({ keyPrefix: 'mnfst_ab' });
    await expect(service.run('tenant-1', key, {}, 'http://gw')).rejects.toThrow(
      'No active key for this agent',
    );
  });

  it('answers a refusal as a RouteTestRefusal', async () => {
    global.fetch = jest
      .fn()
      .mockResolvedValue(completion('[🦚 Manifest M101] No provider is connected yet.'));
    await expect(service.run('tenant-1', key, {}, 'http://gw')).rejects.toBeInstanceOf(
      RouteTestRefusal,
    );
  });

  it('turns a request that outlives the timeout into a refusal', async () => {
    jest.useFakeTimers();
    try {
      global.fetch = jest.fn(
        (_url: string, init: RequestInit) =>
          new Promise<Response>((_resolve, reject) => {
            init.signal!.addEventListener('abort', () => reject(new Error('aborted')));
          }),
      ) as unknown as typeof fetch;
      const outcome = service.run('tenant-1', key, {}, 'http://gw');
      const settled = expect(outcome).rejects.toThrow(
        new RouteTestRefusal('The test request got no answer within 120 seconds'),
      );
      await jest.advanceTimersByTimeAsync(120_000);
      await settled;
    } finally {
      jest.useRealTimers();
    }
  });

  it('answers a gateway it cannot reach as a refusal, without the network detail', async () => {
    global.fetch = jest.fn().mockRejectedValue(new Error('connect ECONNREFUSED 10.0.0.5:3001'));
    await expect(service.run('tenant-1', key, {}, 'http://gw')).rejects.toThrow(
      new RouteTestRefusal(
        'The test request could not reach the gateway at http://gw/v1/chat/completions',
      ),
    );
  });

  it('lets a database fault reading the key through as it is', async () => {
    getKeyForAgent.mockRejectedValueOnce(new Error('connection terminated'));
    const outcome = service.run('tenant-1', key, {}, 'http://gw');
    await expect(outcome).rejects.toThrow('connection terminated');
    await expect(outcome).rejects.not.toBeInstanceOf(RouteTestRefusal);
  });
});
