import { DECISION_LIMITS, DECISION_QUESTION_TYPES } from '../src/decisions';
import {
  WORKFLOW_DECISION_KINDS,
  WORKFLOW_DECISION_LIMITS,
  decisionQuestion,
} from '../src/workflow-decision';

describe('Decisions format', () => {
  it('knows the three types of question', () => {
    expect(DECISION_QUESTION_TYPES).toEqual(['predicate', 'choice', 'score']);
  });

  it('keeps every limit a positive whole number', () => {
    for (const limit of Object.values(DECISION_LIMITS)) {
      expect(Number.isInteger(limit)).toBe(true);
      expect(limit).toBeGreaterThan(0);
    }
  });

  it('can ask every kind of question a workflow step asks', () => {
    for (const kind of WORKFLOW_DECISION_KINDS) expect(DECISION_QUESTION_TYPES).toContain(kind);
  });

  it('has room for the largest question a workflow step can ask', () => {
    expect(WORKFLOW_DECISION_LIMITS.choices).toBeLessThanOrEqual(DECISION_LIMITS.choices);
    expect(WORKFLOW_DECISION_LIMITS.instructions).toBeLessThanOrEqual(DECISION_LIMITS.instructions);
    const question = decisionQuestion({ kind: 'predicate', instructions: 'q', choices: [] });
    expect(question.name?.length).toBeLessThanOrEqual(DECISION_LIMITS.name);
  });
});
