import { catalogFixture, type RawCatalog } from './catalog-fixture.spec';
import {
  DEFAULT_IMMINENT_DAYS,
  parseModelDeprecationCatalog,
} from './model-deprecation-catalog.parser';

function withChange(change: (doc: RawCatalog) => void): RawCatalog {
  const doc = catalogFixture();
  change(doc);
  return doc;
}

describe('parseModelDeprecationCatalog', () => {
  it('indexes providers, aliases and models from a valid document', () => {
    const catalog = parseModelDeprecationCatalog(catalogFixture());

    expect(catalog.generatedAt).toBe('2026-11-27T21:00:12.419Z');
    expect(catalog.imminentDays).toBe(30);
    expect(catalog.providers.get('gemini-api')).toEqual({
      slug: 'gemini-api',
      name: 'Gemini API',
      aliases: ['gemini', 'google'],
      url: 'https://manifest.build/models/gemini-api/',
    });
    expect(catalog.providerSlugByAlias.get('google')).toBe('gemini-api');
    expect(catalog.modelsByProvider.get('openai')?.get('gpt-4o')).toEqual({
      provider: 'openai',
      model: 'gpt-4o',
      outcome: 'fails',
      announced_on: '2026-06-01',
      shutdown_on: '2026-12-09',
      replacement: 'Move to gpt-5.1, recommended by OpenAI.',
      url: 'https://manifest.build/models/openai/gpt-4o/',
    });
  });

  it('ignores unknown fields and skips entries with an unknown outcome', () => {
    const catalog = parseModelDeprecationCatalog(catalogFixture());

    expect(catalog.modelsByProvider.get('openai')?.has('gpt-4.1-nano')).toBe(false);
    expect(catalog.modelsByProvider.get('openai')?.get('gpt-4o')).not.toHaveProperty('family');
  });

  it('accepts an empty catalogue', () => {
    const catalog = parseModelDeprecationCatalog({ version: 1, providers: [], models: [] });

    expect(catalog.modelCount).toBe(0);
    expect(catalog.generatedAt).toBeNull();
    expect(catalog.imminentDays).toBe(DEFAULT_IMMINENT_DAYS);
  });

  it('lets a provider answer to its own slug, even with no alias', () => {
    const catalog = parseModelDeprecationCatalog({
      version: 1,
      providers: [{ slug: 'groq', name: 'Groq', aliases: [] }],
      models: [],
    });

    expect(catalog.providerSlugByAlias.get('groq')).toBe('groq');
  });

  it('lowercases aliases and model keys, and defaults optional fields to null', () => {
    const catalog = parseModelDeprecationCatalog({
      version: 1,
      providers: [{ slug: 'openai', name: 'OpenAI', aliases: [' OpenAI '] }],
      models: [{ provider: 'openai', model: ' GPT-4o ', outcome: 'fails', replacement: '  ' }],
    });

    expect(catalog.providers.get('openai')?.url).toBeNull();
    expect(catalog.providerSlugByAlias.get('openai')).toBe('openai');
    expect(catalog.modelsByProvider.get('openai')?.get('gpt-4o')).toEqual({
      provider: 'openai',
      model: 'GPT-4o',
      outcome: 'fails',
      announced_on: null,
      shutdown_on: null,
      replacement: null,
      url: null,
    });
  });

  it('keeps the first of two entries for the same model', () => {
    const catalog = parseModelDeprecationCatalog(
      withChange((doc) => {
        doc.models.push({ provider: 'openai', model: 'GPT-4O', outcome: 'redirected' });
      }),
    );

    expect(catalog.modelsByProvider.get('openai')?.get('gpt-4o')?.outcome).toBe('fails');
    expect(catalog.modelCount).toBe(6);
  });

  it('drops an alias that two providers claim', () => {
    const catalog = parseModelDeprecationCatalog(
      withChange((doc) => {
        doc.providers.push({ slug: 'vertex-ai', name: 'Vertex AI', aliases: ['vertex', 'google'] });
        doc.providers.push({ slug: 'dup', name: 'Dup', aliases: ['dup', 'dup'] });
      }),
    );

    expect(catalog.providerSlugByAlias.has('google')).toBe(false);
    expect(catalog.providerSlugByAlias.get('gemini')).toBe('gemini-api');
    expect(catalog.providerSlugByAlias.get('vertex')).toBe('vertex-ai');
    // The same alias repeated inside one provider is not a conflict.
    expect(catalog.providerSlugByAlias.get('dup')).toBe('dup');
  });

  it.each([
    ['a non-object document', [], 'the document is not a JSON object'],
    ['a null document', null, 'the document is not a JSON object'],
    ['an unknown version', { version: 2, providers: [], models: [] }, 'unsupported version 2'],
    ['a missing version', { providers: [], models: [] }, 'unsupported version undefined'],
    ['a string version', { version: '1', providers: [], models: [] }, 'unsupported version "1"'],
    ['missing providers', { version: 1, models: [] }, '"providers" is not an array'],
    ['missing models', { version: 1, providers: [] }, '"models" is not an array'],
  ])('rejects %s', (_label, doc, message) => {
    expect(() => parseModelDeprecationCatalog(doc)).toThrow(message);
  });

  it.each([
    ['a negative number', -1],
    ['a fraction', 1.5],
    ['a string', '30'],
    ['an absurdly large number', 100000],
  ])('rejects imminent_days given as %s', (_label, value) => {
    expect(() =>
      parseModelDeprecationCatalog(
        withChange((doc) => {
          doc.imminent_days = value;
        }),
      ),
    ).toThrow('"imminent_days" is not a whole number of days');
  });

  it.each([
    [
      'a provider that is not an object',
      (doc: RawCatalog) => doc.providers.push('x' as never),
      'providers[4] is not an object',
    ],
    [
      'a provider without a slug',
      (doc: RawCatalog) => delete doc.providers[0].slug,
      'providers[0].slug is not a string',
    ],
    [
      'a provider with a blank name',
      (doc: RawCatalog) => (doc.providers[0].name = ' '),
      'providers[0].name is not a string',
    ],
    [
      'aliases that are not a list',
      (doc: RawCatalog) => (doc.providers[0].aliases = 'openai'),
      'providers[0].aliases is not a list of strings',
    ],
    [
      'an alias that is not a string',
      (doc: RawCatalog) => (doc.providers[0].aliases = [1]),
      'providers[0].aliases is not a list of strings',
    ],
    [
      'a provider url that is not http',
      (doc: RawCatalog) => (doc.providers[0].url = 'javascript:alert(1)'),
      'providers[0].url is not an http(s) URL',
    ],
    [
      'a provider listed twice',
      (doc: RawCatalog) => doc.providers.push({ ...doc.providers[0] }),
      'provider "openai" is listed twice',
    ],
    [
      'a model that is not an object',
      (doc: RawCatalog) => doc.models.push(null as never),
      'models[7] is not an object',
    ],
    [
      'a model without a provider',
      (doc: RawCatalog) => delete doc.models[0].provider,
      'models[0].provider is not a string',
    ],
    [
      'a model without an id',
      (doc: RawCatalog) => (doc.models[0].model = 42),
      'models[0].model is not a string',
    ],
    [
      'a model without an outcome',
      (doc: RawCatalog) => delete doc.models[0].outcome,
      'models[0].outcome is not a string',
    ],
    [
      'a model of an unlisted provider',
      (doc: RawCatalog) => (doc.models[0].provider = 'nope'),
      'models[0] names the unknown provider "nope"',
    ],
    [
      'a shutdown date in another format',
      (doc: RawCatalog) => (doc.models[0].shutdown_on = '09/12/2026'),
      'models[0].shutdown_on is not a YYYY-MM-DD date',
    ],
    [
      'a shutdown date that is not a string',
      (doc: RawCatalog) => (doc.models[0].shutdown_on = 20261209),
      'models[0].shutdown_on is not a YYYY-MM-DD date',
    ],
    [
      'a day that does not exist',
      (doc: RawCatalog) => (doc.models[0].announced_on = '2027-02-30'),
      'models[0].announced_on is not a YYYY-MM-DD date',
    ],
    [
      'a month that does not exist',
      (doc: RawCatalog) => (doc.models[0].announced_on = '2027-13-45'),
      'models[0].announced_on is not a YYYY-MM-DD date',
    ],
    [
      'a replacement that is not text',
      (doc: RawCatalog) => (doc.models[0].replacement = 5),
      'models[0].replacement is not a string',
    ],
    [
      'a model url that is not a URL',
      (doc: RawCatalog) => (doc.models[0].url = 'not a url'),
      'models[0].url is not an http(s) URL',
    ],
  ])('rejects %s', (_label, change, message) => {
    expect(() => parseModelDeprecationCatalog(withChange(change))).toThrow(message);
  });
});
