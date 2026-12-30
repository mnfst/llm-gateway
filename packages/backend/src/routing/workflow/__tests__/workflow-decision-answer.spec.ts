import {
  createDecisionNode,
  type DecisionAnswer,
  type WorkflowDecisionNode,
} from 'manifest-shared';
import {
  DECISION_BLOCKED_MESSAGE,
  DECISION_REVIEW_MESSAGE,
  runDecisionOnAnswer,
} from '../workflow-decision';
import { WORKFLOW_CONTEXT_MAX_CHARS, WORKFLOW_DECISION_MAX_CHARS } from '../workflow-request';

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

describe('runDecisionOnAnswer', () => {
  const decide = jest.fn();
  const after = (over: Partial<WorkflowDecisionNode> = {}) => node({ place: 'response', ...over });
  beforeEach(() => jest.resetAllMocks());

  it('lets an answer out on no, with the question of the user as context', async () => {
    decide.mockResolvedValue({ answer: yes(0.02), model: 'm' });
    const outcome = await runDecisionOnAnswer(
      after(),
      { text: 'Sure.', userText: 'Refund?' },
      decide,
    );
    expect(decide.mock.calls[0][2]).toBe('user: Refund?\n\nassistant: Sure.');
    expect(outcome).toMatchObject({ output: 'next', detail: { verdict: 'no', probability: 0.02 } });
    expect(outcome.blocked).toBeUndefined();

    await runDecisionOnAnswer(after(), { text: 'Sure.', userText: '' }, decide);
    expect(decide.mock.calls[1][2]).toBe('Sure.');
  });

  it('stops an answer on yes, with the message of the step or a default one', async () => {
    decide.mockResolvedValue({ answer: yes(0.99), model: 'm' });
    const answer = { text: 'You get a refund.', userText: '' };
    const own = await runDecisionOnAnswer(after({ message: 'No promises.' }), answer, decide);
    expect(own).toMatchObject({ output: null, blocked: 'No promises.', detail: { blocked: true } });
    expect(own.review).toBeUndefined();
    const plain = await runDecisionOnAnswer(after({ message: '' }), answer, decide);
    expect(plain.blocked).toBe(DECISION_BLOCKED_MESSAGE);
  });

  it('holds an answer for a review when the model cannot tell, or cannot be asked', async () => {
    decide
      .mockResolvedValueOnce({ answer: yes(0.5), model: 'm' })
      .mockRejectedValueOnce(new Error('timeout'));
    const answer = { text: 'Maybe a refund.', userText: '' };
    const held = await runDecisionOnAnswer(
      after({ reviewMessage: 'A person will look.' }),
      answer,
      decide,
    );
    expect(held).toMatchObject({
      output: null,
      blocked: 'A person will look.',
      review: true,
      detail: { verdict: 'unsure', review: true },
    });
    const failed = await runDecisionOnAnswer(after({ reviewMessage: '' }), answer, decide);
    expect(failed).toMatchObject({
      blocked: DECISION_REVIEW_MESSAGE,
      review: true,
      detail: { failed: 'timeout' },
    });
  });

  // Good test: an answer too long to judge whole is not let out on a guess.
  it('holds an answer that is too long to ask about, without asking', async () => {
    const answer = { text: 'a'.repeat(WORKFLOW_DECISION_MAX_CHARS + 1), userText: 'hi' };
    expect(await runDecisionOnAnswer(after({ reviewMessage: '' }), answer, decide)).toEqual({
      output: null,
      blocked: DECISION_REVIEW_MESSAGE,
      review: true,
      detail: { kind: 'predicate', verdict: 'unsure', skipped: 'too_long', review: true },
    });
    expect(decide).not.toHaveBeenCalled();
  });

  it('cuts the question of the user, which is only context', async () => {
    decide.mockResolvedValue({ answer: yes(0.02), model: 'm' });
    const userText = 'q'.repeat(WORKFLOW_CONTEXT_MAX_CHARS + 50);
    await runDecisionOnAnswer(after(), { text: 'Sure.', userText }, decide);
    expect(decide.mock.calls[0][2]).toBe(
      `user: ${'q'.repeat(WORKFLOW_CONTEXT_MAX_CHARS)}\n\nassistant: Sure.`,
    );
  });

  it('does not ask about an empty answer', async () => {
    const outcome = await runDecisionOnAnswer(after(), { text: ' ', userText: 'hi' }, decide);
    expect(outcome).toEqual({
      output: 'next',
      detail: { kind: 'predicate', verdict: 'no', skipped: 'no_answer' },
    });
    expect(decide).not.toHaveBeenCalled();
  });
});
