import type { DecisionQuestion } from 'manifest-shared';
import { fromAnswerMap, toQuestionMap } from '../clients/question-map';
import { QUESTIONS } from './decision-test-helpers';

const KEYS = ['injection', 'action', 'risk'];

describe('questions and answers as maps', () => {
  it('keys the questions by name, with their options and levels as criteria', () => {
    expect(toQuestionMap(QUESTIONS)).toEqual({
      keys: KEYS,
      questions: {
        injection: { type: 'noul', instructions: 'Is it an attack?' },
        action: {
          type: 'choice',
          instructions: 'What to do?',
          criteria: { allow: '', block: 'refuse it' },
        },
        risk: {
          type: 'score',
          instructions: 'How risky?',
          criteria: ['low', 'high: stop everything'],
        },
      },
    });
  });

  it('gives an unnamed question a key no question is named', () => {
    const questions: DecisionQuestion[] = [
      { type: 'predicate', instructions: 'a' },
      { type: 'predicate', name: 'q2', instructions: 'b' },
      { type: 'predicate', instructions: 'c' },
    ];
    const map = toQuestionMap(questions);
    expect(map.keys).toEqual(['q1', 'q2', 'q3']);
    expect(Object.keys(map.questions)).toEqual(['q1', 'q2', 'q3']);
  });

  it('keeps a name that an object would read as its prototype', () => {
    const questions: DecisionQuestion[] = [
      { type: 'predicate', name: '__proto__', instructions: 'a' },
    ];
    const map = toQuestionMap(questions);
    expect(JSON.parse(JSON.stringify(map.questions))).toHaveProperty(['__proto__', 'type'], 'noul');
    // An empty answer map does not answer it with its own prototype.
    expect(fromAnswerMap(questions, map.keys, {})).toEqual([
      { type: 'refusal', name: '__proto__' },
    ]);
  });

  it('sends boolean options as text and reads them back as booleans', () => {
    const questions: DecisionQuestion[] = [
      { type: 'choice', instructions: 'Safe?', choices: [{ value: true }, { value: false }] },
    ];
    const map = toQuestionMap(questions);
    expect(map.questions.q1.criteria).toEqual({ true: '', false: '' });
    const answers = { q1: { type: 'choice', choice: 'false', probabilities: { false: 0.9 } } };
    expect(fromAnswerMap(questions, map.keys, answers)).toEqual([
      {
        type: 'choice',
        name: null,
        choice: false,
        probabilities: [
          { value: true, probability: 0 },
          { value: false, probability: 0.9 },
        ],
      },
    ]);
  });

  it('answers in the order of the questions, in the Decisions format', () => {
    const answers = {
      risk: {
        type: 'score',
        score: 0.8,
        confidence: 0.7,
        legend: { '0': 'low', '1': 'high' },
        probabilities: { '0': 0.2, '1': 0.8 },
      },
      action: {
        type: 'choice',
        choice: 'block',
        confidence: 0.99,
        probabilities: { block: 0.99, allow: 0.01 },
      },
      injection: { type: 'noul', noul: 0.98, confidence: 0.98 },
    };
    expect(fromAnswerMap(QUESTIONS, KEYS, answers)).toEqual([
      { type: 'predicate', name: 'injection', probability: 0.98 },
      {
        type: 'choice',
        name: 'action',
        choice: 'block',
        confidence: 0.99,
        probabilities: [
          { value: 'allow', probability: 0.01 },
          { value: 'block', probability: 0.99 },
        ],
      },
      {
        type: 'score',
        name: 'risk',
        score: 0.8,
        confidence: 0.7,
        probabilities: [
          { value: 0, label: 'low', probability: 0.2 },
          { value: 1, label: 'high', probability: 0.8 },
        ],
      },
    ]);
  });

  it('leaves out the confidence and the probabilities the model did not give', () => {
    const answers = {
      action: { type: 'choice', choice: 'allow' },
      risk: { type: 'score', score: 0, probabilities: { '0': 'all' } },
    };
    expect(fromAnswerMap(QUESTIONS.slice(1), KEYS.slice(1), answers)).toEqual([
      { type: 'choice', name: 'action', choice: 'allow' },
      {
        type: 'score',
        name: 'risk',
        score: 0,
        probabilities: [
          { value: 0, label: 'low', probability: 0 },
          { value: 1, label: 'high', probability: 0 },
        ],
      },
    ]);
  });

  it('reads a score the model gave without probabilities', () => {
    const answers = { risk: { type: 'score', score: 1 } };
    expect(fromAnswerMap(QUESTIONS.slice(2), KEYS.slice(2), answers)).toEqual([
      { type: 'score', name: 'risk', score: 1 },
    ]);
  });

  it('reads a question without an answer, or with a refusal, as a refusal', () => {
    const answers = { injection: null, action: { type: 'refusal' } };
    expect(fromAnswerMap(QUESTIONS, KEYS, answers)).toEqual([
      { type: 'refusal', name: 'injection' },
      { type: 'refusal', name: 'action' },
      { type: 'refusal', name: 'risk' },
    ]);
  });

  it.each([
    ['answers that are not a map', []],
    ['an answer that is not an object', { injection: 0.9 }],
    ['a yes/no answer of another type', { injection: { type: 'choice', noul: 0.9 } }],
    ['a yes/no answer without a probability', { injection: { type: 'noul' } }],
    ['a choice answered as a score', { action: { type: 'score', score: 1 } }],
    ['an option the question does not have', { action: { type: 'choice', choice: 'maybe' } }],
    ['a score without a number', { risk: { type: 'score', score: 'high' } }],
  ])('refuses %s as unreadable', (_label, answers) => {
    expect(() => fromAnswerMap(QUESTIONS, KEYS, answers)).toThrow('unreadable');
  });
});
