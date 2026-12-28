import { StoreCatalogBuilder, type CatalogEntry } from './store-catalog';

const entry = (over: Partial<CatalogEntry>): CatalogEntry => ({
  provider: 'openai',
  providerName: 'OpenAI',
  authType: 'api_key',
  model: 'gpt-5.5',
  ...over,
});
const build = (...entries: CatalogEntry[]) => {
  const builder = new StoreCatalogBuilder();
  entries.forEach((e) => builder.add(e));
  return builder.build();
};

describe('StoreCatalogBuilder', () => {
  it('makes one item of a model several providers serve, named by its maker', () => {
    const items = build(
      entry({
        provider: 'openrouter',
        providerName: 'OpenRouter',
        model: 'openai/gpt-5.5',
        name: 'GPT 5.5 (router)',
        inputPricePerToken: 0.0000055,
        contextWindow: 400_000,
        reasoning: true,
      }),
      entry({
        name: 'GPT-5.5',
        inputPricePerToken: 0.000005,
        outputPricePerToken: 0.00003,
        contextWindow: 1_050_000,
        capabilities: ['tools'],
        inputModalities: ['text', 'image', 'audio', 'video'],
        outputModalities: ['text'],
      }),
      entry({ authType: 'subscription', inputPricePerToken: 0 }),
    );

    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({
      id: 'openai/gpt-5-5',
      name: 'GPT-5.5',
      maker_name: 'OpenAI',
      active: false,
      context_window: 400_000,
      input_modalities: ['text', 'image', 'audio', 'video'],
      features: ['reasoning', 'tools', 'vision', 'audio', 'video'],
    });
    expect(items[0].offers.map((o) => [o.provider, o.auth_type, o.input_price])).toEqual([
      ['openrouter', 'api_key', 5.5],
      ['openai', 'api_key', 5],
      // A price on a plan would read as an extra cost.
      ['openai', 'subscription', null],
    ]);
  });

  it('gathers the connections of one offer, and is active as soon as one is', () => {
    const [item] = build(
      entry({ connection: { id: 'a', label: 'A', active: false } }),
      entry({ connection: { id: 'b', label: 'B', active: true } }),
    );
    expect(item.active).toBe(true);
    expect(item.offers).toHaveLength(1);
    expect(item.offers[0].connections.map((c) => c.id)).toEqual(['a', 'b']);
  });

  it('gives a host its own model, unless exactly one maker has a model of that name', () => {
    const host = { provider: 'opencode-zen', providerName: 'OpenCode Zen' };
    const items = build(
      // Read before its maker is known: the order of the providers does not matter.
      entry({ ...host, model: 'opencode-zen/big-pickle' }),
      entry({ provider: 'openrouter', providerName: 'OpenRouter', model: 'stealth/big-pickle' }),
      entry({ ...host, model: 'opencode-zen/only-here' }),
      entry({
        provider: 'opencode-go',
        providerName: 'OpenCode Go',
        model: 'opencode-go/only-here',
      }),
    );
    expect(items.map((item) => [item.id, item.offers.length])).toEqual([
      ['opencode-zen/only-here', 2],
      ['stealth/big-pickle', 2],
    ]);
  });

  it('keeps the facts of an entry without its offer, and drops a model nobody offers', () => {
    const builder = new StoreCatalogBuilder();
    builder.add(entry({ name: 'GPT-5.5', reasoning: true }), { offer: false });
    builder.add(entry({ model: 'gpt-old' }), { offer: false });
    builder.add(entry({ connection: { id: 'a', label: 'A', active: true } }));
    expect(builder.build()).toMatchObject([
      { name: 'GPT-5.5', features: ['reasoning'], offers: [{ model: 'gpt-5.5' }] },
    ]);
  });
});
