import { GUARDRAIL_CATALOG } from '../src/guardrail-catalog';
import { DECISION_PROVIDER_IDS, GUARDRAIL_PROVIDER_IDS } from '../src/guardrail-types';

const byId = (id: string) => {
  const def = GUARDRAIL_CATALOG.find((entry) => entry.id === id);
  if (!def) throw new Error(`${id} is not in the catalogue`);
  return def;
};
const fieldOf = (id: string, key: string) => byId(id).fields.find((field) => field.key === key);

describe('guardrail catalogue (services that check a text)', () => {
  it('holds every provider that is not a decision model, in the order of the ids', () => {
    const decisions: readonly string[] = DECISION_PROVIDER_IDS;
    expect(GUARDRAIL_CATALOG.map((def) => def.id)).toEqual(
      GUARDRAIL_PROVIDER_IDS.filter((id) => !decisions.includes(id)),
    );
  });

  it('holds no decision model', () => {
    for (const def of GUARDRAIL_CATALOG) {
      expect(def.returns).not.toBe('decision');
      expect(def.categories).not.toContain('decision');
    }
  });

  it('returns the values found only for Presidio, every other service gives a verdict', () => {
    const entities = GUARDRAIL_CATALOG.filter((def) => def.returns === 'entities');
    expect(entities.map((def) => def.id)).toEqual(['presidio']);
  });

  it.each(['llama_guard', 'gpt_oss_safeguard', 'prompt_guard'])(
    'asks %s, an open model, for an endpoint and a model, with a key the endpoint may not need',
    (id) => {
      const def = byId(id);
      expect(def.hosting).toBe('open_model');
      expect(def.apiKey).toBe('optional');
      expect(fieldOf(id, 'baseUrl')).toMatchObject({ kind: 'url', required: true });
      expect(fieldOf(id, 'baseUrl')?.initial).toMatch(/^https:\/\//);
      expect(fieldOf(id, 'model')).toMatchObject({ kind: 'text', required: true });
      expect(fieldOf(id, 'model')?.initial).toEqual(expect.any(String));
    },
  );

  it('gives each open model its own copy of the endpoint field', () => {
    const fields = ['llama_guard', 'gpt_oss_safeguard', 'prompt_guard'].map((id) =>
      fieldOf(id, 'baseUrl'),
    );
    expect(new Set(fields).size).toBe(fields.length);
    expect(fields[0]).toEqual(fields[1]);
  });

  it('requires a key for every hosted API and cloud service', () => {
    for (const def of GUARDRAIL_CATALOG.filter(
      (d) => d.hosting === 'api' || d.hosting === 'cloud',
    )) {
      expect(def.apiKey).toBe('required');
    }
  });

  it('takes no key for Presidio, which is self-hosted', () => {
    expect(byId('presidio')).toMatchObject({ hosting: 'self_hosted', apiKey: 'none' });
  });

  it('needs the policy of gpt-oss-safeguard, written as a text of several lines', () => {
    expect(fieldOf('gpt_oss_safeguard', 'policy')).toMatchObject({
      kind: 'textarea',
      required: true,
    });
    expect(fieldOf('gpt_oss_safeguard', 'policy')?.initial).toBeUndefined();
  });

  it.each([
    ['presidio', 'scoreThreshold', 0, 1],
    ['prompt_guard', 'threshold', 0, 1],
    ['azure_content_safety', 'severity', 0, 7],
  ] as const)('starts %s with a %s inside its range', (id, key, min, max) => {
    const field = fieldOf(id, key);
    expect(field?.required).toBe(false);
    const initial = Number(field?.initial);
    expect(initial).toBeGreaterThanOrEqual(min);
    expect(initial).toBeLessThanOrEqual(max);
  });

  it('never suggests values: only a decision model has a list of models', () => {
    for (const def of GUARDRAIL_CATALOG) {
      for (const field of def.fields) expect(field.options).toBeUndefined();
    }
  });

  // A guardrail is given text and answers flagged or not: a card that speaks
  // of images, files, documents or a rating promises what no step does.
  it.each(GUARDRAIL_CATALOG)('$id promises nothing a step cannot do', (def) => {
    expect([def.tagline, ...def.detects].join(' ')).not.toMatch(
      /image|file|document|\brates?\b|\bscores?\b/i,
    );
  });
});
