import { describe, it, expect } from 'vitest';
import {
  PROVIDERS,
  STAGES,
  getModelLabel,
  getProvider,
  buildProviderDef,
  subscriptionCatalog,
} from '../../src/services/providers';
import {
  providerDisplayName,
  validateApiKey,
  validateSubscriptionKey,
} from '../../src/services/provider-utils';
import {
  EMAIL_PROVIDER_API_KEY_URLS,
  SUBSCRIPTION_PROVIDER_KEY_URLS,
  getRoutingProviderApiKeyUrl,
  getEmailProviderApiKeyUrl,
  getSubscriptionProviderKeyUrl,
} from '../../src/services/provider-api-key-urls';

/* ── getProvider ────────────────────────────────── */

describe('getProvider', () => {
  it('returns the provider definition for a known ID', () => {
    const result = getProvider('openai');
    expect(result).toBeDefined();
    expect(result!.name).toBe('OpenAI');
  });

  it('returns undefined for an unknown ID', () => {
    expect(getProvider('nonexistent')).toBeUndefined();
  });
});

/* ── validateApiKey ─────────────────────────────── */

describe('validateApiKey', () => {
  it('returns valid for a provider that requires no key', () => {
    const ollama = getProvider('ollama')!;
    expect(validateApiKey(ollama, '')).toEqual({ valid: true });
  });

  it('returns invalid when key is empty', () => {
    const openai = getProvider('openai')!;
    expect(validateApiKey(openai, '')).toEqual({
      valid: false,
      error: 'API key is required',
    });
  });

  it('returns invalid when key is only whitespace', () => {
    const openai = getProvider('openai')!;
    expect(validateApiKey(openai, '   ')).toEqual({
      valid: false,
      error: 'API key is required',
    });
  });

  it('returns invalid when key does not match expected prefix', () => {
    const anthropic = getProvider('anthropic')!;
    expect(
      validateApiKey(anthropic, 'wrong-prefix-key-that-is-long-enough-for-validation'),
    ).toEqual({
      valid: false,
      error: 'Anthropic keys start with "sk-ant-"',
    });
  });

  it('returns invalid when key is too short', () => {
    const openai = getProvider('openai')!;
    expect(validateApiKey(openai, 'sk-short')).toEqual({
      valid: false,
      error: 'Key is too short (minimum 50 characters)',
    });
  });

  it('returns valid for a correct key', () => {
    const openai = getProvider('openai')!;
    const validKey = 'sk-' + 'a'.repeat(60);
    expect(validateApiKey(openai, validKey)).toEqual({ valid: true });
  });

  // A null prefix is a decision: the provider documents none, so none is enforced.
  it.each([
    ['minimax', 'sk-', 30, ['sk-api-' + 'a'.repeat(30)]],
    ['zai', null, 30, ['a'.repeat(30)]],
    ['fireworks', 'fw_', 20, ['fw_' + 'a'.repeat(20)]],
    ['cerebras', null, 20, ['x'.repeat(20)]],
    ['pioneer', 'pio_sk_', 20, ['pio_sk_' + 'a'.repeat(20)]],
    [
      'bedrock',
      null,
      100,
      ['ABSKTWFudGxlQXBpS2V5LWV4YW1wbGU='.padEnd(100, 'A'), 'bedrock-api-key-' + 'a'.repeat(100)],
    ],
    ['xiaomi', 'sk-', 50, ['sk-' + 'a'.repeat(47)]],
    ['meta', 'LLM_', 20, ['LLM_' + 'a'.repeat(20)]],
    ['nvidia', null, 20, ['x'.repeat(20)]],
    ['huggingface', 'hf_', 20, ['hf_' + 'a'.repeat(20)]],
    ['kilo', null, 10, ['eyJhbGciOiJKiloToken']],
  ])('validates %s keys', (id, prefix, minLength, accepted) => {
    const provider = getProvider(id)!;
    expect(validateApiKey(provider, '')).toEqual({ valid: false, error: 'API key is required' });
    if (prefix) {
      expect(validateApiKey(provider, 'x'.repeat(minLength))).toEqual({
        valid: false,
        error: `${provider.name} keys start with "${prefix}"`,
      });
    }
    expect(validateApiKey(provider, `${prefix ?? ''}short`)).toEqual({
      valid: false,
      error: `Key is too short (minimum ${minLength} characters)`,
    });
    for (const key of accepted) expect(validateApiKey(provider, key)).toEqual({ valid: true });
  });
});

/* ── validateSubscriptionKey ────────────────────── */

describe('validateSubscriptionKey', () => {
  it('returns invalid when token is empty', () => {
    const anthropic = getProvider('anthropic')!;
    expect(validateSubscriptionKey(anthropic, '')).toEqual({
      valid: false,
      error: 'Token is required',
    });
  });

  it('returns invalid when token is too short (no subscription prefix configured)', () => {
    // Pick a provider without a SUBSCRIPTION_PREFIXES entry so the length
    // check fires before any prefix gate would.
    const deepseek = getProvider('deepseek')!;
    expect(validateSubscriptionKey(deepseek, 'short')).toEqual({
      valid: false,
      error: 'Token is too short (minimum 10 characters)',
    });
  });

  it('returns invalid when Anthropic token has wrong prefix', () => {
    const anthropic = getProvider('anthropic')!;
    expect(validateSubscriptionKey(anthropic, 'sk-wrong-prefix-long-enough-token')).toEqual({
      valid: false,
      error: 'Anthropic subscription tokens start with "sk-ant-oat"',
    });
  });

  it('returns valid for a correct Anthropic subscription token', () => {
    const anthropic = getProvider('anthropic')!;
    expect(validateSubscriptionKey(anthropic, 'sk-ant-oat01-valid-token-here')).toEqual({
      valid: true,
    });
  });

  it('returns valid for an OpenAI subscription token (JWT format)', () => {
    const openai = getProvider('openai')!;
    expect(validateSubscriptionKey(openai, 'eyJhbGciOiJSUzI1NiIsInR5cCI6Ikp')).toEqual({
      valid: true,
    });
  });

  it('rejects an OpenAI API key in subscription mode', () => {
    const openai = getProvider('openai')!;
    expect(validateSubscriptionKey(openai, 'sk-proj-1234567890abcdef')).toEqual({
      valid: false,
      error: 'This looks like an API key. Use the API Key tab instead.',
    });
  });

  it('does not reject non-API-key tokens for providers without API_KEY_PREFIXES', () => {
    const deepseek = getProvider('deepseek')!;
    expect(validateSubscriptionKey(deepseek, 'some-valid-token-here')).toEqual({
      valid: true,
    });
  });

  it('rejects a MiniMax subscription token without the sk-cp- prefix', () => {
    const minimax = getProvider('minimax')!;
    expect(validateSubscriptionKey(minimax, 'sk-api-some-long-enough-token')).toEqual({
      valid: false,
      error: 'MiniMax subscription tokens start with "sk-cp-"',
    });
  });

  it('accepts a valid MiniMax sk-cp- Coding Plan token', () => {
    const minimax = getProvider('minimax')!;
    expect(validateSubscriptionKey(minimax, 'sk-cp-' + 'a'.repeat(40))).toEqual({
      valid: true,
    });
  });

  it('rejects a regular Qwen API key in Token Plan subscription mode', () => {
    const qwen = getProvider('qwen')!;
    expect(validateSubscriptionKey(qwen, 'sk-' + 'a'.repeat(40))).toEqual({
      valid: false,
      error: 'Alibaba Cloud subscription tokens start with "sk-sp-"',
    });
  });

  it('accepts a valid Qwen Token Plan sk-sp API key', () => {
    const qwen = getProvider('qwen')!;
    expect(validateSubscriptionKey(qwen, 'sk-sp-' + 'a'.repeat(40))).toEqual({
      valid: true,
    });
  });

  it('rejects a too-short Qwen Token Plan key', () => {
    const qwen = getProvider('qwen')!;
    expect(validateSubscriptionKey(qwen, 'sk-sp-1234')).toEqual({
      valid: false,
      error: 'Token is too short (minimum 30 characters)',
    });
  });

  it('rejects a regular Xiaomi MiMo API key in Token Plan subscription mode', () => {
    const xiaomi = getProvider('xiaomi')!;
    expect(validateSubscriptionKey(xiaomi, 'sk-mimo-valid')).toEqual({
      valid: false,
      error: 'Xiaomi MiMo subscription tokens start with "tp-"',
    });
  });

  it('accepts a valid Xiaomi MiMo Token Plan key', () => {
    const xiaomi = getProvider('xiaomi')!;
    expect(validateSubscriptionKey(xiaomi, 'tp-mimo-valid')).toEqual({
      valid: true,
    });
  });

  it("rejects a MiniMax Coding Plan token shorter than the provider's minKeyLength", () => {
    const minimax = getProvider('minimax')!;
    // sk-cp- prefix (6) + 4 chars = 10 total: passes the generic 10-char floor
    // but should fail MiniMax's stricter 30-char minimum.
    expect(validateSubscriptionKey(minimax, 'sk-cp-1234')).toEqual({
      valid: false,
      error: 'Token is too short (minimum 30 characters)',
    });
  });
});

/* ── getModelLabel ──────────────────────────────── */

describe('getModelLabel', () => {
  it('returns the static label for known models', () => {
    // OpenAI has a static models list, so exact match returns the label
    expect(getModelLabel('openai', 'gpt-4o')).toBe('GPT-4o');
    // Anthropic has empty models[], so getModelLabel falls back to readableModelName
    expect(getModelLabel('anthropic', 'claude-opus-4')).toBe('Claude Opus 4');
  });

  it('returns modelValue when providerId is not found', () => {
    expect(getModelLabel('nonexistent', 'some-model')).toBe('some-model');
  });

  it('formats via readableModelName when date suffix is present', () => {
    // No models in PROVIDERS, so date-suffix stripping finds nothing;
    // falls back to readableModelName on the full slug
    expect(getModelLabel('anthropic', 'claude-sonnet-4-20261231')).toBe('Claude Sonnet 4 20261231');
  });

  it('returns prefix-matched label for extended model names', () => {
    // OpenAI has gpt-4o in its models list; prefix match returns that label
    expect(getModelLabel('openai', 'gpt-4o-something-custom')).toBe('GPT-4o');
  });

  it('formats via readableModelName as fallback when nothing matches', () => {
    expect(getModelLabel('openai', 'completely-unknown-model')).toBe('Completely Unknown Model');
  });

  it('returns static label for dated model variant', () => {
    expect(getModelLabel('openai', 'gpt-4o-2024-11-20')).toBe('GPT-4o (2024-11-20)');
  });

  it('resolves vendor-prefixed model names via cross-provider lookup', () => {
    // Anthropic has empty models[], so readableModelName on bare name
    expect(getModelLabel('openrouter', 'anthropic/claude-opus-4-6')).toBe('Claude Opus 4.6');
    // OpenAI has gpt-4o in its models list, so cross-provider lookup finds it
    expect(getModelLabel('openrouter', 'openai/gpt-4o')).toBe('GPT-4o');
  });

  it('formats bare name via readableModelName when vendor-prefixed model is unknown', () => {
    expect(getModelLabel('openrouter', 'newvendor/unknown-model')).toBe('Unknown Model');
  });

  it('strips Bedrock-style dot provider namespaces', () => {
    expect(getModelLabel('bedrock', 'us.anthropic.claude-opus-4.6')).toBe('Claude Opus 4.6');
    expect(getModelLabel('bedrock', 'mistral.magistral-small-2509')).toBe('Magistral Small 2509');
    expect(getModelLabel('bedrock', 'z.ai.glm-4.6')).toBe('GLM-4.6');
  });
});

/* ── PROVIDERS constant ────────────────────────── */

describe('PROVIDERS', () => {
  it('providers are sorted alphabetically by name', () => {
    const names = PROVIDERS.map((p) => p.name);
    const sorted = [...names].sort((a, b) => a.localeCompare(b));
    expect(names).toEqual(sorted);
  });

  it('Ollama is marked localOnly with no key required', () => {
    const ollama = PROVIDERS.find((p) => p.id === 'ollama')!;
    expect(ollama).toBeDefined();
    expect(ollama.noKeyRequired).toBe(true);
    expect(ollama.localOnly).toBe(true);
    expect(ollama.models).toEqual([]);
    expect(ollama.minKeyLength).toBe(0);
  });

  it('exposes Gemini Free as a managed free provider', () => {
    const provider = PROVIDERS.find((entry) => entry.id === 'gemini-free')!;
    expect(provider.name).toBe('Gemini Free');
    expect(provider.subtitle).toBe('Free Gemini models via Manifest');
    expect(provider.keyPlaceholder).toBe('sk-...');
    expect(getRoutingProviderApiKeyUrl('gemini-free')).toBe(
      'https://calendly.com/sebastien-manifest/30min',
    );
  });

  it('exposes the current Meta Muse Spark catalog and Contributor warning', () => {
    const meta = PROVIDERS.find((provider) => provider.id === 'meta')!;
    expect(meta.name).toBe('Meta');
    expect(meta.models.map((model) => model.value)).toEqual([
      'muse-spark-1.2',
      'muse-spark-1.2-contributor',
      'muse-spark-1.1',
    ]);
    expect(meta.models[1].label).toMatch(/may train Meta/);
    expect(getRoutingProviderApiKeyUrl('meta')).toBe('https://dev.meta.ai/');
  });

  it('each provider has required fields', () => {
    for (const p of PROVIDERS) {
      expect(p.id).toBeTruthy();
      expect(p.name).toBeTruthy();
      expect(p.color).toBeTruthy();
      expect(p.initial).toBeTruthy();
      expect(p.subtitle).toBeTruthy();
      expect(Array.isArray(p.models)).toBe(true);
    }
  });

  it('AWS Bedrock exposes API-key region choices', () => {
    const bedrock = PROVIDERS.find((p) => p.id === 'bedrock')!;
    expect(bedrock.name).toBe('AWS Bedrock');
    expect(bedrock.apiKeyEndpointRegions?.[0]).toEqual({
      value: 'us-east-1',
      label: 'US East (N. Virginia)',
    });
    expect(bedrock.apiKeyEndpointRegions).toContainEqual({
      value: 'eu-west-1',
      label: 'Europe (Ireland)',
    });
    expect(bedrock.apiKeyEndpointRegions).not.toContainEqual({
      value: 'eu-west-3',
      label: 'Europe (Paris)',
    });
  });

  it.each([
    ['openai', 'popup_oauth', undefined],
    ['anthropic', 'popup_paste', undefined],
    ['copilot', 'device_code', true],
    ['commandcode', 'token', true],
    ['byteplus', 'token', true],
    ['cline-pass', 'token', true],
    ['minimax', 'device_code', undefined],
    ['mistral', 'token', undefined],
    ['qwen', 'token', undefined],
    ['xiaomi', 'token', undefined],
    ['moonshot', 'token', undefined],
    ['ollama-cloud', 'token', true],
    ['nous', 'token', true],
    ['zai', 'token', undefined],
    ['xai', 'popup_oauth', undefined],
    ['opencode-go', 'token', true],
    ['kiro', 'device_code', true],
  ])('%s signs in with %s, subscription only: %s', (id, mode, only) => {
    const provider = getProvider(id)!;
    expect(provider.supportsSubscription).toBe(true);
    expect(provider.subscriptionAuthMode).toBe(mode);
    expect(provider.subscriptionOnly).toBe(only);
    expect(provider.deviceLogin).toBe(id === 'copilot' ? true : undefined);
  });

  it.each(['cerebras', 'pioneer', 'huggingface', 'kilo', 'opencode-zen'])(
    '%s takes an API key only',
    (id) => {
      expect(getProvider(id)!.supportsSubscription).toBeUndefined();
    },
  );

  it('Qwen lists its API-key regions', () => {
    const qwen = PROVIDERS.find((p) => p.id === 'qwen')!;
    expect(qwen.apiKeyEndpointRegions?.[0]).toEqual({
      value: 'auto',
      label: 'Auto-detect',
    });
    expect(qwen.apiKeyEndpointRegions).toContainEqual({
      value: 'workspace-cn-hongkong',
      label: 'China (Hong Kong)',
      baseUrlPlaceholder: 'https://<workspace-id>.cn-hongkong.maas.aliyuncs.com/compatible-mode/v1',
    });
    expect(qwen.apiKeyEndpointRegions).toContainEqual({
      value: 'workspace-eu-central-1',
      label: 'Germany (Frankfurt)',
      baseUrlPlaceholder:
        'https://<workspace-id>.eu-central-1.maas.aliyuncs.com/compatible-mode/v1',
    });
    expect(qwen.apiKeyEndpointRegions).toContainEqual({
      value: 'workspace-ap-northeast-1',
      label: 'Japan (Tokyo)',
      baseUrlPlaceholder:
        'https://<workspace-id>.ap-northeast-1.maas.aliyuncs.com/compatible-mode/v1',
    });
    expect(qwen.apiKeyEndpointRegions).toContainEqual({
      value: 'custom',
      label: 'Custom endpoint',
      baseUrlPlaceholder:
        'https://<workspace-id>.eu-central-1.maas.aliyuncs.com/compatible-mode/v1',
    });
  });

  it('Xiaomi MiMo lists its token hosts', () => {
    const xiaomi = PROVIDERS.find((p) => p.id === 'xiaomi')!;
    expect(xiaomi.subscriptionEndpointRegions).toEqual([
      { value: 'cn', label: 'China (token-plan-cn)' },
      { value: 'sgp', label: 'Singapore (token-plan-sgp)' },
      { value: 'ams', label: 'Europe (token-plan-ams)' },
    ]);
  });

  it('provides distinct API-key and subscription-key URLs for Mistral', () => {
    expect(getRoutingProviderApiKeyUrl('mistral')).toBe('https://console.mistral.ai/api-keys/');
    expect(getSubscriptionProviderKeyUrl('mistral')).toBe(
      'https://chat.mistral.ai/code/extensions',
    );
  });

  it('provides a subscription-key URL for Qwen Token Plan', () => {
    expect(getSubscriptionProviderKeyUrl('qwen')).toBe('https://home.qwencloud.com/api-keys');
  });

  it('provides API-key and subscription-key URLs for Xiaomi MiMo', () => {
    expect(getRoutingProviderApiKeyUrl('xiaomi')).toBe(
      'https://platform.xiaomimimo.com/console/api-keys',
    );
    expect(getSubscriptionProviderKeyUrl('xiaomi')).toBe(
      'https://platform.xiaomimimo.com/token-plan',
    );
  });

  it('exposes a subscription-key URL for every token-mode subscription-only provider', () => {
    const missing = PROVIDERS.filter(
      (p) =>
        p.subscriptionOnly &&
        p.subscriptionAuthMode === 'token' &&
        !p.subscriptionSignInUrl &&
        !SUBSCRIPTION_PROVIDER_KEY_URLS[p.id],
    ).map((p) => p.id);
    expect(missing).toEqual([]);
  });

  it('Z.ai lists its regions', () => {
    const zai = PROVIDERS.find((p) => p.id === 'zai')!;
    expect(zai.subscriptionEndpointRegions).toEqual([
      { value: 'global', label: 'Outside China (api.z.ai)' },
      { value: 'cn', label: 'China Mainland (open.bigmodel.cn)' },
    ]);
  });

  it('requires an API key URL for every provider that needs one', () => {
    const missingProviderIds = PROVIDERS.filter(
      (provider) =>
        !provider.noKeyRequired &&
        !provider.deviceLogin &&
        !provider.subscriptionOnly &&
        !getRoutingProviderApiKeyUrl(provider.id),
    ).map((provider) => provider.id);
    expect(missingProviderIds).toEqual([]);
  });
});

/* ── STAGES constant ───────────────────────────── */

describe('subscriptionCatalog', () => {
  const open = PROVIDERS.find((p) => p.id === 'openai')!;
  const google = PROVIDERS.find((p) => p.id === 'gemini')!;

  it('marks the Google subscription closed to new connections', () => {
    expect(google.subscriptionClosedNote).toMatch(/Gemini API key/);
  });

  it('lists a closed provider only where the workspace already has it', () => {
    expect(subscriptionCatalog([open, google], () => false)).toEqual([open]);
    expect(subscriptionCatalog([open, google], (id) => id === 'gemini')).toEqual([open, google]);
  });

  it('never lists providers without subscription support', () => {
    const groq = PROVIDERS.find((p) => p.id === 'groq')!;
    expect(subscriptionCatalog([groq], () => true)).toEqual([]);
  });
});

describe('STAGES', () => {
  it('has correct stage IDs', () => {
    expect(STAGES.map((s) => s.id)).toEqual(['simple', 'standard', 'complex', 'reasoning']);
  });
});

/* ── EMAIL_PROVIDER_API_KEY_URLS ─────────────── */

describe('EMAIL_PROVIDER_API_KEY_URLS', () => {
  it('has a URL for every email provider', () => {
    expect(EMAIL_PROVIDER_API_KEY_URLS).toHaveProperty('resend');
    expect(EMAIL_PROVIDER_API_KEY_URLS).toHaveProperty('mailgun');
    expect(EMAIL_PROVIDER_API_KEY_URLS).toHaveProperty('sendgrid');
  });
});

/* ── getRoutingProviderApiKeyUrl ─────────────── */

describe('getRoutingProviderApiKeyUrl', () => {
  it('returns a URL for a known provider', () => {
    expect(getRoutingProviderApiKeyUrl('openai')).toBe('https://platform.openai.com/api-keys');
  });

  it('returns undefined for an unknown provider', () => {
    expect(getRoutingProviderApiKeyUrl('unknown')).toBeUndefined();
  });
});

/* ── getSubscriptionProviderKeyUrl ─────────── */

describe('getSubscriptionProviderKeyUrl', () => {
  it('returns the Ollama settings page URL for ollama-cloud', () => {
    expect(getSubscriptionProviderKeyUrl('ollama-cloud')).toBe('https://ollama.com/settings/keys');
  });

  it('returns undefined for subscription providers whose token comes from elsewhere (e.g. anthropic setup-token via CLI)', () => {
    expect(getSubscriptionProviderKeyUrl('anthropic')).toBeUndefined();
  });

  it('returns undefined for an unknown provider', () => {
    expect(getSubscriptionProviderKeyUrl('unknown')).toBeUndefined();
  });
});

/* ── getEmailProviderApiKeyUrl ───────────────── */

describe('getEmailProviderApiKeyUrl', () => {
  it('returns a URL for a known email provider', () => {
    expect(getEmailProviderApiKeyUrl('resend')).toBe('https://resend.com/api-keys');
  });

  it('returns undefined for an unknown provider', () => {
    expect(getEmailProviderApiKeyUrl('unknown')).toBeUndefined();
  });
});

/* ── buildProviderDef error path ──────────────── */

describe('buildProviderDef', () => {
  it('throws when shared provider has no UI overlay', () => {
    const fakeShared = {
      id: 'nonexistent-provider',
      displayName: 'Fake',
      color: '#000',
      keyPrefix: '',
      minKeyLength: 0,
      keyPlaceholder: '',
    } as any;
    expect(() => buildProviderDef(fakeShared)).toThrow(
      'Missing UI overlay for shared provider "nonexistent-provider"',
    );
  });
});

describe('providerDisplayName', () => {
  const custom = [{ id: 'abc', name: 'My Gateway' }] as never[];

  it('names a custom provider by its own name', () => {
    expect(providerDisplayName('custom:abc', custom)).toBe('My Gateway');
  });

  it('falls back to the catalog name, then the raw id', () => {
    expect(providerDisplayName('anthropic', [])).toBe('Anthropic');
    expect(providerDisplayName('custom:missing', custom)).toBe('custom:missing');
    expect(providerDisplayName('not-a-provider', [])).toBe('not-a-provider');
  });
});
