import {
  createBlockNode,
  createDecisionNode,
  createDefaultWorkflow,
  createInferenceNode,
  type DecisionAnswer,
  type WorkflowDecisionNode,
  type WorkflowDefinition,
  type WorkflowNode,
} from 'manifest-shared';
import { answerIsChecked, checkAnswer } from '../workflow-answer-steps';
import { DECISION_BLOCKED_MESSAGE, DECISION_REVIEW_MESSAGE } from '../workflow-decision';
import { runWorkflow } from '../workflow-engine';
import { WorkflowRequestTexts } from '../workflow-request-texts';
import type { WorkflowInput } from '../workflow-steps';

const ref = { id: 'conn-1', provider: 'vercel_ai_gateway' as const, model: null, timeoutMs: 1000 };
const yes = (probability: number): DecisionAnswer => ({
  type: 'predicate',
  name: 'decision',
  probability,
});
const node = (over: Partial<WorkflowDecisionNode> = {}): WorkflowDecisionNode => ({
  ...createDecisionNode('risk'),
  decision: ref,
  instructions: 'Is it risky?',
  ...over,
});
const inputOf = (messages: unknown[]): WorkflowInput => ({
  metadata: {},
  headers: {},
  tags: {},
  texts: new WorkflowRequestTexts({ messages }, undefined, 'chat_completions'),
});
const user = (content: string) => ({ role: 'user', content });

describe('a workflow with a Decision step', () => {
  const decide = jest.fn();
  const deps = { check: jest.fn(), decide };
  const flow = (...nodes: WorkflowNode[]): WorkflowDefinition => ({
    version: 1,
    start: 'request',
    nodes: [
      { id: 'request', type: 'start', label: 'Request', outputs: { next: nodes[0].id } },
      ...nodes,
    ],
  });
  const triage = () =>
    flow(
      { ...node(), outputs: { yes: 'blocked', unsure: 'review', no: 'model' } },
      { ...createBlockNode('blocked'), message: 'Not allowed.' },
      { ...createBlockNode('review'), message: 'A person will look.' },
      createInferenceNode('model', null),
    );
  beforeEach(() => jest.resetAllMocks());

  it.each([
    [0.01, 'model', null],
    [0.99, 'blocked', { nodeId: 'blocked', message: 'Not allowed.' }],
    [0.5, 'review', { nodeId: 'review', message: 'A person will look.' }],
  ])('ends a probability of %s on "%s"', async (probability, outcome, blocked) => {
    decide.mockResolvedValue({ answer: yes(probability), model: 'm' });
    const { result } = await runWorkflow(triage(), inputOf([user('hi')]), deps);
    expect(result).toMatchObject({ outcome, blocked, error: null });
    expect(result.steps[1]).toMatchObject({ nodeId: 'risk', type: 'decision', phase: 'request' });
  });

  it('only calls it a review when the block follows the unsure branch directly', async () => {
    decide.mockResolvedValue({ answer: yes(0.5), model: 'm' });
    const second = {
      ...node(),
      id: 'again',
      outputs: { yes: 'blocked', unsure: 'blocked', no: 'blocked' },
    };
    const definition = flow(
      { ...node(), outputs: { yes: 'blocked', unsure: 'again', no: 'model' } },
      second,
      { ...createBlockNode('blocked'), message: 'Not allowed.' },
      createInferenceNode('model', null),
    );
    decide
      .mockResolvedValueOnce({ answer: yes(0.5), model: 'm' })
      .mockResolvedValueOnce({ answer: yes(0.9), model: 'm' });
    const { result } = await runWorkflow(definition, inputOf([user('hi')]), deps);
    expect(result.outcome).toBe('blocked');
  });

  it('runs a Decision step placed after the model on the answer', async () => {
    const base = createDefaultWorkflow();
    const check = { ...node({ place: 'response' }), id: 'promise', outputs: { next: null } };
    const definition = {
      ...base,
      nodes: [
        ...base.nodes.map((entry) =>
          entry.type === 'inference' ? { ...entry, outputs: { next: 'promise' } } : entry,
        ),
        check,
      ],
    };
    const walk = await runWorkflow(definition, inputOf([user('Refund?')]), deps);
    expect(walk.after.map((entry) => entry.id)).toEqual(['promise']);
    expect(answerIsChecked(walk)).toBe(true);

    decide.mockResolvedValue({ answer: yes(0.5), model: 'm' });
    expect(await checkAnswer(walk, 'Maybe.', deps)).toBe(DECISION_REVIEW_MESSAGE);
    expect(walk.result).toMatchObject({ outcome: 'review', blocked: { nodeId: 'promise' } });
    expect(walk.answerSteps?.get('promise')).toMatchObject({ phase: 'response', output: null });

    const again = await runWorkflow(definition, inputOf([user('Refund?')]), deps);
    decide.mockResolvedValue({ answer: yes(0.99), model: 'm' });
    expect(await checkAnswer(again, 'Yes, a refund.', deps)).toBe(DECISION_BLOCKED_MESSAGE);
    expect(again.result.outcome).toBe('blocked');
  });
});
