import { catalogKey, parseModelCatalog, publicHttpsUrl } from './model-catalog.parser';

const provider = (id: string, extra: Record<string, unknown> = {}) => ({
  id,
  name: id.toUpperCase(),
  aliases: ['alias', 42, 'has space'],
  connections: [
    { auth_type: 'api_key' },
    { auth_type: 'subscription' },
    { auth_type: 'bogus' },
    'x',
  ],
  ...extra,
});

const model = (extra: Record<string, unknown> = {}) => ({
  provider: 'openai',
  auth_type: 'api_key',
  id: 'gpt-a',
  name: 'GPT A',
  status: 'active',
  capabilities: ['tools', 7],
  first_seen_at: '2026-12-15T00:00:00.000Z',
  ...extra,
});

function doc(models: unknown[], providers: unknown[] = [provider('openai')]) {
  return { schema_version: 1, version: 3, generated_at: '2026-12-15', providers, models };
}

describe('parseModelCatalog', () => {
  it('rejects documents that are not version 1 or lack their arrays', () => {
    expect(() => parseModelCatalog(null)).toThrow('not a version 1');
    expect(() => parseModelCatalog({ schema_version: 2 })).toThrow('not a version 1');
    expect(() =>
      parseModelCatalog({ schema_version: 1, version: 'x', providers: [], models: [] }),
    ).toThrow('missing');
    expect(() =>
      parseModelCatalog({ schema_version: 1, version: 1, providers: {}, models: [] }),
    ).toThrow();
  });

  it('parses providers with their display data and connections', () => {
    const catalog = parseModelCatalog(
      doc(
        [],
        [
          provider('openai', {
            kind: 'inference',
            description: 'GPT models',
            logo: 'data:image/png;base64,iVBORw0KGgo=',
            color: '#10a37f',
            sort_order: 20,
            connections: [
              {
                auth_type: 'api_key',
                label: 'API key',
                api_surfaces: ['openai-chat', 7],
                base_url: 'https://api.openai.com/v1',
                key_prefix: 'sk-',
                key_url: 'https://platform.openai.com/api-keys',
                builtin: true,
                closed: false,
                note: null,
              },
              { auth_type: 'subscription', closed: true, note: 'Closed', builtin: false },
              { auth_type: 'bogus' },
              'x',
            ],
          }),
        ],
      ),
    );
    expect(catalog.version).toBe(3);
    expect(catalog.generatedAt).toBe('2026-12-15');
    expect(catalog.providers.get('openai')).toEqual({
      id: 'openai',
      name: 'OPENAI',
      aliases: ['alias'],
      kind: 'inference',
      description: 'GPT models',
      logo: 'data:image/png;base64,iVBORw0KGgo=',
      color: '#10a37f',
      sortOrder: 20,
      connections: [
        {
          authType: 'api_key',
          label: 'API key',
          apiSurfaces: ['openai-chat'],
          baseUrl: 'https://api.openai.com/v1',
          keyPrefix: 'sk-',
          keyUrl: 'https://platform.openai.com/api-keys',
          builtin: true,
          closed: false,
          note: null,
        },
        {
          authType: 'subscription',
          label: null,
          apiSurfaces: [],
          baseUrl: null,
          keyPrefix: null,
          keyUrl: null,
          builtin: false,
          closed: true,
          note: 'Closed',
        },
      ],
    });
  });

  it('drops unsafe logos, colors and URLs', () => {
    const catalog = parseModelCatalog(
      doc(
        [],
        [
          provider('acme', {
            kind: 7,
            logo: 'https://cdn.example/logo.svg',
            color: 'red',
            sort_order: 'first',
            description: 'x'.repeat(301),
            connections: [
              { auth_type: 'api_key', base_url: 'https://10.0.0.1/v1', key_url: 'http://acme.ai' },
              { auth_type: 'subscription', base_url: 'https://localhost/v1', key_url: 'not a url' },
              { auth_type: 'local', base_url: 'https://u:p@acme.ai/v1', key_url: 5 },
            ],
          }),
        ],
      ),
    );
    const acme = catalog.providers.get('acme')!;
    expect(acme).toMatchObject({
      kind: 'inference',
      logo: null,
      color: null,
      sortOrder: 1000,
      description: null,
    });
    expect(acme.connections.map((c) => [c.baseUrl, c.keyUrl])).toEqual([
      [null, null],
      [null, null],
      [null, null],
    ]);
  });

  it.each([
    ['https://api.acme.ai/v1', 'https://api.acme.ai/v1'],
    ['https://printer.local/v1', null],
    ['https://api.localhost', null],
    ['https://[::1]/v1', null],
    ['https://intranet/v1', null],
    [42, null],
  ])('public base URL %s -> %s', (raw, expected) => {
    expect(publicHttpsUrl(raw)).toBe(expected);
  });

  it('drops malformed providers and models, and local models, instead of failing', () => {
    const catalog = parseModelCatalog(
      doc(
        [
          model(),
          model({ id: 'bad id' }),
          model({ auth_type: 'bogus' }),
          model({ auth_type: 'local', id: 'llama9' }),
          model({ status: 'hidden' }),
          model({ provider: 'unknown' }),
          'nope',
        ],
        [
          provider('openai'),
          { id: 'x' },
          { name: 'no id' },
          provider('noconn', { connections: undefined, aliases: undefined }),
        ],
      ),
    );
    expect(catalog.modelCount).toBe(1);
    expect([...catalog.providers.keys()]).toEqual(['openai', 'noconn']);
    expect(catalog.providers.get('noconn')).toMatchObject({ aliases: [], connections: [] });
  });

  it('normalises model fields', () => {
    const catalog = parseModelCatalog(
      doc([
        model({
          name: ' ',
          wire_id: 'wire',
          context_window: 1000,
          max_output_tokens: 1.5,
          input_modalities: ['text', 'text', 'pdf', 3],
          output_modalities: ['pdf'],
          pricing: { input: 0.000001, output: -1 },
          first_seen_at: null,
          capabilities: 'tools',
        }),
        model({ id: 'gpt-b', auth_type: 'subscription', generated_at: undefined }),
      ]),
    );
    const [a] = catalog.models.get(catalogKey('OpenAI', 'api_key'))!;
    expect(a).toEqual({
      provider: 'openai',
      authType: 'api_key',
      id: 'gpt-a',
      name: 'gpt-a',
      wireId: 'wire',
      status: 'active',
      contextWindow: 1000,
      maxOutputTokens: null,
      inputModalities: ['text'],
      outputModalities: null,
      capabilities: [],
      inputPricePerToken: 0.000001,
      outputPricePerToken: null,
      firstSeenAt: null,
      params: null,
    });
    expect(catalog.models.get('openai|subscription')![0]!.capabilities).toEqual(['tools']);
  });

  it('refuses a catalog without a usable date, since the date orders the copies', () => {
    for (const generated_at of [5, undefined, 'soon']) {
      expect(() => parseModelCatalog({ ...doc([]), generated_at })).toThrow('missing its version');
    }
  });

  it('keeps only a real first seen date', () => {
    const models = parseModelCatalog(
      doc([
        model({ id: 'a', first_seen_at: '2026-12-01T00:00:00Z' }),
        model({ id: 'b', first_seen_at: 'soon' }),
      ]),
    ).models.get(catalogKey('openai', 'api_key'));
    expect(models!.map((m) => m.firstSeenAt)).toEqual(['2026-12-01T00:00:00Z', null]);
  });
});
