import {
  createGuardNode,
  createInferenceNode,
  createRestoreNode,
  placeholderFor,
  type WorkflowGuardNode,
  type WorkflowNode,
} from 'manifest-shared';
import { answerIsChecked, checkAnswer, completeWorkflow } from '../workflow-answer-steps';
import { failedWorkflow, type WorkflowWalk } from '../workflow-engine';
import { GUARDRAIL_UNREACHABLE_MESSAGE } from '../workflow-guardrail';

const clean = { flagged: false, categories: [], entities: [] };
const flagged = { flagged: true, categories: ['S1'], entities: [] };
const guard = (id: string, over: Partial<WorkflowGuardNode> = {}): WorkflowGuardNode => ({
  ...createGuardNode(id),
  message: `Stopped by ${id}`,
  guardrail: { id: `conn-${id}`, provider: 'llama_guard', timeoutMs: 1000, onError: 'block' },
  ...over,
});
const restore = createRestoreNode('restore');

/** A walk that reached its model, with one masked email. */
function walkOf(...after: WorkflowNode[]): WorkflowWalk {
  const walk = failedWorkflow('');
  Object.assign(walk.result, { outcome: 'model', error: null, durationMs: 10 });
  placeholderFor(walk.vault, 'EMAIL', 'jane@acme.com');
  return { ...walk, after, userText: 'who?' };
}
const path = (walk: WorkflowWalk) =>
  walk.result.steps.map((step) => `${step.nodeId}:${step.output}`);

describe('steps on the answer', () => {
  const check = jest.fn();
  const deps = { check, decide: jest.fn() };
  const textsRead = () => check.mock.calls.map(([ref, question]) => [ref.id, question.texts[0]]);

  beforeEach(() => check.mockReset().mockResolvedValue(clean));
  afterEach(() => jest.restoreAllMocks());

  describe('answerIsChecked', () => {
    it('is true only when a model answers and a guardrail follows it', () => {
      expect(answerIsChecked(walkOf(restore, guard('a')))).toBe(true);
      expect(answerIsChecked(walkOf(restore))).toBe(false);
      expect(answerIsChecked(walkOf())).toBe(false);
      const blocked = walkOf(guard('a'));
      blocked.result.outcome = 'blocked';
      expect(answerIsChecked(blocked)).toBe(false);
    });
  });

  describe('checkAnswer', () => {
    it('gives masked text to a guardrail before a Restore, real values to one after it', async () => {
      const walk = walkOf(guard('a'), restore, guard('b'));
      expect(await checkAnswer(walk, 'to [EMAIL_1]', deps)).toBeNull();
      expect(textsRead()).toEqual([
        ['conn-a', 'to [EMAIL_1]'],
        ['conn-b', 'to jane@acme.com'],
      ]);
      expect(check.mock.calls[0][1].userText).toBe('who?');
      expect(walk.result.outcome).toBe('model');
    });

    it('blocks and does not ask the guardrails behind the one that stopped', async () => {
      check.mockResolvedValueOnce(flagged);
      const walk = walkOf(guard('a'), guard('b'));
      expect(await checkAnswer(walk, 'bad', deps)).toBe('Stopped by a');
      expect(textsRead()).toEqual([['conn-a', 'bad']]);
      expect(walk.result).toMatchObject({
        outcome: 'blocked',
        blocked: { nodeId: 'a', message: 'Stopped by a' },
      });
    });

    it('checks an empty answer, with no question when none was kept', async () => {
      const walk = walkOf(guard('a'));
      delete walk.userText;
      expect(await checkAnswer(walk, '', deps)).toBeNull();
      expect(check.mock.calls[0][1]).toEqual({ texts: [''], phase: 'response', userText: '' });
    });

    it('goes on to the next guardrail after one that fails and is set to continue', async () => {
      check.mockRejectedValueOnce(new Error('http_500')).mockResolvedValueOnce(flagged);
      const first = guard('a');
      first.guardrail!.onError = 'continue';
      expect(await checkAnswer(walkOf(first, guard('b')), 'x', deps)).toBe('Stopped by b');
    });

    // Good test: the tokens a decision model spent on the answer belong to the run's total.
    it('adds what a decision on the answer spent to the usage of the run', async () => {
      const decide = jest.fn().mockResolvedValue({
        answer: { type: 'predicate', name: 'decision', probability: 0.1 },
        model: 'm',
        usage: { inputTokens: 12, outputTokens: 3 },
      });
      const decision = {
        id: 'd',
        type: 'decision',
        label: 'D',
        decision: { id: 'c1', provider: 'vercel_ai_gateway', model: null, timeoutMs: 1000 },
        place: 'response',
        reads: 'latest',
        kind: 'predicate',
        instructions: 'Is it risky?',
        yesAt: 0.8,
        noBelow: 0.3,
        choices: [],
        minConfidence: 0.6,
        message: 'Stopped',
        reviewMessage: 'Held',
        outputs: { yes: null, unsure: null, no: null },
      } as never as WorkflowNode;
      const walk = walkOf(decision);
      expect(await checkAnswer(walk, 'fine', { check, decide })).toBeNull();
      expect(walk.result.usage).toEqual({
        calls: 1,
        inputTokens: 12,
        outputTokens: 3,
        costUsd: null,
      });
    });

    // Good test: an answer must never go out past a Guardrail step that had nothing to check with.
    it('holds the answer of a Guardrail step that has no guardrail, without asking anything', async () => {
      const walk = walkOf(guard('a', { guardrail: null }), guard('b'));
      expect(await checkAnswer(walk, 'x', deps)).toBe(GUARDRAIL_UNREACHABLE_MESSAGE);
      expect(check).not.toHaveBeenCalled();
      expect(walk.answerSteps?.get('a')).toMatchObject({
        phase: 'response',
        output: null,
        detail: { failed: 'no_guardrail', blocked: true },
      });
      expect(walk.result).toMatchObject({
        outcome: 'blocked',
        blocked: { nodeId: 'a', message: GUARDRAIL_UNREACHABLE_MESSAGE },
      });
    });

    it('stops the answer, without throwing, when a step itself breaks', async () => {
      const gone = { id: 'conn-a', provider: 'gone', timeoutMs: 1000, onError: 'continue' };
      const walk = walkOf(guard('a', { guardrail: gone as WorkflowGuardNode['guardrail'] }));
      expect(await checkAnswer(walk, 'x', deps)).toBe(GUARDRAIL_UNREACHABLE_MESSAGE);
      expect(walk.answerSteps?.get('a')).toMatchObject({
        phase: 'response',
        output: null,
        detail: { failed: 'error', blocked: true },
      });
    });
  });

  describe('completeWorkflow', () => {
    it('adds the steps in chain order, with the time of the checks only', async () => {
      let now = 1000;
      jest.spyOn(Date, 'now').mockImplementation(() => now);
      check.mockImplementation(async () => {
        now += 30;
        return clean;
      });
      const walk = walkOf(guard('a'), restore, guard('b'));
      await checkAnswer(walk, 'hi', deps);
      completeWorkflow(walk, 2);
      expect(path(walk)).toEqual(['a:next', 'restore:next', 'b:next']);
      expect(walk.result.steps.map((step) => step.durationMs)).toEqual([30, 0, 30]);
      expect(walk.result).toMatchObject({ durationMs: 70, restored: 2 });
    });

    it('ends the trace on the guardrail that stopped the answer', async () => {
      check.mockResolvedValueOnce(clean).mockResolvedValueOnce(flagged);
      const walk = walkOf(guard('a'), guard('b'), restore, guard('c'));
      await checkAnswer(walk, 'x', deps);
      completeWorkflow(walk, 0);
      expect(path(walk)).toEqual(['a:next', 'b:null']);
      expect(walk.result.restored).toBe(0);
    });

    it('leaves out a guardrail that never ran, as on a provider error', () => {
      const walk = walkOf(guard('a'), restore);
      completeWorkflow(walk, 0);
      expect(path(walk)).toEqual(['restore:next']);
      expect(walk.result.durationMs).toBe(10);
    });

    it('adds nothing for a step that does not run on an answer', () => {
      const walk = walkOf(createInferenceNode('m', null));
      completeWorkflow(walk, 1);
      expect(walk.result).toMatchObject({ steps: [], restored: 0 });
    });
  });
});
