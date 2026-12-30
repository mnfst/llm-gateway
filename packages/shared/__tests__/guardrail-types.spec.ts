import {
  DECISION_PROVIDER_IDS,
  GUARDRAIL_CATEGORIES,
  GUARDRAIL_CATEGORY_IDS,
  GUARDRAIL_HOSTING_LABELS,
  GUARDRAIL_LIMITS,
  GUARDRAIL_PROVIDER_IDS,
} from '../src/guardrail-types';

describe('guardrail categories', () => {
  it('describes every category once, in the order of the ids', () => {
    expect(new Set(GUARDRAIL_CATEGORY_IDS).size).toBe(GUARDRAIL_CATEGORY_IDS.length);
    expect(GUARDRAIL_CATEGORIES.map((category) => category.id)).toEqual([
      ...GUARDRAIL_CATEGORY_IDS,
    ]);
  });

  it('gives each one a distinct name and a one-line description', () => {
    const labels = GUARDRAIL_CATEGORIES.map((category) => category.label);
    expect(new Set(labels).size).toBe(labels.length);
    for (const { label, description } of GUARDRAIL_CATEGORIES) {
      expect(label).toMatch(/^\S.*\S$/);
      expect(description).toMatch(/^\S[^\n]*\.$/);
    }
  });

  it('lists the decision models last, after the guardrails', () => {
    expect(GUARDRAIL_CATEGORY_IDS.at(-1)).toBe('decision');
  });
});

describe('provider ids', () => {
  it('ends with the decision models, in their own order', () => {
    expect(new Set(DECISION_PROVIDER_IDS).size).toBe(DECISION_PROVIDER_IDS.length);
    expect(GUARDRAIL_PROVIDER_IDS.slice(-DECISION_PROVIDER_IDS.length)).toEqual([
      ...DECISION_PROVIDER_IDS,
    ]);
  });

  it('are plain snake_case names', () => {
    for (const id of GUARDRAIL_PROVIDER_IDS) expect(id).toMatch(/^[a-z]+(_[a-z]+)*$/);
  });
});

describe('guardrail constants', () => {
  it('labels every way a service is hosted', () => {
    const labels = Object.values(GUARDRAIL_HOSTING_LABELS);
    expect(Object.keys(GUARDRAIL_HOSTING_LABELS)).toEqual([
      'open_model',
      'self_hosted',
      'api',
      'cloud',
    ]);
    expect(new Set(labels).size).toBe(labels.length);
    for (const label of labels) expect(label).toMatch(/^\S.*\S$/);
  });

  it('keeps every limit a positive whole number', () => {
    for (const limit of Object.values(GUARDRAIL_LIMITS)) {
      expect(Number.isInteger(limit)).toBe(true);
      expect(limit).toBeGreaterThan(0);
    }
    // A test question is one line of a form; the text it is asked about is a document.
    expect(GUARDRAIL_LIMITS.testQuestion).toBeLessThan(GUARDRAIL_LIMITS.testText);
  });
});
