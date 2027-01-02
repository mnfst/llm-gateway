import { createUpstreamFetch } from './upstream-fetch';

describe('createUpstreamFetch', () => {
  const url = new URL('https://mcp.example.com/mcp');
  const fetchMock = jest.spyOn(globalThis, 'fetch');
  const build = (maxBytes = 100, onTooLarge = jest.fn()) => ({
    onTooLarge,
    send: createUpstreamFetch({ url, signal: new AbortController().signal, maxBytes, onTooLarge }),
  });

  beforeEach(() => fetchMock.mockReset());
  afterAll(() => fetchMock.mockRestore());

  it('refuses any other host', async () => {
    await expect(build().send('https://evil.example.com/mcp', { method: 'POST' })).rejects.toThrow(
      'another host',
    );
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('skips the notification stream, but lets a stream resume', async () => {
    expect((await build().send(url)).status).toBe(405);
    expect(fetchMock).not.toHaveBeenCalled();
    fetchMock.mockResolvedValue(new Response(null, { status: 204 }));
    await build().send(url, { headers: { 'Last-Event-ID': '4' } });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(new Headers(fetchMock.mock.calls[0]![1]!.headers).get('last-event-id')).toBe('4');
  });

  it('never lets fetch follow a redirect by itself', async () => {
    fetchMock.mockImplementation(async () => new Response('ok'));
    const { send } = build();
    await send(url, { method: 'POST', redirect: 'follow' });
    await send(url, { method: 'POST', redirect: 'manual', signal: AbortSignal.timeout(1000) });
    await send(url, { method: 'DELETE' });
    expect(fetchMock.mock.calls.map(([, init]) => init?.redirect)).toEqual([
      'error',
      'manual',
      'error',
    ]);
  });

  it('counts the bytes of the whole exchange', async () => {
    fetchMock.mockImplementation(async () => new Response('x'.repeat(60)));
    const { send, onTooLarge } = build(100);
    await expect((await send(url, { method: 'POST' })).text()).resolves.toHaveLength(60);
    await expect((await send(url, { method: 'POST' })).text()).rejects.toThrow();
    expect(onTooLarge).toHaveBeenCalledTimes(1);
  });
});
