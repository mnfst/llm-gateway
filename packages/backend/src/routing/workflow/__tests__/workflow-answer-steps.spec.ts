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

    it('stops the answer, without throwing, when a step itself breaks', async () => {
      const broken = guard('a', { guardrail: null, terms: null as unknown as string[] });
      const walk = walkOf(broken);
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
