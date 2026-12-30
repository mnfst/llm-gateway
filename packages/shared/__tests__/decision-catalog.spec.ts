import { DECISION_CATALOG, DECISION_MODELS } from '../src/decision-catalog';
import { DECISION_PROVIDER_IDS } from '../src/guardrail-types';
import { DECISION_MODELS as REEXPORTED } from '../src/guardrails';

const modelFieldOf = (id: string) => {
  const def = DECISION_CATALOG.find((entry) => entry.id === id);
  const field = def?.fields.find((entry) => entry.key === 'model');
  if (!field) throw new Error(`${id} has no model field`);
  return field;
};

describe('decision models of the market', () => {
  it('lists each model once', () => {
    const ids = DECISION_MODELS.map((model) => model.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids.length).toBeGreaterThan(0);
  });

  it.each(DECISION_MODELS)('$id is named and filed under its maker', ({ id, name, maker }) => {
    expect(maker).toMatch(/^[a-z0-9]+(-[a-z0-9]+)*$/);
    expect(id.startsWith(`${maker}/`)).toBe(true);
    expect(id.slice(maker.length + 1)).toMatch(/^[a-z0-9][a-z0-9.-]*$/);
    expect(name).toMatch(/^\S(.*\S)?$/);
  });

  it('is the list the guardrails module exports', () => {
    expect(REEXPORTED).toBe(DECISION_MODELS);
  });
});

describe('decision catalogue', () => {
  it('holds every decision provider, in the order of the ids', () => {
    expect(DECISION_CATALOG.map((def) => def.id)).toEqual([...DECISION_PROVIDER_IDS]);
  });

  describe.each(DECISION_CATALOG)('$id', (def) => {
    it('answers the questions a step can ask, and is listed under decision models only', () => {
      expect(def.returns).toBe('decision');
      expect(def.categories).toEqual(['decision']);
      expect(def.detects).toEqual(['Yes or no', 'Choice']);
    });

    it('promises nothing a step cannot do: no score, no image', () => {
      expect([def.tagline, ...def.detects].join(' ')).not.toMatch(/score|image/i);
    });

    it('needs a model, and suggests the one it starts with', () => {
      const field = modelFieldOf(def.id);
      expect(field).toMatchObject({ label: 'Model', kind: 'text', required: true });
      expect(Array.isArray(field.options)).toBe(true);
      if (field.initial !== undefined) expect(field.options).toContain(field.initial);
    });
  });

  it('suggests every model of the market on Vercel AI Gateway, starting with Jev', () => {
    const field = modelFieldOf('vercel_ai_gateway');
    expect(field.options).toEqual(DECISION_MODELS.map((model) => model.id));
    expect(field.initial).toBe('typesafe-ai/jev');
    expect(field.help).toEqual(expect.any(String));
  });

  it.each(['openai_decisions', 'gemini_decisions', 'typesafe_jev'])(
    'suggests the models of %s under the ids its own API uses, without a maker prefix',
    (id) => {
      const { options = [], initial } = modelFieldOf(id);
      expect(options.length).toBeGreaterThan(0);
      expect(options[0]).toBe(initial);
      for (const option of options) expect(option).not.toContain('/');
    },
  );

  it('leaves the model of a compatible endpoint to the account, and asks where it is', () => {
    const def = DECISION_CATALOG.find((entry) => entry.id === 'compatible_decisions');
    expect(modelFieldOf('compatible_decisions')).toMatchObject({ initial: undefined, options: [] });
    expect(def?.fields[0]).toMatchObject({ key: 'baseUrl', kind: 'url', required: true });
    expect(def).toMatchObject({ hosting: 'self_hosted', apiKey: 'optional' });
  });

  it('requires a key for every hosted service', () => {
    for (const def of DECISION_CATALOG.filter((entry) => entry.hosting === 'api')) {
      expect(def.apiKey).toBe('required');
      expect(def.apiKeyLabel).toMatch(/API key$/);
    }
  });
});
