import { describe, expect, it } from 'vitest';
import { DECISION_MODELS, GUARDRAIL_PROVIDER_BY_ID } from 'manifest-shared';
import {
  DECISION_REFUSED,
  DECISION_TEST_QUESTION,
  decisionAnswerText,
  decisionMakerLabel,
  decisionModelsOf,
  decisionModelsSummary,
  decisionYesPercent,
  guardrailFieldSuggestions,
} from '../../src/services/decision-display';

const modelField = (provider: keyof typeof GUARDRAIL_PROVIDER_BY_ID) =>
  GUARDRAIL_PROVIDER_BY_ID[provider].fields.find((field) => field.key === 'model')!;

describe('decision model display helpers', () => {
  it('asks a yes/no question by default', () => {
    expect(DECISION_TEST_QUESTION).toMatch(/^Is this text .+\?$/);
  });

  it('names every lab of the catalogue, and keeps the slug of one it does not know', () => {
    for (const model of DECISION_MODELS) {
      expect(decisionMakerLabel(model.maker)).not.toBe(model.maker);
    }
    expect(decisionMakerLabel('nace-ai')).toBe('Nace AI');
    expect(decisionMakerLabel('a-new-lab')).toBe('a-new-lab');
  });

  it('groups by lab the models a gateway gives with one key', () => {
    const groups = decisionModelsOf(GUARDRAIL_PROVIDER_BY_ID.vercel_ai_gateway);
    expect(groups.flatMap((group) => group.models)).toHaveLength(DECISION_MODELS.length);
    expect(groups[0]).toMatchObject({ maker: 'baseten', label: 'Baseten' });
    expect(groups[0]!.models.map((model) => model.name)).toContain('Bison-1');
    expect(new Set(groups.map((group) => group.maker)).size).toBe(groups.length);
    expect(decisionModelsSummary(groups)).toBe(
      `${DECISION_MODELS.length} models from ${groups.length} labs`,
    );
  });

  it('lists nothing for a service of one lab, or one that is not a decision model', () => {
    expect(decisionModelsOf(GUARDRAIL_PROVIDER_BY_ID.openai_decisions)).toEqual([]);
    expect(decisionModelsOf(GUARDRAIL_PROVIDER_BY_ID.compatible_decisions)).toEqual([]);
    expect(decisionModelsOf(GUARDRAIL_PROVIDER_BY_ID.presidio)).toEqual([]);
    // One known model is still one lab: no list.
    const single = {
      ...GUARDRAIL_PROVIDER_BY_ID.vercel_ai_gateway,
      fields: [{ ...modelField('vercel_ai_gateway'), options: ['google/gemini-decision-2'] }],
    };
    expect(decisionModelsOf(single)).toEqual([]);
  });

  it('suggests the known values of a field, with the name and the lab of a known model', () => {
    const suggestions = guardrailFieldSuggestions(modelField('vercel_ai_gateway'));
    expect(suggestions).toHaveLength(DECISION_MODELS.length);
    expect(suggestions.find((item) => item.value === 'google/gemini-decision-2')).toEqual({
      value: 'google/gemini-decision-2',
      label: 'google/gemini-decision-2',
      sublabel: 'Gemini Decision 2',
      group: 'Google',
    });
    expect(guardrailFieldSuggestions(modelField('openai_decisions'))).toEqual([
      { value: 'gpt-6-luna', label: 'gpt-6-luna' },
    ]);
    expect(guardrailFieldSuggestions(modelField('llama_guard'))).toEqual([]);
  });

  it('says what a decision model answered in one line', () => {
    expect(decisionAnswerText({ type: 'predicate', name: 'q', probability: 0.968 })).toBe(
      'Yes: 97%',
    );
    expect(decisionAnswerText({ type: 'choice', name: null, choice: 'billing' })).toBe(
      'Choice: billing',
    );
    expect(decisionAnswerText({ type: 'choice', name: null, choice: false })).toBe('Choice: false');
    expect(decisionAnswerText({ type: 'score', name: null, score: 2.5 })).toBe('Score: 2.5');
    expect(decisionAnswerText({ type: 'refusal', name: null })).toBe(DECISION_REFUSED);
  });

  it('gives the share of yes of a yes/no answer only, inside its bounds', () => {
    expect(decisionYesPercent({ type: 'predicate', name: null, probability: 0.5 })).toBe(50);
    expect(decisionYesPercent({ type: 'predicate', name: null, probability: 1.4 })).toBe(100);
    expect(decisionYesPercent({ type: 'predicate', name: null, probability: -0.2 })).toBe(0);
    expect(decisionYesPercent({ type: 'refusal', name: null })).toBeNull();
    expect(decisionYesPercent({ type: 'score', name: null, score: 1 })).toBeNull();
  });
});
