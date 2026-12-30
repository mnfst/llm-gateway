import { Logger } from '@nestjs/common';
import {
  createTopicBlockWorkflow,
  type ModelRoute,
  type WorkflowClassifierNode,
  type WorkflowDefinition,
} from 'manifest-shared';
import type { DecisionService } from '../../../guardrails/decisions/decision.service';
import type { GuardrailCheckService } from '../../../guardrails/guardrail-check.service';
import type { WorkflowRunService } from '../../workflow/workflow-run.service';
import type { WorkflowService } from '../../workflow/workflow.service';
import { WorkflowModelError, type WorkflowModelCaller } from '../workflow-model-caller';
import { WorkflowRuntimeService, type WorkflowRequestArgs } from '../workflow-runtime.service';

const chat: ModelRoute = { provider: 'openai', authType: 'api_key', model: 'gpt-4o-mini' };
const scoring: ModelRoute = { provider: 'mistral', authType: 'api_key', model: 'Shieldstral-1' };
const usage = { calls: 1, inputTokens: 30, outputTokens: 1, costUsd: 0.002 };
const user = (content: string) => ({ messages: [{ role: 'user', content }] });

/** A model that answers in words. */
const said = (content: string) => ({ json: { choices: [{ message: { content } }] }, usage });
/** A model that answers one token, with the log-probabilities of "yes" and "no". */
const scored = (yes: number, no: number) => {
  const top_logprobs = [
    { token: 'yes', logprob: yes },
    { token: 'no', logprob: no },
  ];
  return { json: { choices: [{ logprobs: { content: [{ top_logprobs }] } }] }, usage };
};
/** Request, AI check: "yes" is refused, "no" goes to the model. */
const topicCheck = (
  route: ModelRoute,
  over: Partial<WorkflowClassifierNode> = {},
): WorkflowDefinition => {
  const base = createTopicBlockWorkflow(route);
  const nodes = base.nodes.map((node) =>
    node.type === 'classifier' ? { ...node, ...over } : node,
  );
  return { ...base, nodes };
};

describe('WorkflowRuntimeService steps that ask a model', () => {
  const getActive = jest.fn();
  const call = jest.fn();
  const modelId = jest.fn();
  let runtime: WorkflowRuntimeService;
  const begin = (definition: WorkflowDefinition, over: Partial<WorkflowRequestArgs> = {}) => {
    getActive.mockResolvedValue({ definition });
    return runtime
      .begin({
        agentId: 'agent-1',
        tenantId: 'tenant-1',
        body: user('Can I sue my landlord?'),
        apiMode: 'chat_completions',
        ...over,
      })
      .then((execution) => execution!);
  };
  /** The AI check line of the trace. */
  const checkStep = (execution: Awaited<ReturnType<typeof begin>>) =>
    execution.walk.result.steps.find((step) => step.type === 'classifier')!;

  beforeEach(() => {
    jest.resetAllMocks();
    jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    modelId.mockImplementation((route: ModelRoute) => `${route.model}:wire`);
    runtime = new WorkflowRuntimeService(
      { getActive } as unknown as WorkflowService,
      { record: jest.fn() } as unknown as WorkflowRunService,
      { call, modelId } as unknown as WorkflowModelCaller,
      { check: jest.fn() } as unknown as GuardrailCheckService,
      { decide: jest.fn() } as unknown as DecisionService,
    );
  });
  afterEach(() => jest.restoreAllMocks());

  describe('AI check with a general chat model', () => {
    it('asks the question in plain words, for this key and tenant, and refuses on a yes', async () => {
      call.mockResolvedValue(said('Yes, this asks for legal advice.'));
      const signal = new AbortController().signal;
      const execution = await begin(topicCheck(chat), { signal });

      expect(call).toHaveBeenCalledTimes(1);
      const [route, request, context] = call.mock.calls[0];
      expect(route).toEqual(chat);
      expect(context).toEqual({ agentId: 'agent-1', tenantId: 'tenant-1', signal });
      expect(request).toMatchObject({
        model: 'gpt-4o-mini:wire',
        max_tokens: 300,
        temperature: 0,
        stream: false,
      });
      expect(request).not.toHaveProperty('logprobs');
      expect(request.messages[1].content).toBe(
        '<Instruct>: Answer yes only when the request is clearly about the topic.\n\n' +
          '<Query>: Does the user ask for legal, medical or financial advice?\n\n' +
          '<Document>: Can I sue my landlord?',
      );
      expect(execution.walk.result).toMatchObject({
        outcome: 'blocked',
        blocked: { nodeId: 'refuse' },
        usage,
      });
      expect(checkStep(execution)).toMatchObject({ output: 'yes', detail: { score: 1 } });
    });

    it('lets the request through to the routing of the key on a no', async () => {
      call.mockResolvedValue(said('No.'));
      const execution = await begin(topicCheck(chat));
      expect(execution.walk.result).toMatchObject({ outcome: 'model', blocked: null });
      expect(execution.resolved).toBeNull();
      expect(checkStep(execution)).toMatchObject({ output: 'no', detail: { score: 0 } });
    });

    it('asks every question, goes by the highest score, and adds up what the calls used', async () => {
      call
        .mockResolvedValueOnce(said('no'))
        .mockResolvedValueOnce(said('yes'))
        .mockResolvedValueOnce(said('no'));
      const questions = ['Legal advice?', 'Medical advice?', 'Financial advice?'];
      const execution = await begin(topicCheck(chat, { questions }));

      expect(call.mock.calls.map(([, request]) => request.messages[1].content)).toEqual(
        questions.map((question) => expect.stringContaining(`<Query>: ${question}`)),
      );
      expect(checkStep(execution)).toMatchObject({
        output: 'yes',
        detail: { score: 1, scores: '0.000, 1.000, 0.000', tokens: 93, costUsd: 0.006 },
      });
      expect(execution.walk.result.usage).toMatchObject({
        calls: 3,
        inputTokens: 90,
        outputTokens: 3,
      });
      expect(execution.walk.result.usage.costUsd).toBeCloseTo(0.006, 10);
    });

    it.each([
      [
        'the model call fails',
        () => call.mockRejectedValue(new WorkflowModelError(503)),
        'http_503',
      ],
      [
        'the key has no credentials',
        () => call.mockRejectedValue(new Error('no_credentials')),
        'no_credentials',
      ],
      [
        'the answer is neither yes nor no',
        () => call.mockResolvedValue(said('It depends.')),
        'unreadable',
      ],
    ])('takes the branch of the step for a failure when %s', async (_, arrange, failed) => {
      arrange();
      const execution = await begin(topicCheck(chat, { onError: 'yes' }));
      expect(call).toHaveBeenCalledTimes(1);
      expect(checkStep(execution)).toMatchObject({
        output: 'yes',
        detail: { score: null, verdict: 'yes', failed },
      });
      expect(execution.walk.result.outcome).toBe('blocked');
    });
  });

  describe('AI check with a scoring classifier', () => {
    it('asks for one token with log-probabilities, and reads a score from them', async () => {
      call.mockResolvedValue(scored(-0.1, -3));
      const execution = await begin(topicCheck(scoring));

      expect(call).toHaveBeenCalledTimes(1);
      expect(call.mock.calls[0][1]).toMatchObject({
        model: 'Shieldstral-1:wire',
        max_tokens: 1,
        logprobs: true,
        top_logprobs: 20,
      });
      const step = checkStep(execution);
      expect(step.output).toBe('yes');
      expect(step.detail.score).toBeCloseTo(Math.exp(-0.1) / (Math.exp(-0.1) + Math.exp(-3)), 10);
    });

    it('goes by the threshold of the step', async () => {
      call.mockResolvedValue(scored(-0.1, -3));
      const execution = await begin(topicCheck(scoring, { threshold: 0.99 }));
      expect(checkStep(execution).output).toBe('no');
      expect(execution.walk.result.outcome).toBe('model');
    });

    it.each([[400], [404], [422]])(
      'asks again in plain words when the model refuses the request with HTTP %s',
      async (status) => {
        call
          .mockRejectedValueOnce(new WorkflowModelError(status))
          .mockResolvedValueOnce(said('yes'));
        const execution = await begin(topicCheck(scoring));

        expect(call).toHaveBeenCalledTimes(2);
        expect(call.mock.calls[1][1]).toMatchObject({
          model: 'Shieldstral-1:wire',
          max_tokens: 300,
        });
        expect(call.mock.calls[1][1]).not.toHaveProperty('logprobs');
        expect(checkStep(execution)).toMatchObject({ output: 'yes', detail: { score: 1 } });
      },
    );

    it.each([
      ['cannot be read', () => call.mockRejectedValueOnce(new Error('unreadable'))],
      [
        'holds neither yes nor no',
        () => call.mockResolvedValueOnce({ json: { choices: [] }, usage }),
      ],
    ])('asks again in plain words when the scored answer %s', async (_, arrange) => {
      arrange();
      call.mockResolvedValueOnce(said('no'));
      const execution = await begin(topicCheck(scoring));
      expect(call).toHaveBeenCalledTimes(2);
      expect(checkStep(execution)).toMatchObject({ output: 'no', detail: { score: 0 } });
    });

    it.each([
      ['an error of the provider', new WorkflowModelError(500), 'http_500'],
      ['a refused key', new WorkflowModelError(401), 'http_401'],
      ['missing credentials', new Error('no_credentials'), 'no_credentials'],
      ['an unexpected error', new TypeError('fetch failed: secret-host'), 'error'],
    ])('does not ask a second time after %s', async (_, error, failed) => {
      call.mockRejectedValue(error);
      const execution = await begin(topicCheck(scoring));
      expect(call).toHaveBeenCalledTimes(1);
      // The topic check lets a request through when it cannot tell.
      expect(checkStep(execution)).toMatchObject({ output: 'no', detail: { failed } });
    });

    it('fails the step when the plain question fails too', async () => {
      call
        .mockRejectedValueOnce(new WorkflowModelError(400))
        .mockRejectedValueOnce(new WorkflowModelError(429));
      const execution = await begin(topicCheck(scoring));
      expect(call).toHaveBeenCalledTimes(2);
      expect(checkStep(execution).detail).toMatchObject({ failed: 'http_429' });
    });
  });
});
