import {
  GUARDRAIL_HOSTING_LABELS,
  GUARDRAIL_LIMITS,
  GUARDRAIL_PROVIDERS,
  GUARDRAIL_PROVIDER_BY_ID,
  GUARDRAIL_PROVIDER_IDS,
  guardrailSettingsProblems,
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
      expect(['verdict', 'entities']).toContain(def.returns);
      expect(def.docsUrl).toMatch(/^https:\/\/\S+$/);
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
