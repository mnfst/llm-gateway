import { describe, it, expect } from 'vitest';
import {
  pricePerM,
  resolveProviderId,
  inferProviderName,
  stripCustomPrefix,
  usedKeyLabelsForModelInTier,
  activeRouteKeys,
  availableRouteKeysForModel,
  routeKeySelectionForModel,
} from '../../src/services/routing-utils';
import type { RoutingProvider, TierAssignment } from '../../src/services/api';

/* ── pricePerM ─────────────────────────────────── */

describe('pricePerM', () => {
  it('returns "Free" for zero price', () => {
    expect(pricePerM(0)).toBe('Free');
  });

  it('returns "\u2014" for null price (unknown)', () => {
    expect(pricePerM(null)).toBe('\u2014');
  });

  it('returns "\u2014" for undefined price', () => {
    expect(pricePerM(undefined)).toBe('\u2014');
  });

  it('returns "< $0.01" for very small non-zero price', () => {
    expect(pricePerM(0.000000000001)).toBe('< $0.01');
  });

  it('formats a normal price', () => {
    expect(pricePerM(0.000015)).toBe('$15.00');
    expect(pricePerM(0.0000025)).toBe('$2.50');
  });

  it('handles large prices', () => {
    expect(pricePerM(0.0001)).toBe('$100.00');
  });
});

/* ── resolveProviderId ────────────────────────── */

describe('resolveProviderId', () => {
  it('resolves exact provider IDs', () => {
    expect(resolveProviderId('openai')).toBe('openai');
    expect(resolveProviderId('anthropic')).toBe('anthropic');
    expect(resolveProviderId('deepseek')).toBe('deepseek');
  });

  it('resolves aliased provider names', () => {
    expect(resolveProviderId('Google')).toBe('gemini');
    expect(resolveProviderId('Alibaba')).toBe('qwen');
    expect(resolveProviderId('OpenRouter')).toBe('openrouter');
    expect(resolveProviderId('Ollama')).toBe('ollama');
  });

  it('resolves Copilot provider', () => {
    expect(resolveProviderId('copilot')).toBe('copilot');
    expect(resolveProviderId('Copilot')).toBe('copilot');
  });

  it('resolves by display name (case-insensitive)', () => {
    expect(resolveProviderId('Mistral')).toBe('mistral');
    expect(resolveProviderId('xAI')).toBe('xai');
    expect(resolveProviderId('Moonshot')).toBe('moonshot');
    expect(resolveProviderId('MiniMax')).toBe('minimax');
  });

  it('returns undefined for unknown provider', () => {
    expect(resolveProviderId('nonexistent')).toBeUndefined();
  });

  it('returns custom: prefixed providers as-is', () => {
    expect(resolveProviderId('custom:abc-123')).toBe('custom:abc-123');
    expect(resolveProviderId('custom:some-uuid')).toBe('custom:some-uuid');
  });
});

/* ── inferProviderName ────────────────────────── */

describe('inferProviderName', () => {
  it('returns provider display name for known models', () => {
    expect(inferProviderName('gpt-4o')).toBe('OpenAI');
    expect(inferProviderName('claude-opus-4')).toBe('Anthropic');
    expect(inferProviderName('gemini-2.5-pro')).toBe('Google');
  });

  it('returns Ollama for colon-tagged models', () => {
    expect(inferProviderName('llama3:latest')).toBe('Ollama');
  });

  it('returns MiniMax for minimax models', () => {
    expect(inferProviderName('minimax-m2.5')).toBe('MiniMax');
  });

  it('returns Z.ai for GLM models', () => {
    expect(inferProviderName('glm-5')).toBe('Z.ai');
  });

  it('returns undefined for unrecognized models', () => {
    expect(inferProviderName('unknown-model')).toBeUndefined();
  });
});

/* ── stripCustomPrefix ─────────────────────────── */

describe('stripCustomPrefix', () => {
  it('strips custom:<uuid>/ prefix from model name', () => {
    expect(stripCustomPrefix('custom:abc-123/llama-3.1-70b')).toBe('llama-3.1-70b');
    expect(stripCustomPrefix('custom:some-uuid/gpt-4o')).toBe('gpt-4o');
  });

  it('handles model names with slashes after the prefix', () => {
    expect(stripCustomPrefix('custom:uuid-456/openai/gpt-oss-120b')).toBe('openai/gpt-oss-120b');
  });

  it('returns the original string when no custom prefix', () => {
    expect(stripCustomPrefix('gpt-4o')).toBe('gpt-4o');
    expect(stripCustomPrefix('claude-opus-4')).toBe('claude-opus-4');
  });

  it('returns the original string for malformed custom prefix', () => {
    expect(stripCustomPrefix('custom:no-slash')).toBe('custom:no-slash');
  });
});

/* ── usedKeyLabelsForModelInTier ──────────────── */

describe('usedKeyLabelsForModelInTier', () => {
  const baseTier = (overrides: Partial<TierAssignment>): TierAssignment => ({
    id: 't1',
    agent_id: 'a1',
    tier: 'standard',
    override_route: null,
    auto_assigned_route: null,
    fallback_routes: null,
    updated_at: '2026-01-01T00:00:00Z',
    ...overrides,
  });

  it('returns an empty set for an undefined tier', () => {
    expect(usedKeyLabelsForModelInTier(undefined, 'gpt-4o')).toEqual(new Set());
  });

  it("collects the primary's keyLabel (case-folded) when its model matches", () => {
    const tier = baseTier({
      override_route: {
        provider: 'openai',
        authType: 'api_key',
        model: 'gpt-4o',
        keyLabel: 'Work',
      },
    });
    expect(usedKeyLabelsForModelInTier(tier, 'gpt-4o')).toEqual(new Set(['work']));
  });

  it('falls back to defaultKeyLabel when primary has no explicit pin', () => {
    const tier = baseTier({
      override_route: { provider: 'openai', authType: 'api_key', model: 'gpt-4o' },
    });
    expect(usedKeyLabelsForModelInTier(tier, 'gpt-4o', undefined, 'Default')).toEqual(
      new Set(['default']),
    );
  });

  it("does not include the primary slot when excludeSlot is 'primary'", () => {
    const tier = baseTier({
      override_route: {
        provider: 'openai',
        authType: 'api_key',
        model: 'gpt-4o',
        keyLabel: 'Work',
      },
    });
    expect(usedKeyLabelsForModelInTier(tier, 'gpt-4o', 'primary')).toEqual(new Set());
  });

  it('ignores the primary when its model does not match', () => {
    const tier = baseTier({
      override_route: {
        provider: 'openai',
        authType: 'api_key',
        model: 'claude-opus-4',
        keyLabel: 'Work',
      },
    });
    expect(usedKeyLabelsForModelInTier(tier, 'gpt-4o')).toEqual(new Set());
  });

  it('collects keyLabels from matching fallback routes', () => {
    const tier = baseTier({
      fallback_routes: [
        { provider: 'openai', authType: 'api_key', model: 'gpt-4o', keyLabel: 'Work' },
        { provider: 'openai', authType: 'api_key', model: 'gpt-4o', keyLabel: 'Personal' },
        { provider: 'openai', authType: 'api_key', model: 'claude-opus-4', keyLabel: 'Other' },
        { provider: 'openai', authType: 'api_key', model: 'gpt-4o' }, // no keyLabel
      ],
    });
    expect(usedKeyLabelsForModelInTier(tier, 'gpt-4o')).toEqual(new Set(['work', 'personal']));
  });

  it('counts unpinned matching fallback routes as the default key when provided', () => {
    const tier = baseTier({
      fallback_routes: [
        { provider: 'openai', authType: 'api_key', model: 'gpt-4o' },
        { provider: 'openai', authType: 'api_key', model: 'gpt-4o', keyLabel: 'Work' },
      ],
    });
    expect(usedKeyLabelsForModelInTier(tier, 'gpt-4o', undefined, 'Default')).toEqual(
      new Set(['default', 'work']),
    );
  });

  it('excludes a specific fallback index from collection', () => {
    const tier = baseTier({
      fallback_routes: [
        { provider: 'openai', authType: 'api_key', model: 'gpt-4o', keyLabel: 'Work' },
        { provider: 'openai', authType: 'api_key', model: 'gpt-4o', keyLabel: 'Personal' },
      ],
    });
    expect(usedKeyLabelsForModelInTier(tier, 'gpt-4o', 0)).toEqual(new Set(['personal']));
  });

  it('combines primary and fallback labels when both match', () => {
    const tier = baseTier({
      override_route: {
        provider: 'openai',
        authType: 'api_key',
        model: 'gpt-4o',
        keyLabel: 'Work',
      },
      fallback_routes: [
        { provider: 'openai', authType: 'api_key', model: 'gpt-4o', keyLabel: 'Personal' },
      ],
    });
    expect(usedKeyLabelsForModelInTier(tier, 'gpt-4o')).toEqual(new Set(['work', 'personal']));
  });
});

/* ── route key selection ──────────────────────── */

describe('route key selection', () => {
  const providers: RoutingProvider[] = [
    {
      id: 'p2',
      provider: 'openai',
      auth_type: 'api_key',
      is_active: true,
      has_api_key: true,
      label: 'Personal',
      priority: 1,
      connected_at: '2026-01-01T00:00:00Z',
    },
    {
      id: 'p1',
      provider: 'openai',
      auth_type: 'api_key',
      is_active: true,
      has_api_key: true,
      label: 'Default',
      priority: 0,
      connected_at: '2026-01-01T00:00:00Z',
    },
    {
      id: 'inactive',
      provider: 'openai',
      auth_type: 'api_key',
      is_active: false,
      has_api_key: true,
      label: 'Inactive',
      priority: 2,
      connected_at: '2026-01-01T00:00:00Z',
    },
  ];

  it('returns active provider keys sorted by priority', () => {
    expect(activeRouteKeys(providers, 'openai', 'api_key').map((p) => p.label)).toEqual([
      'Default',
      'Personal',
    ]);
  });

  it('builds one model on two subscriptions and a paid key, whatever came first', () => {
    const subs: RoutingProvider[] = ['S1', 'S2'].map((label, priority) => ({
      id: label,
      provider: 'anthropic',
      auth_type: 'subscription',
      is_active: true,
      has_api_key: true,
      label,
      priority,
      connected_at: '2026-01-01T00:00:00Z',
    }));
    const paid: RoutingProvider = { ...subs[0], id: 'K', auth_type: 'api_key', label: 'S1' };
    // The paid key came first, unpinned, under a name a subscription also uses.
    const tier: TierAssignment = {
      id: 't1',
      agent_id: 'a1',
      tier: 'simple',
      override_route: { provider: 'anthropic', authType: 'api_key', model: 'claude-opus' },
      auto_assigned_route: null,
      fallback_routes: [
        { provider: 'anthropic', authType: 'subscription', model: 'claude-opus', keyLabel: 'S2' },
      ],
      updated_at: '2026-01-01T00:00:00Z',
    };
    const all = [...subs, paid];
    expect(
      availableRouteKeysForModel(all, tier, 'claude-opus', 'anthropic', 'subscription').map(
        (p) => p.label,
      ),
    ).toEqual(['S1']);
    expect(availableRouteKeysForModel(all, tier, 'claude-opus', 'anthropic', 'api_key')).toEqual(
      [],
    );
    // Without a provider and sign-in type, every route of the model counts.
    expect(usedKeyLabelsForModelInTier(tier, 'claude-opus', undefined, 'S1')).toEqual(
      new Set(['s1', 's2']),
    );
  });

  it('treats an unpinned primary as using the default key', () => {
    const tier: TierAssignment = {
      id: 't1',
      agent_id: 'a1',
      tier: 'simple',
      override_route: { provider: 'openai', authType: 'api_key', model: 'gpt-4o' },
      auto_assigned_route: null,
      fallback_routes: null,
      updated_at: '2026-01-01T00:00:00Z',
    };

    expect(
      availableRouteKeysForModel(providers, tier, 'gpt-4o', 'openai', 'api_key').map(
        (p) => p.label,
      ),
    ).toEqual(['Personal']);
  });

  it('returns no available keys once every account is used for the model', () => {
    const tier: TierAssignment = {
      id: 't1',
      agent_id: 'a1',
      tier: 'simple',
      override_route: { provider: 'openai', authType: 'api_key', model: 'gpt-4o' },
      auto_assigned_route: null,
      fallback_routes: [
        { provider: 'openai', authType: 'api_key', model: 'gpt-4o', keyLabel: 'Personal' },
      ],
      updated_at: '2026-01-01T00:00:00Z',
    };

    expect(availableRouteKeysForModel(providers, tier, 'gpt-4o', 'openai', 'api_key')).toEqual([]);
  });

  it('auto-selects the only remaining fallback key', () => {
    const tier: TierAssignment = {
      id: 't1',
      agent_id: 'a1',
      tier: 'simple',
      override_route: { provider: 'openai', authType: 'api_key', model: 'gpt-4o' },
      auto_assigned_route: null,
      fallback_routes: null,
      updated_at: '2026-01-01T00:00:00Z',
    };

    expect(
      routeKeySelectionForModel({
        providers,
        tier,
        modelName: 'gpt-4o',
        providerId: 'openai',
        authType: 'api_key',
        slot: 'fallback',
      }),
    ).toMatchObject({
      autoLabel: 'Personal',
      needsChoice: false,
      exhausted: false,
    });
  });
});
