import {
  createGuardNode,
  type GuardrailEntity,
  type WorkflowGuardNode,
  type WorkflowGuardrailRef,
} from 'manifest-shared';
import { GUARDRAIL_UNREACHABLE_MESSAGE, runGuardOnAnswer } from '../workflow-guardrail';

const connected = (
  refOver: Partial<WorkflowGuardrailRef> = {},
  over: Partial<WorkflowGuardNode> = {},
): WorkflowGuardNode => ({
  ...createGuardNode('g'),
  message: 'Withheld.',
  guardrail: { id: 'c', provider: 'llama_guard', timeoutMs: 1000, onError: 'block', ...refOver },
  ...over,
});
const answer = (text: string) => ({ text, userText: 'the question' });

describe('runGuardOnAnswer', () => {
  const check = jest.fn();
  beforeEach(() => check.mockReset());

  describe('with the built-in patterns', () => {
    const builtIn = (over: Partial<WorkflowGuardNode> = {}): WorkflowGuardNode => ({
      ...createGuardNode('g'),
      detectors: ['email'],
      message: 'Withheld.',
      ...over,
    });

    it('stops an answer that holds a value, whatever the action of the step', async () => {
      expect(await runGuardOnAnswer(builtIn(), answer('ask jane@acme.com'), check)).toEqual({
        output: null,
        blocked: 'Withheld.',
        detail: { action: 'block', found: 1, types: 'EMAIL 1', blocked: true },
      });
      expect(check).not.toHaveBeenCalled();
    });

    it('looks for the words of the step', async () => {
      const node = builtIn({ detectors: [], terms: ['Bluebird'] });
      const outcome = await runGuardOnAnswer(node, answer('project BLUEBIRD'), check);
      expect(outcome.detail).toMatchObject({ found: 1, types: 'NAME 1' });
    });

    it.each(['all good', '', 'write to [EMAIL_1]'])('lets "%s" through', async (text) => {
      expect(await runGuardOnAnswer(builtIn(), answer(text), check)).toEqual({
        output: 'next',
        detail: { action: 'block', found: 0, types: '' },
      });
    });
  });

  describe('with a connected guardrail', () => {
    it('gives it the answer and the question, and lets a clean one through', async () => {
      check.mockResolvedValue({ flagged: false, categories: [], entities: [] });
      const node = connected();
      const outcome = await runGuardOnAnswer(node, answer('hello'), check);
      expect(outcome).toMatchObject({ output: 'next', detail: { flagged: false } });
      expect(check).toHaveBeenCalledWith(node.guardrail, {
        texts: ['hello'],
        phase: 'response',
        userText: 'the question',
      });
    });

    it('stops a flagged answer', async () => {
      check.mockResolvedValue({ flagged: true, categories: ['S1'], entities: [] });
      expect(await runGuardOnAnswer(connected(), answer('bad'), check)).toMatchObject({
        output: null,
        blocked: 'Withheld.',
        detail: { flagged: true, categories: 'S1', blocked: true },
      });
    });

    it.each([
      ['block', GUARDRAIL_UNREACHABLE_MESSAGE, null],
      ['continue', undefined, 'next'],
    ] as const)('follows "%s" when it fails', async (onError, blocked, output) => {
      check.mockRejectedValue(new Error('http_500'));
      const outcome = await runGuardOnAnswer(connected({ onError }), answer('x'), check);
      expect(outcome).toMatchObject({ output, detail: { failed: 'http_500' } });
      expect(outcome.blocked).toBe(blocked);
    });

    const presidio = (...entities: GuardrailEntity[]) => {
      const categories = entities.map((entity) => entity.type);
      check.mockResolvedValue({ flagged: true, categories, entities });
      return runGuardOnAnswer(connected({ provider: 'presidio' }), answer('text'), check);
    };

    it('stops an answer that holds personal data', async () => {
      expect(await presidio({ type: 'PERSON', value: 'Jane Doe' })).toMatchObject({
        blocked: 'Withheld.',
        detail: { flagged: true, blocked: true },
      });
    });

    it.each([
      ['a date', { type: 'DATE_TIME', value: 'Monday' }],
      ['a link', { type: 'URL', value: 'acme.com' }],
      ['a placeholder', { type: 'ORGANIZATION', value: '[EMAIL_1]' }],
    ])('does not stop an answer for %s, like a request', async (_, entity) => {
      const outcome = await presidio(entity);
      expect(outcome).toMatchObject({ output: 'next', detail: { flagged: false } });
      expect(outcome.blocked).toBeUndefined();
    });
  });
});
