import { DECISION_CATALOG } from '../src/decision-catalog';
import { GUARDRAIL_CATALOG } from '../src/guardrail-catalog';
import {
  DECISION_PROVIDER_IDS,
  GUARDRAIL_CATEGORY_IDS,
  GUARDRAIL_HOSTING_LABELS,
  GUARDRAIL_LIMITS,
  GUARDRAIL_PROVIDERS,
  GUARDRAIL_PROVIDER_BY_ID,
  GUARDRAIL_PROVIDER_IDS,
  guardrailProvidersIn,
  guardrailSettingsProblems,
  isDecisionProvider,
  isGuardrailProviderId,
  type GuardrailProviderDef,
} from '../src/guardrails';

/** The values a new connection of a provider starts with. */
const initialSettings = (def: GuardrailProviderDef): Record<string, string> =>
  Object.fromEntries(
    def.fields.flatMap((f) => (f.initial === undefined ? [] : [[f.key, f.initial]])),
  );

describe('guardrail catalogue', () => {
  it('lists every provider id once, in the order of the ids', () => {
    expect(new Set(GUARDRAIL_PROVIDER_IDS).size).toBe(GUARDRAIL_PROVIDER_IDS.length);
    expect(GUARDRAIL_PROVIDERS.map((def) => def.id)).toEqual([...GUARDRAIL_PROVIDER_IDS]);
  });

  it('is the guardrails followed by the decision models', () => {
    expect(GUARDRAIL_PROVIDERS).toEqual([...GUARDRAIL_CATALOG, ...DECISION_CATALOG]);
    expect(GUARDRAIL_PROVIDERS).toHaveLength(14);
  });

  it('finds every provider by its id, and nothing else', () => {
    expect(Object.keys(GUARDRAIL_PROVIDER_BY_ID)).toEqual([...GUARDRAIL_PROVIDER_IDS]);
    for (const def of GUARDRAIL_PROVIDERS) {
      expect(GUARDRAIL_PROVIDER_BY_ID[def.id]).toBe(def);
    }
  });

  it('gives every provider a distinct name', () => {
    const names = GUARDRAIL_PROVIDERS.map((def) => def.name);
    expect(new Set(names).size).toBe(names.length);
  });

  describe.each(GUARDRAIL_PROVIDERS)('$id', (def) => {
    it('says what it is, where it runs and where it is documented', () => {
      for (const text of [def.name, def.vendor, def.tagline, ...def.detects]) {
        expect(text.trim()).toBe(text);
        expect(text).not.toBe('');
      }
      expect(def.detects.length).toBeGreaterThan(0);
      expect(new Set(def.detects).size).toBe(def.detects.length);
      expect(GUARDRAIL_HOSTING_LABELS[def.hosting]).toEqual(expect.any(String));
      expect(['verdict', 'entities', 'decision']).toContain(def.returns);
      expect(def.docsUrl).toMatch(/^https:\/\/\S+$/);
    });

    it('is listed under one category, and is a decision model or a guardrail', () => {
      expect(def.categories.length).toBeGreaterThan(0);
      expect(new Set(def.categories).size).toBe(def.categories.length);
      for (const category of def.categories) expect(GUARDRAIL_CATEGORY_IDS).toContain(category);
      expect(guardrailProvidersIn(def.categories[0])).toContain(def);
      // A decision model answers a question: it is never also a check of a text.
      const decision = isDecisionProvider(def.id);
      expect(def.returns === 'decision').toBe(decision);
      expect(def.categories.includes('decision')).toBe(decision);
      if (decision) expect(def.categories).toEqual(['decision']);
      // Only a service that returns the values it found can mask them.
      if (def.returns === 'entities') expect(def.categories).toContain('data_protection');
    });

    it('labels its API key when it takes one', () => {
      expect(['required', 'optional', 'none']).toContain(def.apiKey);
      expect(def.apiKeyLabel === '').toBe(def.apiKey === 'none');
    });

    it('names each of its settings once', () => {
      const keys = def.fields.map((field) => field.key);
      expect(new Set(keys).size).toBe(keys.length);
      for (const field of def.fields) {
        expect(field.key).toMatch(/^[a-z][A-Za-z]*$/);
        expect(field.label).not.toBe('');
        expect(['text', 'url', 'textarea']).toContain(field.kind);
      }
    });

    it('suggests distinct values, the one a connection starts with among them', () => {
      for (const field of def.fields) {
        const options = field.options ?? [];
        expect(new Set(options).size).toBe(options.length);
        for (const option of options) expect(option.trim()).toBe(option);
        expect(options).not.toContain('');
        if (options.length > 0 && field.initial !== undefined) {
          expect(options).toContain(field.initial);
        }
      }
    });

    it('shows an address that would be accepted as the example of an address', () => {
      for (const field of def.fields.filter((f) => f.kind === 'url' && f.placeholder)) {
        const settings = { ...initialSettings(def), [field.key]: field.placeholder ?? '' };
        expect(guardrailSettingsProblems(def.id, settings)).not.toHaveProperty(field.key);
      }
    });

    it('starts a connection with values that pass its own checks', () => {
      const problems = guardrailSettingsProblems(def.id, initialSettings(def));
      const missing = def.fields.filter((field) => field.required && field.initial === undefined);
      expect(problems).toEqual(
        Object.fromEntries(missing.map((field) => [field.key, `${field.label} is required`])),
      );
    });
  });
});

describe('isGuardrailProviderId', () => {
  it.each(GUARDRAIL_PROVIDER_IDS)('knows %s', (id) => {
    expect(isGuardrailProviderId(id)).toBe(true);
  });

  it.each([
    'Presidio',
    ' presidio',
    'openai',
    'toString',
    'constructor',
    '__proto__',
    '',
    0,
    null,
    undefined,
    ['presidio'],
    { id: 'presidio' },
  ])('refuses %p', (value) => {
    expect(isGuardrailProviderId(value)).toBe(false);
  });
});

describe('guardrailProvidersIn', () => {
  it('lists every service under exactly one category', () => {
    const listed = GUARDRAIL_CATEGORY_IDS.flatMap((category) => guardrailProvidersIn(category));
    expect(listed).toHaveLength(GUARDRAIL_PROVIDERS.length);
    expect(new Set(listed)).toEqual(new Set(GUARDRAIL_PROVIDERS));
  });

  it('lists a service under its first category only', () => {
    const ids = (category: (typeof GUARDRAIL_CATEGORY_IDS)[number]) =>
      guardrailProvidersIn(category).map((def) => def.id);
    expect(ids('data_protection')).toEqual(['presidio']);
    expect(ids('content_policy')).toEqual([
      'llama_guard',
      'gpt_oss_safeguard',
      'bedrock_guardrails',
      'openai_moderation',
      'azure_content_safety',
    ]);
    expect(ids('prompt_injection')).toEqual([
      'lakera_guard',
      'prompt_guard',
      'azure_prompt_shields',
    ]);
    expect(ids('decision')).toEqual([...DECISION_PROVIDER_IDS]);
  });

  it('has something to offer in every category', () => {
    for (const category of GUARDRAIL_CATEGORY_IDS) {
      expect(guardrailProvidersIn(category).length).toBeGreaterThan(0);
    }
  });

  it('answers a fresh list', () => {
    guardrailProvidersIn('decision').pop();
    expect(guardrailProvidersIn('decision')).toHaveLength(DECISION_PROVIDER_IDS.length);
  });
});

describe('isDecisionProvider', () => {
  it.each(DECISION_PROVIDER_IDS)('knows the decision model %s', (id) => {
    expect(isDecisionProvider(id)).toBe(true);
  });

  it.each(GUARDRAIL_CATALOG.map((def) => def.id))('knows %s is a guardrail', (id) => {
    expect(isDecisionProvider(id)).toBe(false);
  });
});

describe('guardrailSettingsProblems', () => {
  const llama = { baseUrl: 'https://api.groq.com/openai/v1', model: 'llama-guard' };

  it('finds nothing wrong with complete settings', () => {
    expect(guardrailSettingsProblems('llama_guard', llama)).toEqual({});
    expect(guardrailSettingsProblems('presidio', { baseUrl: 'http://localhost:5002' })).toEqual({});
    const bedrock = { region: 'eu-west-1', guardrailId: 'abc', guardrailVersion: '3' };
    expect(guardrailSettingsProblems('bedrock_guardrails', bedrock)).toEqual({});
  });

  it('asks for every required setting, missing or blank', () => {
    expect(guardrailSettingsProblems('gpt_oss_safeguard', { model: '  ', policy: '' })).toEqual({
      baseUrl: 'Endpoint is required',
      model: 'Model is required',
      policy: 'Policy is required',
    });
  });

  it('checks the settings of a decision model the same way', () => {
    expect(guardrailSettingsProblems('vercel_ai_gateway', { model: 'my-lab/any-model' })).toEqual(
      {},
    );
    expect(guardrailSettingsProblems('typesafe_jev', { model: 'jev-latest' })).toEqual({});
    expect(guardrailSettingsProblems('compatible_decisions', { baseUrl: 'host/v1' })).toEqual({
      baseUrl: 'Endpoint must start with http:// or https://',
      model: 'Model is required',
    });
  });

  it('lets an optional setting stay empty', () => {
    expect(guardrailSettingsProblems('lakera_guard', {})).toEqual({});
    expect(guardrailSettingsProblems('lakera_guard', { projectId: ' ', region: '' })).toEqual({});
  });

  it('refuses a value that is too long, counted without the spaces around it', () => {
    const limit = GUARDRAIL_LIMITS.setting;
    const fits = ` ${'x'.repeat(limit)} `;
    expect(guardrailSettingsProblems('llama_guard', { ...llama, model: fits })).toEqual({});
    const long = 'x'.repeat(limit + 1);
    expect(guardrailSettingsProblems('llama_guard', { ...llama, model: long })).toEqual({
      model: 'Model is too long',
    });
    expect(guardrailSettingsProblems('lakera_guard', { region: long })).toEqual({
      region: 'Region is too long',
    });
    const url = `https://${long}`;
    expect(guardrailSettingsProblems('presidio', { baseUrl: url })).toEqual({
      baseUrl: 'Analyzer URL is too long',
    });
  });

  it.each(['http://localhost:5002', 'https://presidio.internal/', ' HTTPS://Host:1/path?x=1 '])(
    'accepts the address %p',
    (baseUrl) => {
      expect(guardrailSettingsProblems('presidio', { baseUrl })).toEqual({});
    },
  );

  it.each(['localhost:5002', 'ftp://host', 'http://', 'https://a b', 'see https://host', '//host'])(
    'refuses the address %p',
    (baseUrl) => {
      expect(guardrailSettingsProblems('presidio', { baseUrl })).toEqual({
        baseUrl: 'Analyzer URL must start with http:// or https://',
      });
    },
  );

  it('checks only the settings of the provider, and only addresses as addresses', () => {
    const settings = { baseUrl: 'http://localhost:5002', language: 'not a url', other: '' };
    expect(guardrailSettingsProblems('presidio', settings)).toEqual({});
  });

  it('reports each setting on its own', () => {
    const settings = {
      baseUrl: 'groq',
      model: '',
      extra: 'x'.repeat(GUARDRAIL_LIMITS.setting + 1),
    };
    expect(guardrailSettingsProblems('llama_guard', settings)).toEqual({
      baseUrl: 'Endpoint must start with http:// or https://',
      model: 'Model is required',
    });
  });
});
