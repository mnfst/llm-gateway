import {
  buildFallbackModels,
  buildModelsDevFallback,
  buildSubscriptionFallbackModels,
  reconcileCachedSubscriptionContextWindow,
  supplementWithKnownModels,
  findOpenRouterPrefix,
  lookupWithVariants,
} from './model-fallback';

function makePricingSync(
  entries: Map<
    string,
    { input: number; output: number; contextWindow?: number; displayName?: string }
  >,
) {
  return {
    lookupPricing: jest.fn((key: string) => entries.get(key) ?? null),
    getAll: jest.fn(() => entries),
  };
}

describe('buildFallbackModels', () => {
  it('uses native MiniMax IDs without importing gateway free pricing', () => {
    const pricing = makePricingSync(
      new Map([
        ['minimax/minimax-m3.1-flash:free', { input: 0, output: 0, contextWindow: 512000 }],
        ['minimax/minimax-m3', { input: 0.000001, output: 0.000004 }],
        ['minimax/minimax-m4', { input: 0.0000008, output: 0.0000031 }],
        ['minimax/minimax-m2.7', { input: 0.000001, output: 0.000002 }],
      ]),
    );
    const models = buildFallbackModels(pricing, 'minimax');
    expect(models.map((model) => model.id)).toEqual([
      'MiniMax-M3.1-Flash',
      'MiniMax-M3',
      'MiniMax-M4',
      'minimax-m2.7',
    ]);
    expect(models[0]).toMatchObject({ inputPricePerToken: null, outputPricePerToken: null });
    expect(lookupWithVariants(pricing, 'minimax', 'minimax-m3.1-flash')).toBeNull();
    expect(buildSubscriptionFallbackModels('minimax')[0]).toMatchObject({
      id: 'MiniMax-M3.1-Flash',
      contextWindow: 1000000,
    });
    expect(buildSubscriptionFallbackModels('minimax', 'cn')).toContainEqual(
      expect.objectContaining({ id: 'MiniMax-M4', contextWindow: 1000000 }),
    );
    expect(buildSubscriptionFallbackModels('minimax', 'cn').map((m) => m.id)).not.toContain(
      'MiniMax-M3.1-Flash',
    );
    expect(supplementWithKnownModels([], 'minimax', 'cn').map((m) => m.id)).not.toContain(
      'MiniMax-M3.1-Flash',
    );
  });
  it('keeps direct MiniMax pricing when a :free route for the same model comes first', () => {
    const pricing = makePricingSync(
      new Map([
        ['minimax/minimax-m3.1-flash:free', { input: 0, output: 0 }],
        ['minimax/minimax-m3', { input: 0.000001, output: 0.000004 }],
        ['minimax/minimax-m3.1-flash', { input: 0.0000002, output: 0.0000011 }],
        ['minimax/minimax-m3:free', { input: 0, output: 0 }],
      ]),
    );
    const models = buildFallbackModels(pricing, 'minimax');
    expect(models.map((model) => model.id)).toEqual(['MiniMax-M3.1-Flash', 'MiniMax-M3']);
    expect(models[0]).toMatchObject({
      inputPricePerToken: 0.0000002,
      outputPricePerToken: 0.0000011,
    });
    expect(models[1]).toMatchObject({
      inputPricePerToken: 0.000001,
      outputPricePerToken: 0.000004,
    });
  });
  it('should return models from OpenRouter cache for the given provider', () => {
    const cache = new Map([
      ['openai/gpt-4o', { input: 0.01, output: 0.02, displayName: 'GPT-4o' }],
      ['openai/gpt-4-turbo', { input: 0.005, output: 0.01 }],
      ['anthropic/claude-opus-4-6', { input: 0.015, output: 0.075 }],
    ]);

    const result = buildFallbackModels(makePricingSync(cache), 'openai');

    expect(result).toHaveLength(2);
    expect(result.map((m) => m.id)).toEqual(['gpt-4o', 'gpt-4-turbo']);
  });

  it('should filter out :batch variants (only served via the async Batch API)', () => {
    const cache = new Map([
      ['openai/gpt-5', { input: 0.01, output: 0.02 }],
      ['openai/gpt-5:batch', { input: 0.005, output: 0.01 }],
    ]);

    const result = buildFallbackModels(makePricingSync(cache), 'openai');

    expect(result.map((m) => m.id)).toEqual(['gpt-5']);
  });

  it('should return empty when pricingSync is null', () => {
    expect(buildFallbackModels(null, 'openai')).toEqual([]);
  });

  it('should return empty when no prefix found', () => {
    const cache = new Map([['openai/gpt-4o', { input: 0.01, output: 0.02 }]]);

    expect(buildFallbackModels(makePricingSync(cache), 'unknown-provider')).toEqual([]);
  });

  describe('with confirmedModels', () => {
    it('should filter out models not in the confirmed set', () => {
      const cache = new Map([
        ['qwen/qwen3-32b', { input: 0.01, output: 0.02, displayName: 'Qwen3 32B' }],
        ['qwen/qwen3.5-9b', { input: 0.005, output: 0.01, displayName: 'Qwen3.5 9B' }],
        ['qwen/qwen2.5-72b-instruct', { input: 0.02, output: 0.04 }],
      ]);
      const confirmed = new Set(['qwen3-32b', 'qwen2.5-72b-instruct']);

      const result = buildFallbackModels(makePricingSync(cache), 'qwen', confirmed);

      expect(result).toHaveLength(2);
      expect(result.map((m) => m.id)).toEqual(['qwen3-32b', 'qwen2.5-72b-instruct']);
    });

    it('should return all models when confirmedModels is null', () => {
      const cache = new Map([
        ['qwen/qwen3-32b', { input: 0.01, output: 0.02 }],
        ['qwen/phantom-model', { input: 0.005, output: 0.01 }],
      ]);

      const result = buildFallbackModels(makePricingSync(cache), 'qwen', null);

      expect(result).toHaveLength(2);
    });

    it('should return all models when confirmedModels is empty', () => {
      const cache = new Map([
        ['qwen/qwen3-32b', { input: 0.01, output: 0.02 }],
        ['qwen/phantom-model', { input: 0.005, output: 0.01 }],
      ]);
      const confirmed = new Set<string>();

      const result = buildFallbackModels(makePricingSync(cache), 'qwen', confirmed);

      expect(result).toHaveLength(2);
    });

    it('should match confirmed models case-insensitively', () => {
      const cache = new Map([['openai/GPT-4o', { input: 0.01, output: 0.02 }]]);
      const confirmed = new Set(['gpt-4o']);

      const result = buildFallbackModels(makePricingSync(cache), 'openai', confirmed);

      expect(result).toHaveLength(1);
    });

    it('should return empty when no models match confirmed set', () => {
      const cache = new Map([
        ['qwen/phantom-1', { input: 0.01, output: 0.02 }],
        ['qwen/phantom-2', { input: 0.005, output: 0.01 }],
      ]);
      const confirmed = new Set(['real-model']);

      const result = buildFallbackModels(makePricingSync(cache), 'qwen', confirmed);

      expect(result).toEqual([]);
    });
  });

  it('should deduplicate models by normalized ID', () => {
    // Anthropic normalization: dashes and dots in version numbers normalize to the same ID
    const cache = new Map([
      ['anthropic/claude-sonnet-4-5-20250929', { input: 0.01, output: 0.02 }],
      ['anthropic/claude-sonnet-4.5-20250929', { input: 0.03, output: 0.04 }],
    ]);

    const result = buildFallbackModels(makePricingSync(cache), 'anthropic');

    // Both normalize to "claude-sonnet-4-5-20250929" via normalizeAnthropicShortModelId
    expect(result).toHaveLength(1);
  });

  it('should use default context window when not provided', () => {
    const cache = new Map([['openai/gpt-4o', { input: 0.01, output: 0.02 }]]);

    const result = buildFallbackModels(makePricingSync(cache), 'openai');

    expect(result[0].contextWindow).toBe(128000);
  });

  it('should use provided context window', () => {
    const cache = new Map([
      ['openai/gpt-4o', { input: 0.01, output: 0.02, contextWindow: 200000 }],
    ]);

    const result = buildFallbackModels(makePricingSync(cache), 'openai');

    expect(result[0].contextWindow).toBe(200000);
  });

  it('should use model ID as displayName when none provided', () => {
    const cache = new Map([['openai/gpt-4o', { input: 0.01, output: 0.02 }]]);

    const result = buildFallbackModels(makePricingSync(cache), 'openai');

    expect(result[0].displayName).toBe('gpt-4o');
  });

  it('should limit Meta fallback discovery to the shared Muse Spark catalog', () => {
    const cache = new Map([
      ['meta/muse-spark-1.2', { input: 0.0000004, output: 0.0000016 }],
      ['meta/muse-spark-1.2-contributor', { input: 0.0000002, output: 0.0000008 }],
      ['meta/muse-spark-1.1', { input: 0.0000004, output: 0.0000016 }],
      ['meta/unrelated-model', { input: 0.01, output: 0.02 }],
    ]);

    const result = buildFallbackModels(makePricingSync(cache), 'meta');

    expect(result.map((model) => model.id)).toEqual([
      'muse-spark-1.2',
      'muse-spark-1.2-contributor',
      'muse-spark-1.1',
    ]);
    expect(result[1]).toMatchObject({
      displayName: 'Muse Spark 1.2 Contributor (inputs and outputs may train Meta)',
      contextWindow: 1_048_576,
      capabilityReasoning: true,
      capabilityCode: true,
      inputModalities: ['text', 'image', 'audio', 'video'],
      outputModalities: ['text'],
    });
  });
});

describe('findOpenRouterPrefix', () => {
  it('should return prefix for known provider', () => {
    expect(findOpenRouterPrefix('openai')).toBe('openai');
  });

  it('should return prefix via alias', () => {
    expect(findOpenRouterPrefix('google')).toBeTruthy();
  });

  it('should return null for unknown provider', () => {
    expect(findOpenRouterPrefix('totally-unknown')).toBeNull();
  });

  it('should be case-insensitive', () => {
    expect(findOpenRouterPrefix('OpenAI')).toBe('openai');
  });

  it('should resolve via display name', () => {
    expect(findOpenRouterPrefix('Mistral')).toBeTruthy();
  });

  it('should resolve the Meta OpenRouter prefix', () => {
    expect(findOpenRouterPrefix('meta')).toBe('meta');
  });
});

describe('lookupWithVariants', () => {
  it('should return exact match', () => {
    const cache = new Map([['openai/gpt-4o', { input: 0.01, output: 0.02 }]]);

    const result = lookupWithVariants(makePricingSync(cache), 'openai', 'gpt-4o');

    expect(result).toEqual({ input: 0.01, output: 0.02 });
  });

  it('should try provider-prefixed model names', () => {
    const cache = new Map([['deepseek/deepseek-v3.2', { input: 0.01, output: 0.02 }]]);

    const result = lookupWithVariants(makePricingSync(cache), 'deepseek', 'v3.2');

    expect(result).toEqual({ input: 0.01, output: 0.02 });
  });

  it('should try dot variant', () => {
    const cache = new Map([['anthropic/claude-sonnet-4.6', { input: 0.01, output: 0.02 }]]);

    const result = lookupWithVariants(makePricingSync(cache), 'anthropic', 'claude-sonnet-4-6');

    expect(result).toEqual({ input: 0.01, output: 0.02 });
  });

  it('should try dash variant', () => {
    const cache = new Map([['anthropic/claude-sonnet-4-6', { input: 0.01, output: 0.02 }]]);

    const result = lookupWithVariants(makePricingSync(cache), 'anthropic', 'claude-sonnet-4.6');

    expect(result).toEqual({ input: 0.01, output: 0.02 });
  });

  it('should try stripping date suffix', () => {
    const cache = new Map([['openai/gpt-4o', { input: 0.01, output: 0.02 }]]);

    const result = lookupWithVariants(makePricingSync(cache), 'openai', 'gpt-4o-20250301');

    expect(result).toEqual({ input: 0.01, output: 0.02 });
  });

  it('should try stripping date suffix with dot variant', () => {
    const cache = new Map([['anthropic/claude-sonnet-4.5', { input: 0.01, output: 0.02 }]]);

    const result = lookupWithVariants(
      makePricingSync(cache),
      'anthropic',
      'claude-sonnet-4-5-20250929',
    );

    expect(result).toEqual({ input: 0.01, output: 0.02 });
  });

  it('should try :free suffix variant', () => {
    const cache = new Map([['google/gemma-3n-e2b-it:free', { input: 0, output: 0 }]]);

    const result = lookupWithVariants(makePricingSync(cache), 'google', 'gemma-3n-e2b-it');

    expect(result).toEqual({ input: 0, output: 0 });
  });

  it('should return null when no match found', () => {
    const cache = new Map<string, { input: number; output: number }>();

    const result = lookupWithVariants(makePricingSync(cache), 'openai', 'nonexistent');

    expect(result).toBeNull();
  });

  it('should strip Google preview variant suffix', () => {
    const cache = new Map([['google/gemini-2.5-pro', { input: 0.00000125, output: 0.00001 }]]);

    const result = lookupWithVariants(
      makePricingSync(cache),
      'google',
      'gemini-2.5-pro-preview-03-25',
    );

    expect(result).toEqual({ input: 0.00000125, output: 0.00001 });
  });

  it('should strip Google exp variant suffix', () => {
    const cache = new Map([['google/gemini-2.5-pro', { input: 0.00000125, output: 0.00001 }]]);

    const result = lookupWithVariants(makePricingSync(cache), 'google', 'gemini-2.5-pro-exp-0325');

    expect(result).toEqual({ input: 0.00000125, output: 0.00001 });
  });

  it('should strip Google latest variant suffix', () => {
    const cache = new Map([['google/gemini-2.5-flash', { input: 0.0000003, output: 0.0000025 }]]);

    const result = lookupWithVariants(makePricingSync(cache), 'google', 'gemini-2.5-flash-latest');

    expect(result).toEqual({ input: 0.0000003, output: 0.0000025 });
  });
});

describe('buildSubscriptionFallbackModels', () => {
  it('appends catalog subscription models the curated list does not have', () => {
    const result = buildSubscriptionFallbackModels('moonshot', null, [
      { id: 'k3' },
      {
        id: 'k4',
        contextWindow: 2097152,
        inputModalities: ['text', 'image'],
        outputModalities: ['text'],
      },
      { id: 'k4-mini' },
    ]);
    const ids = result.map((model) => model.id);

    expect(ids.filter((id) => id === 'k3')).toHaveLength(1);
    expect(result.find((model) => model.id === 'k4')).toMatchObject({
      contextWindow: 2097152,
      contextWindowSource: 'provider',
      inputModalities: ['text', 'image'],
      outputModalities: ['text'],
      inputPricePerToken: 0,
    });
    expect(result.find((model) => model.id === 'k4-mini')).toMatchObject({
      contextWindow: 262144,
      contextWindowSource: 'subscription_config',
    });
  });

  it('treats a dated variant of a prefix-mode model as already listed', () => {
    const result = buildSubscriptionFallbackModels('anthropic', null, [
      { id: 'claude-opus-5-20270101' },
      { id: 'claude-sonnet-4-6' },
      { id: 'claude-nova-1' },
    ]);
    const ids = result.map((model) => model.id);
    expect(ids).not.toContain('claude-opus-5-20270101');
    expect(ids).toContain('claude-sonnet-4-6');
    expect(ids).toContain('claude-nova-1');
  });

  it('applies the region rule to catalog models too', () => {
    const cn = buildSubscriptionFallbackModels('minimax', 'cn', [{ id: 'MiniMax-M3.1-Flash' }]);
    expect(cn.map((model) => model.id)).not.toContain('MiniMax-M3.1-Flash');
  });

  it('ignores catalog models for providers without a curated list', () => {
    expect(buildSubscriptionFallbackModels('opencode-go', null, [{ id: 'glm-6' }])).toEqual([]);
  });

  it('returns empty for providers without curated models', () => {
    expect(buildSubscriptionFallbackModels('unknown-provider')).toEqual([]);
    expect(buildSubscriptionFallbackModels('opencode-go')).toEqual([]);
  });

  it('returns exactly the curated Anthropic subscription models', () => {
    const result = buildSubscriptionFallbackModels('anthropic');

    expect(result.map((model) => model.id)).toEqual([
      'claude-fable-5',
      'claude-fable-5-1',
      'claude-fable-5-2',
      'claude-opus-4',
      'claude-sonnet-4',
      'claude-haiku-4',
      'claude-opus-5',
      'claude-opus-5-5',
      'claude-sonnet-5',
      'claude-sonnet-5-5',
      'claude-haiku-5-5',
    ]);
    expect(result.every((model) => model.provider === 'anthropic')).toBe(true);
    expect(result.every((model) => model.displayName === model.id)).toBe(true);
    expect(result.every((model) => model.inputPricePerToken === 0)).toBe(true);
    expect(result.every((model) => model.outputPricePerToken === 0)).toBe(true);
  });

  it('applies subscription context windows to curated models', () => {
    const result = buildSubscriptionFallbackModels('anthropic');

    expect(result.find((model) => model.id === 'claude-opus-4')?.contextWindow).toBe(200000);
    expect(result.find((model) => model.id === 'claude-opus-5')?.contextWindow).toBe(1000000);
    expect(result.find((model) => model.id === 'claude-opus-5-5')?.contextWindow).toBe(1000000);
    expect(result.find((model) => model.id === 'claude-sonnet-5')?.contextWindow).toBe(1000000);
    expect(result.find((model) => model.id === 'claude-sonnet-5-5')?.contextWindow).toBe(1000000);
    expect(result.find((model) => model.id === 'claude-haiku-5-5')?.contextWindow).toBe(200000);
    expect(result.every((model) => model.contextWindowSource === 'subscription_config')).toBe(true);
  });

  it('applies moonshot per-model context windows without prefix bleed', () => {
    const result = buildSubscriptionFallbackModels('moonshot');

    expect(result.map((model) => model.id)).toEqual([
      'k3.1-pro',
      'k3.1-pro-highspeed',
      'k3',
      'k3-256k',
      'kimi-for-coding',
      'kimi-for-coding-highspeed',
    ]);
    expect(result.find((model) => model.id === 'k3.1-pro')?.contextWindow).toBe(1048576);
    expect(result.find((model) => model.id === 'k3.1-pro-highspeed')?.contextWindow).toBe(1048576);
    expect(result.find((model) => model.id === 'k3')?.contextWindow).toBe(1048576);
    // k3-256k must not inherit the 1M window of its k3 prefix sibling.
    expect(result.find((model) => model.id === 'k3-256k')?.contextWindow).toBe(262144);
    expect(result.find((model) => model.id === 'kimi-for-coding')?.contextWindow).toBe(262144);
    expect(result.find((model) => model.id === 'kimi-for-coding-highspeed')?.contextWindow).toBe(
      262144,
    );
  });

  it('preserves curated model casing', () => {
    expect(buildSubscriptionFallbackModels('minimax').map((model) => model.id)).toEqual([
      'MiniMax-M3.1-Flash',
      'MiniMax-M4',
      'MiniMax-M3',
      'MiniMax-M2.7',
      'MiniMax-M2.7-highspeed',
      'MiniMax-M2.5',
      'MiniMax-M2.5-highspeed',
      'MiniMax-M2.1',
      'MiniMax-M2.1-highspeed',
      'MiniMax-M2',
    ]);
  });
});

describe('supplementWithKnownModels', () => {
  it('adds catalog subscription models discovery did not return', () => {
    const result = supplementWithKnownModels([], 'xai', null, [
      { id: 'grok-5' },
      { id: 'grok-4.7' },
    ]);
    const ids = result.map((model) => model.id);
    expect(ids).toContain('grok-5');
    expect(ids.filter((id) => id === 'grok-4.7')).toHaveLength(1);
  });

  it('should return raw list unchanged for providers with no known models', () => {
    const raw = [
      {
        id: 'some-model',
        displayName: 'Some Model',
        provider: 'unknown',
        contextWindow: 128000,
        inputPricePerToken: 0.01,
        outputPricePerToken: 0.02,
        capabilityReasoning: false,
        capabilityCode: false,
        qualityScore: 3,
      },
    ];

    const result = supplementWithKnownModels(raw, 'unknown-provider');

    expect(result).toBe(raw);
    expect(result).toHaveLength(1);
  });

  it('marks supplemented context windows as subscription configuration', () => {
    const result = supplementWithKnownModels([], 'openai');

    expect(result.every((model) => model.contextWindowSource === 'subscription_config')).toBe(true);
  });

  it('should not add known models that are already covered', () => {
    const raw = [
      {
        id: 'claude-opus-4-6',
        displayName: 'Claude Opus',
        provider: 'anthropic',
        contextWindow: 200000,
        inputPricePerToken: 0.015,
        outputPricePerToken: 0.075,
        capabilityReasoning: false,
        capabilityCode: false,
        qualityScore: 3,
      },
    ];

    const result = supplementWithKnownModels(raw, 'anthropic');

    const opusEntries = result.filter((m) => m.id.startsWith('claude-opus-4'));
    expect(opusEntries).toHaveLength(1);
  });

  it('adds current gemini known models without reintroducing retired previews in exact mode', () => {
    const raw = [
      {
        id: 'gemini-3.1-flash-lite',
        displayName: 'Gemini 3.1 Flash-Lite',
        provider: 'gemini',
        contextWindow: 1000000,
        inputPricePerToken: 0.0000001,
        outputPricePerToken: 0.0000008,
        capabilityReasoning: false,
        capabilityCode: false,
        qualityScore: 3,
      },
    ];

    const result = supplementWithKnownModels(raw, 'gemini');
    const ids = result.map((m) => m.id);

    expect(ids).toContain('gemini-3.1-flash-lite');
    expect(ids).toContain('gemini-3.5-flash');
    expect(ids).not.toContain('gemini-3.1-flash-lite-preview');
    expect(ids).not.toContain('gemini-3.1-pro-preview');
    expect(ids).not.toContain('gemini-3-flash-preview');
  });
});

describe('reconcileCachedSubscriptionContextWindow', () => {
  const model = {
    id: 'gpt-5.6-sol',
    displayName: 'GPT-5.6 Sol',
    provider: 'openai',
    contextWindow: 272000,
    inputPricePerToken: 0,
    outputPricePerToken: 0,
    capabilityReasoning: true,
    capabilityCode: true,
    qualityScore: 5,
  };

  it('updates a context window that came from subscription configuration', () => {
    expect(
      reconcileCachedSubscriptionContextWindow(
        { ...model, contextWindowSource: 'subscription_config' },
        'openai',
      ),
    ).toMatchObject({ contextWindow: 1050000, contextWindowSource: 'subscription_config' });
  });

  it('preserves a context window reported by the provider', () => {
    const cached = { ...model, contextWindowSource: 'provider' as const };

    expect(reconcileCachedSubscriptionContextWindow(cached, 'openai')).toBe(cached);
  });

  it('preserves an untagged legacy context window', () => {
    expect(reconcileCachedSubscriptionContextWindow(model, 'openai')).toBe(model);
  });

  it('matches subscription catalogs and context overrides by prefix', () => {
    const cached = {
      ...model,
      id: 'claude-opus-4-8-20260801',
      provider: 'anthropic',
      contextWindow: 200000,
      contextWindowSource: 'subscription_config' as const,
    };

    expect(reconcileCachedSubscriptionContextWindow(cached, 'anthropic')).toMatchObject({
      contextWindow: 1000000,
    });
  });

  it('preserves tagged rows outside the current subscription catalog', () => {
    const cached = {
      ...model,
      id: 'unknown-model',
      contextWindowSource: 'subscription_config' as const,
    };

    expect(reconcileCachedSubscriptionContextWindow(cached, 'openai')).toBe(cached);
    expect(reconcileCachedSubscriptionContextWindow(cached, 'unknown-provider')).toBe(cached);
  });

  it('returns an already-current row unchanged', () => {
    const cached = {
      ...model,
      contextWindow: 1050000,
      contextWindowSource: 'subscription_config' as const,
    };

    expect(reconcileCachedSubscriptionContextWindow(cached, 'openai')).toBe(cached);
  });
});

describe('buildModelsDevFallback', () => {
  it('should return models from models.dev sync for a provider', () => {
    const mockSync = {
      getModelsForProvider: jest.fn().mockReturnValue([
        {
          id: 'claude-opus-4-6',
          name: 'Claude Opus 4.6',
          contextWindow: 1000000,
          inputPricePerToken: 0.000005,
          outputPricePerToken: 0.000025,
          reasoning: true,
          toolCall: true,
        },
        {
          id: 'claude-sonnet-4-6',
          name: 'Claude Sonnet 4.6',
          contextWindow: 200000,
          inputPricePerToken: 0.000003,
          outputPricePerToken: 0.000015,
          reasoning: false,
        },
      ]),
    };

    const result = buildModelsDevFallback(mockSync, 'anthropic');

    expect(result).toHaveLength(2);
    expect(result[0].id).toBe('claude-opus-4-6');
    expect(result[0].displayName).toBe('Claude Opus 4.6');
    expect(result[0].provider).toBe('anthropic');
    expect(result[0].inputPricePerToken).toBe(0.000005);
    expect(result[0].contextWindow).toBe(1000000);
    expect(result[0].capabilityReasoning).toBe(true);
    expect(result[1].capabilityReasoning).toBe(false);
  });

  it('should return empty when sync is null', () => {
    expect(buildModelsDevFallback(null, 'anthropic')).toEqual([]);
  });

  it('should return empty when provider has no models', () => {
    const mockSync = {
      getModelsForProvider: jest.fn().mockReturnValue([]),
    };
    expect(buildModelsDevFallback(mockSync, 'unknown')).toEqual([]);
  });

  it('should prefix model ids for gateway providers when requested', () => {
    const mockSync = {
      getModelsForProvider: jest.fn().mockReturnValue([
        {
          id: 'glm-5.2',
          name: 'GLM-5.2',
          inputPricePerToken: 0.0000014,
          outputPricePerToken: 0.0000044,
        },
      ]),
    };

    const result = buildModelsDevFallback(mockSync, 'opencode-go', {
      idPrefix: 'opencode-go',
    });

    expect(result[0].id).toBe('opencode-go/glm-5.2');
    expect(result[0].provider).toBe('opencode-go');
  });

  it('should use default context window when not provided', () => {
    const mockSync = {
      getModelsForProvider: jest
        .fn()
        .mockReturnValue([
          { id: 'test-model', name: 'Test', inputPricePerToken: 0.01, outputPricePerToken: 0.02 },
        ]),
    };

    const result = buildModelsDevFallback(mockSync, 'openai');

    expect(result[0].contextWindow).toBe(128000);
  });

  it('should use model id as displayName when name is empty', () => {
    const mockSync = {
      getModelsForProvider: jest
        .fn()
        .mockReturnValue([
          { id: 'unnamed-model', name: '', inputPricePerToken: 0.01, outputPricePerToken: 0.02 },
        ]),
    };

    const result = buildModelsDevFallback(mockSync, 'openai');

    expect(result[0].displayName).toBe('unnamed-model');
  });

  it('should propagate toolCall as capabilityCode', () => {
    const mockSync = {
      getModelsForProvider: jest.fn().mockReturnValue([
        {
          id: 'tool-model',
          name: 'Tool Model',
          inputPricePerToken: 0.01,
          outputPricePerToken: 0.02,
          reasoning: false,
          toolCall: true,
        },
      ]),
    };

    const result = buildModelsDevFallback(mockSync, 'openai');

    expect(result[0].capabilityCode).toBe(true);
    expect(result[0].capabilityReasoning).toBe(false);
  });

  it('should default reasoning to false when not provided', () => {
    const mockSync = {
      getModelsForProvider: jest.fn().mockReturnValue([
        {
          id: 'no-caps',
          name: 'No Caps',
          inputPricePerToken: 0.01,
          outputPricePerToken: 0.02,
          // no reasoning or toolCall
        },
      ]),
    };

    const result = buildModelsDevFallback(mockSync, 'openai');

    expect(result[0].capabilityReasoning).toBe(false);
    expect(result[0].capabilityCode).toBe(false);
  });

  it('should include models with null pricing', () => {
    const mockSync = {
      getModelsForProvider: jest.fn().mockReturnValue([
        {
          id: 'null-price',
          name: 'Null Price',
          inputPricePerToken: null,
          outputPricePerToken: null,
        },
      ]),
    };

    const result = buildModelsDevFallback(mockSync, 'openai');

    expect(result).toHaveLength(1);
    expect(result[0].inputPricePerToken).toBeNull();
    expect(result[0].outputPricePerToken).toBeNull();
  });

  it('should set qualityScore to 3 for all models', () => {
    const mockSync = {
      getModelsForProvider: jest.fn().mockReturnValue([
        { id: 'model-1', name: 'Model 1', inputPricePerToken: 0.01, outputPricePerToken: 0.02 },
        { id: 'model-2', name: 'Model 2', inputPricePerToken: 0.05, outputPricePerToken: 0.1 },
      ]),
    };

    const result = buildModelsDevFallback(mockSync, 'anthropic');

    for (const m of result) {
      expect(m.qualityScore).toBe(3);
    }
  });
});

describe('lookupWithVariants OpenRouter name aliases', () => {
  it('should resolve voxtral-small-2507 to voxtral-small-24b-2507', () => {
    const cache = new Map([
      ['mistralai/voxtral-small-24b-2507', { input: 0.0000001, output: 0.0000003 }],
    ]);

    const result = lookupWithVariants(makePricingSync(cache), 'mistralai', 'voxtral-small-2507');

    expect(result).toEqual({ input: 0.0000001, output: 0.0000003 });
  });

  it('should resolve voxtral-small-latest via alias then -latest stripping', () => {
    const cache = new Map([
      ['mistralai/voxtral-small-24b-2507', { input: 0.0000001, output: 0.0000003 }],
    ]);

    const result = lookupWithVariants(makePricingSync(cache), 'mistralai', 'voxtral-small-latest');

    expect(result).toEqual({ input: 0.0000001, output: 0.0000003 });
  });

  it('should resolve open-mistral-nemo to mistral-nemo via alias', () => {
    const cache = new Map([['mistralai/mistral-nemo', { input: 0.00000015, output: 0.00000015 }]]);

    const result = lookupWithVariants(makePricingSync(cache), 'mistralai', 'open-mistral-nemo');

    expect(result).toEqual({ input: 0.00000015, output: 0.00000015 });
  });
});

describe('lookupWithVariants -latest stripping', () => {
  it('should strip -latest and find dated variant in cache', () => {
    const cache = new Map([
      ['mistralai/ministral-14b-2512', { input: 0.0000002, output: 0.0000002 }],
    ]);

    const result = lookupWithVariants(makePricingSync(cache), 'mistralai', 'ministral-14b-latest');

    expect(result).toEqual({ input: 0.0000002, output: 0.0000002 });
  });

  it('should not strip -latest when model does not end with it', () => {
    const cache = new Map<string, { input: number; output: number }>();

    const result = lookupWithVariants(makePricingSync(cache), 'mistralai', 'mistral-medium-2508');

    expect(result).toBeNull();
  });
});

describe('lookupWithVariants edge cases', () => {
  it('should not double-apply dot variant when model already uses dots', () => {
    const cache = new Map([['openai/gpt-4.1', { input: 0.01, output: 0.02 }]]);

    // Already has a dot, so -(\d+)-(\d) pattern won't match
    const result = lookupWithVariants(makePricingSync(cache), 'openai', 'gpt-4.1');

    expect(result).toEqual({ input: 0.01, output: 0.02 });
  });

  it('should prefer exact match over :free suffix', () => {
    const cache = new Map([
      ['google/gemma-3n-e2b-it', { input: 0.01, output: 0.02 }],
      ['google/gemma-3n-e2b-it:free', { input: 0, output: 0 }],
    ]);

    const result = lookupWithVariants(makePricingSync(cache), 'google', 'gemma-3n-e2b-it');

    // Should return exact match, not :free variant
    expect(result).toEqual({ input: 0.01, output: 0.02 });
  });

  it('should handle model names with multiple dashes and digits', () => {
    const cache = new Map([['anthropic/claude-sonnet-4.5', { input: 0.01, output: 0.02 }]]);

    // claude-sonnet-4-5 -> dot variant: claude-sonnet-4.5
    const result = lookupWithVariants(makePricingSync(cache), 'anthropic', 'claude-sonnet-4-5');

    expect(result).toEqual({ input: 0.01, output: 0.02 });
  });

  it('should try date-stripped + dot variant as last resort', () => {
    const cache = new Map([['anthropic/claude-opus-4.6', { input: 0.015, output: 0.075 }]]);

    // claude-opus-4-6-20260301 -> strip date -> claude-opus-4-6 -> dot variant -> claude-opus-4.6
    const result = lookupWithVariants(
      makePricingSync(cache),
      'anthropic',
      'claude-opus-4-6-20260301',
    );

    expect(result).toEqual({ input: 0.015, output: 0.075 });
  });
});
