import { describe, expect, it } from 'vitest';
import {
  createDecisionNode,
  type WorkflowDecisionNode,
  type WorkflowTraceDetail,
  type WorkflowTraceStep,
} from 'manifest-shared';
import {
  DECISION_KIND_HINTS,
  DECISION_KIND_OPTIONS,
  READS_HINTS,
  READS_OPTIONS,
  decisionModelName,
  decisionOutcome,
  decisionStepKind,
  decisionSummary,
  questionHint,
  thresholdSentence,
  timeoutHint,
} from '../../src/services/workflow-decision-display';

const ref = (model: string | null = null) => ({
  id: 'c',
  provider: 'vercel_ai_gateway' as const,
  model,
  timeoutMs: 5000,
});
const decision = (over: Partial<WorkflowDecisionNode> = {}): WorkflowDecisionNode => ({
  ...createDecisionNode('d'),
  ...over,
});
const step = (
  detail: WorkflowTraceDetail,
  output: string | null = 'unsure',
  phase: WorkflowTraceStep['phase'] = 'request',
): WorkflowTraceStep => ({
  nodeId: 'd',
  type: 'decision',
  label: 'Risky?',
  phase,
  output,
  durationMs: 1,
  detail,
});

describe('the form of a Decision step', () => {
  it('offers a yes or no question and a choice', () => {
    expect(DECISION_KIND_OPTIONS.map((option) => option.label)).toEqual(['Yes or no', 'Choice']);
    expect(DECISION_KIND_HINTS.predicate).toContain('yes, unsure and no');
    expect(DECISION_KIND_HINTS.choice).toContain('One branch per option');
  });

  it('says what the question is asked about', () => {
    expect(questionHint({ place: 'request', kind: 'predicate' })).toContain('yes or no answer');
    expect(questionHint({ place: 'request', kind: 'choice' })).toContain('one of the options');
    expect(questionHint({ place: 'response', kind: 'predicate' })).toContain('answer of the model');
    expect(questionHint({ place: 'response', kind: 'choice' })).toContain('yes or no question');
  });

  it('says what a late answer leads to', () => {
    expect(timeoutHint('request')).toContain('unsure branch');
    expect(timeoutHint('response')).toContain('held for review');
  });

  it('puts the two thresholds in one sentence', () => {
    expect(thresholdSentence({ place: 'request', yesAt: 0.8, noBelow: 0.3 })).toBe(
      'Yes from 80%, no under 30%, unsure in between.',
    );
    expect(thresholdSentence({ place: 'request', yesAt: 0.5, noBelow: 0.5 })).toBe(
      'Yes from 50%, no under 50%. Unsure only when the model cannot answer.',
    );
    expect(thresholdSentence({ place: 'response', yesAt: 0.9, noBelow: 0.1 })).toBe(
      'Blocked from 90%, let out under 10%, held for review in between.',
    );
    expect(thresholdSentence({ place: 'response', yesAt: 0.4, noBelow: 0.4 })).toBe(
      'Blocked from 40%, let out under 40%. Held for review only when the model cannot answer.',
    );
  });
});

describe('decisionSummary', () => {
  it('names who answers, then the question', () => {
    expect(decisionSummary(decision())).toBe('Choose a decision model');
    expect(decisionSummary(decision({ decision: ref() }))).toBe(
      'Vercel AI Gateway · no question yet',
    );
    expect(
      decisionSummary(decision({ decision: ref('typesafe-ai/jev'), instructions: ' Risky? ' })),
    ).toBe('Jev · Risky?');
    expect(decisionModelName(ref('my-own-model'))).toBe('my-own-model');
  });
});

describe('decisionStepKind', () => {
  it('names the model that answered, else the service, else the step alone', () => {
    expect(decisionStepKind(step({ decision: 'typesafe_jev', model: 'jev-latest' }))).toBe(
      'Decision · jev-latest',
    );
    expect(decisionStepKind(step({ decision: 'typesafe_jev', model: null }))).toBe(
      'Decision · Jev',
    );
    expect(decisionStepKind(step({ decision: null, model: '' }))).toBe('Decision');
    expect(decisionStepKind(step({ decision: 'from_the_future' }))).toBe('Decision');
  });
});

describe('decisionOutcome before the model', () => {
  it.each<[WorkflowTraceDetail, string, string]>([
    [{ verdict: 'yes', probability: 0.97 }, 'yes', 'Yes · 97%'],
    [{ verdict: 'unsure', probability: 0.52 }, 'unsure', 'Unsure · 52%'],
    [{ verdict: 'no', probability: 0.031 }, 'no', 'No · 3%'],
    [{ verdict: 'billing', choice: 'billing', confidence: 0.91 }, 'billing', 'billing · 91%'],
    [{ verdict: 'billing', choice: 'billing', confidence: null }, 'billing', 'billing'],
    [{ verdict: 'unsure', choice: 'billing', confidence: 0.4 }, 'unsure', 'Unsure · billing 40%'],
    [{ verdict: 'unsure', choice: 'elsewhere', confidence: null }, 'unsure', 'Unsure · elsewhere'],
    [
      { verdict: 'unsure', failed: 'timeout' },
      'unsure',
      'Could not answer (no answer in time) · unsure',
    ],
    [
      { verdict: 'unsure', failed: 'no_decision_model' },
      'unsure',
      'Could not answer (no decision model chosen) · unsure',
    ],
    [{ verdict: 'unsure', refused: true }, 'unsure', 'Declined to answer · unsure'],
    [{ verdict: 'no', skipped: 'no_message' }, 'no', 'No message to read · no'],
    [{ verdict: 'unsure', skipped: 'too_long' }, 'unsure', 'Too long to read · unsure'],
    [{}, 'yes', 'Yes'],
  ])('%j reads "%s"', (detail, output, text) => {
    expect(decisionOutcome(step(detail, output))).toBe(text);
  });

  it('falls back on "unsure" for a step that says nothing', () => {
    expect(decisionOutcome(step({}, null))).toBe('Unsure');
  });
});

describe('decisionOutcome after the model', () => {
  it.each<[WorkflowTraceDetail, string | null, string]>([
    [{ verdict: 'no', probability: 0.02 }, 'next', 'Let out · 2%'],
    [{ verdict: 'unsure', probability: 0.52, review: true }, null, 'Held for review · 52%'],
    [{ verdict: 'yes', probability: 0.99, blocked: true }, null, 'Blocked · 99%'],
    [
      { verdict: 'unsure', failed: 'http_429', review: true },
      null,
      'Could not answer (too many calls) · held for review',
    ],
    [
      { verdict: 'unsure', refused: true, review: true },
      null,
      'Declined to answer · held for review',
    ],
    [{ verdict: 'no', skipped: 'no_answer' }, 'next', 'No answer to read · let out'],
  ])('%j reads "%s"', (detail, output, text) => {
    expect(decisionOutcome(step(detail, output, 'response'))).toBe(text);
  });
});

describe('what a step reads', () => {
  it('offers the whole conversation or the last message, each with what it means', () => {
    expect(READS_OPTIONS).toEqual([
      { value: 'conversation', label: 'The whole conversation' },
      { value: 'latest', label: 'The last message and what follows it' },
    ]);
    expect(READS_HINTS.conversation).toContain('Every message');
    expect(READS_HINTS.latest).toContain('since the user last wrote');
  });
});
