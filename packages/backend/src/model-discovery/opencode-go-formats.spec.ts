import { Logger } from '@nestjs/common';
import { OpencodeGoFormats, parseOpencodeGoFormats } from './opencode-go-formats';

const HOUR = 60 * 60 * 1000;
const list = (...data: unknown[]) => ({ object: 'list', data });
const model = (id: string, recommended_api: string, ...apis: string[]) => ({
  id,
  recommended_api,
  api: Object.fromEntries((apis.length ? apis : [recommended_api]).map((a) => [a, {}])),
});
const answer = (body: unknown, ok = true) =>
  ({ ok, status: ok ? 200 : 503, json: async () => body }) as Response;

describe('parseOpencodeGoFormats', () => {
  it('reads the API of each model', () => {
    const formats = parseOpencodeGoFormats(
      list(
        model('GLM-5.4', 'chat-completions'),
        model('claude-haiku-5-5', 'messages'),
        model('gpt-6-luna', 'responses'),
      ),
    );
    expect([...formats]).toEqual([
      ['glm-5.4', 'openai'],
      ['claude-haiku-5-5', 'anthropic'],
      ['gpt-6-luna', 'responses'],
    ]);
  });

  it('takes another API the gateway speaks when the recommended one is not', () => {
    const formats = parseOpencodeGoFormats(
      list(model('mixed', 'interactions', 'interactions', 'messages')),
    );
    expect(formats.get('mixed')).toBe('anthropic');
  });

  it('leaves out models no supported API serves, and malformed entries', () => {
    const formats = parseOpencodeGoFormats(
      list(model('gemini-4-argon', 'interactions'), { id: 'bare' }, { id: 7 }, null),
    );
    expect(formats.size).toBe(0);
    expect(parseOpencodeGoFormats('nope').size).toBe(0);
    expect(parseOpencodeGoFormats({ data: {} }).size).toBe(0);
  });
});

describe('OpencodeGoFormats', () => {
  let fetchMock: jest.SpyInstance;
  let now: number;

  beforeEach(() => {
    now = 1_000_000;
    jest.spyOn(Date, 'now').mockImplementation(() => now);
    jest.spyOn(Logger.prototype, 'warn').mockImplementation();
    fetchMock = jest.spyOn(global, 'fetch');
  });
  afterEach(() => jest.restoreAllMocks());

  it('shares one request between concurrent reads and keeps it for an hour', async () => {
    fetchMock.mockResolvedValue(answer(list(model('gpt-6-luna', 'responses'))));
    const formats = new OpencodeGoFormats();
    await expect(
      Promise.all([formats.resolve('gpt-6-luna'), formats.resolve('GPT-6-Luna')]),
    ).resolves.toEqual(['responses', 'responses']);
    await expect(formats.resolve('unknown')).resolves.toBeNull();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('answers from the last copy while it refreshes, and keeps it when that fails', async () => {
    fetchMock.mockResolvedValueOnce(answer(list(model('gpt-6-luna', 'responses'))));
    const formats = new OpencodeGoFormats();
    await formats.resolve('gpt-6-luna');
    now += HOUR;
    fetchMock.mockResolvedValue(answer({}, false));
    await expect(formats.resolve('gpt-6-luna')).resolves.toBe('responses');
    await new Promise(setImmediate);
    await expect(formats.resolve('gpt-6-luna')).resolves.toBe('responses');
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('waits five minutes after a failure before it asks again', async () => {
    fetchMock.mockRejectedValueOnce(new Error('offline'));
    const formats = new OpencodeGoFormats();
    await expect(formats.resolve('gpt-6-luna')).resolves.toBeNull();
    await expect(formats.resolve('gpt-6-luna')).resolves.toBeNull();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    now += 5 * 60 * 1000;
    fetchMock.mockResolvedValueOnce(answer(list()));
    await formats.resolve('gpt-6-luna');
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(Logger.prototype.warn).toHaveBeenCalledTimes(2);
  });
});
