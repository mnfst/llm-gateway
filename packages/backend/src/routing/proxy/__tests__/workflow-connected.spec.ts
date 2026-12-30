import type { DecisionService } from '../../../guardrails/decisions/decision.service';
import type { GuardrailCheckService } from '../../../guardrails/guardrail-check.service';
import { GuardrailCheckError } from '../../../guardrails/guardrail-check.types';
import { decisionAsk, guardrailCheck } from '../workflow-connected';

describe('calls to the services an account connected', () => {
  const check = jest.fn();
  const decide = jest.fn();
  const guardrails = { check } as unknown as GuardrailCheckService;
  const decisions = { decide } as unknown as DecisionService;
  const question = { type: 'predicate' as const, name: 'decision', instructions: 'Risky?' };
  const ref = {
    id: 'd-1',
    provider: 'vercel_ai_gateway' as const,
    model: 'openai/x',
    timeoutMs: 900,
  };

  beforeEach(() => jest.resetAllMocks());
  afterEach(() => jest.restoreAllMocks());

  it('checks with the guardrail of the tenant, within the time of the step', async () => {
    check.mockResolvedValue({ flagged: false, categories: [], entities: [] });
    const guard = {
      id: 'g-1',
      provider: 'presidio' as const,
      timeoutMs: 700,
      onError: 'block' as const,
    };
    const asked = { texts: ['hi'], phase: 'request' as const };
    await guardrailCheck(guardrails, 't')(guard, asked);
    expect(check).toHaveBeenCalledWith('t', 'g-1', asked, { timeoutMs: 700 });
  });

  it('asks the decision model of the tenant one question, with the model of the step', async () => {
    const answer = { type: 'predicate', name: 'decision', probability: 0.9 };
    decide.mockResolvedValue({
      model: 'openai/x-2',
      answers: [answer],
      usage: { input_tokens: 10, output_tokens: 2, total_tokens: 12 },
    });
    expect(await decisionAsk(decisions, 't')(ref, question, 'the request')).toEqual({
      answer,
      model: 'openai/x-2',
      tokens: 12,
      usage: { inputTokens: 10, outputTokens: 2 },
    });
    expect(decide).toHaveBeenCalledWith(
      't',
      'd-1',
      { model: 'openai/x', input: 'the request', questions: [question] },
      { timeoutMs: 900 },
    );
  });

  it('answers nothing when the model returned no answer, and names the model asked', async () => {
    decide.mockResolvedValue({ model: '', answers: [] });
    expect(await decisionAsk(decisions, 't')(ref, question, 'x')).toEqual({
      answer: null,
      model: 'openai/x',
      tokens: undefined,
    });
  });

  it.each([
    ['the reason of a failed call', new GuardrailCheckError('http_429'), 'http_429'],
    ['nothing of an unexpected error', new Error('secret text'), 'error'],
  ])('keeps %s', async (_, error, reason) => {
    check.mockRejectedValue(error);
    decide.mockRejectedValue(error);
    const guard = {
      id: 'g-1',
      provider: 'presidio' as const,
      timeoutMs: 700,
      onError: 'block' as const,
    };
    await expect(
      guardrailCheck(guardrails, 't')(guard, { texts: ['hi'], phase: 'request' }),
    ).rejects.toThrow(new Error(reason));
    await expect(decisionAsk(decisions, 't')(ref, question, 'x')).rejects.toThrow(
      new Error(reason),
    );
  });
});
