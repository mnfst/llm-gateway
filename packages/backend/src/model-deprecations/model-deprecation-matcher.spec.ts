import { catalogFixture } from './catalog-fixture.spec';
import { parseModelDeprecationCatalog } from './model-deprecation-catalog.parser';
import { matchCatalogModel, modelIdCandidates } from './model-deprecation-matcher';

const catalog = parseModelDeprecationCatalog(catalogFixture());
const match = (provider: string, model: string) => matchCatalogModel(catalog, provider, model);

describe('matchCatalogModel', () => {
  it('matches a model by its exact id under its own provider', () => {
    const found = match('openai', 'gpt-4o');

    expect(found?.provider.slug).toBe('openai');
    expect(found?.model.model).toBe('gpt-4o');
  });

  it('ignores case and surrounding spaces', () => {
    expect(match(' OpenAI ', 'GPT-4o')?.model.model).toBe('gpt-4o');
  });

  it('resolves a gateway alias through the registry, then the catalogue aliases', () => {
    expect(match('gemini', 'gemini-2.0-flash')?.provider.slug).toBe('gemini-api');
    expect(match('google', 'gemini-2.0-flash')?.provider.slug).toBe('gemini-api');
  });

  it('resolves a provider name the registry only knows once normalised', () => {
    expect(match('Open-AI', 'gpt-4o')?.provider.slug).toBe('openai');
    expect(match('open.router', 'openai/gpt-4o')?.provider.slug).toBe('openrouter');
  });

  it('never matches across providers', () => {
    // gpt-4o is deprecated at OpenAI, not at Anthropic or on the free Gemini tier.
    expect(match('anthropic', 'gpt-4o')).toBeNull();
    expect(match('gemini-free', 'gemini-2.0-flash')).toBeNull();
  });

  it('returns null for a provider outside the registry or the catalogue', () => {
    expect(match('custom:7d0f', 'gpt-4o')).toBeNull();
    expect(match('not-a-provider', 'gpt-4o')).toBeNull();
    expect(match('mistral', 'mistral-large')).toBeNull();
  });

  it('returns null when the catalogue lists the provider but none of its models', () => {
    const empty = parseModelDeprecationCatalog({
      version: 1,
      providers: [{ slug: 'openai', name: 'OpenAI', aliases: ['openai'] }],
      models: [],
    });

    expect(matchCatalogModel(empty, 'openai', 'gpt-4o')).toBeNull();
  });

  it('does not fuzzy-match on dates, versions or prefixes', () => {
    expect(match('openai', 'gpt-4o-2024-08-06')).toBeNull();
    expect(match('openai', 'gpt-4o-mini')).toBeNull();
    expect(match('anthropic', 'claude-sonnet-4-5')).toBeNull();
    expect(match('openai', 'openai/gpt-4o')).toBeNull();
    expect(match('openai', '')).toBeNull();
  });

  it('strips the subscription suffix the gateway adds', () => {
    expect(match('openai', 'gpt-4o-subscription')?.model.model).toBe('gpt-4o');
  });

  it('strips an OpenRouter routing variant, for OpenRouter only', () => {
    expect(match('openrouter', 'openai/gpt-4o:free')?.model.model).toBe('openai/gpt-4o');
    expect(match('openrouter', 'openai/gpt-4o:nitro')?.model.model).toBe('openai/gpt-4o');
    expect(match('openai', 'gpt-4o:free')).toBeNull();
  });

  it('prefers the exact id over the id without its routing variant', () => {
    const doc = catalogFixture();
    doc.models.push({ provider: 'openrouter', model: 'openai/gpt-4o:free', outcome: 'redirected' });
    const withVariant = parseModelDeprecationCatalog(doc);

    expect(matchCatalogModel(withVariant, 'openrouter', 'openai/gpt-4o:free')?.model.outcome).toBe(
      'redirected',
    );
  });
});

describe('modelIdCandidates', () => {
  it('lists the exact id first', () => {
    expect(modelIdCandidates('openai', 'GPT-4o')).toEqual(['gpt-4o']);
    expect(modelIdCandidates('openai', 'gpt-4o-subscription')).toEqual([
      'gpt-4o-subscription',
      'gpt-4o',
    ]);
  });

  it('adds variant-free ids for OpenRouter only', () => {
    expect(modelIdCandidates('openrouter', 'qwen/qwen3-coder:free')).toEqual([
      'qwen/qwen3-coder:free',
      'qwen/qwen3-coder',
    ]);
    expect(modelIdCandidates('ollama', 'llama3:8b')).toEqual(['llama3:8b']);
  });

  it('drops empty candidates', () => {
    expect(modelIdCandidates('openai', ' ')).toEqual([]);
    expect(modelIdCandidates('openai', '-subscription')).toEqual(['-subscription']);
  });
});
