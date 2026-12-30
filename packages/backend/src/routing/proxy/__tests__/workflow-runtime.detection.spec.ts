import { Logger } from '@nestjs/common';
import {
  createDefaultWorkflow,
  createGuardNode,
  type ModelRoute,
  type WorkflowDefinition,
} from 'manifest-shared';
import type { DecisionService } from '../../../guardrails/decisions/decision.service';
import type { GuardrailCheckService } from '../../../guardrails/guardrail-check.service';
import type { WorkflowRunService } from '../../workflow/workflow-run.service';
import type { WorkflowService } from '../../workflow/workflow.service';
import { WorkflowModelError, type WorkflowModelCaller } from '../workflow-model-caller';
import { WorkflowRuntimeService, type WorkflowRequestArgs } from '../workflow-runtime.service';

const chat: ModelRoute = { provider: 'openai', authType: 'api_key', model: 'gpt-4o-mini' };
const usage = { calls: 1, inputTokens: 30, outputTokens: 1, costUsd: 0.002 };
const user = (content: string) => ({ messages: [{ role: 'user', content }] });
const said = (content: string) => ({ json: { choices: [{ message: { content } }] }, usage });

describe('WorkflowRuntimeService guardrail that detects with a model', () => {
  const getActive = jest.fn();
  const call = jest.fn();
  let runtime: WorkflowRuntimeService;
  const begin = (
    definition: WorkflowDefinition,
    over: Pick<WorkflowRequestArgs, 'body' | 'signal'>,
  ) => {
    getActive.mockResolvedValue({ definition });
    return runtime
      .begin({ agentId: 'agent-1', tenantId: 'tenant-1', apiMode: 'chat_completions', ...over })
      .then((execution) => execution!);
  };

  beforeEach(() => {
    jest.resetAllMocks();
    jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    // A runtime of its own: what a detection found is remembered per runtime.
    runtime = new WorkflowRuntimeService(
      { getActive } as unknown as WorkflowService,
      { record: jest.fn() } as unknown as WorkflowRunService,
      { call, modelId: (route: ModelRoute) => route.model } as unknown as WorkflowModelCaller,
      { check: jest.fn() } as unknown as GuardrailCheckService,
      { decide: jest.fn() } as unknown as DecisionService,
    );
  });
  afterEach(() => jest.restoreAllMocks());

  const detecting = (): WorkflowDefinition => {
    const base = createDefaultWorkflow();
    const guard = {
      ...createGuardNode('guard'),
      detectors: [],
      ai: { route: chat, kinds: ['person' as const], timeoutMs: 1000, onError: 'block' as const },
      outputs: { next: 'model' },
    };
    const nodes = base.nodes.map((node) =>
      node.type === 'start' ? { ...node, outputs: { next: 'guard' } } : node,
    );
    return { ...base, nodes: [...nodes, guard] };
  };
  const names = said('{"values":[{"kind":"person","text":"Jane Doe"}]}');

  it('masks what the model of the step finds, asked for this key and tenant', async () => {
    call.mockResolvedValue(names);
    const signal = new AbortController().signal;
    const execution = await begin(detecting(), { body: user('Jane Doe wrote to me'), signal });

    expect(call).toHaveBeenCalledTimes(1);
    expect(call.mock.calls[0][0]).toEqual(chat);
    expect(call.mock.calls[0][2]).toEqual({ agentId: 'agent-1', tenantId: 'tenant-1', signal });
    expect(execution.body.messages).toEqual([
      expect.objectContaining({ role: 'system' }),
      { role: 'user', content: '[PERSON_1] wrote to me' },
    ]);
    expect(execution.walk.result).toMatchObject({ masked: 1, usage });
  });

  it('asks once for a text it has read: the next request of the conversation is free', async () => {
    call.mockResolvedValue(names);
    await begin(detecting(), { body: user('Jane Doe wrote to me') });
    const next = await begin(detecting(), { body: user('Jane Doe wrote to me') });

    expect(call).toHaveBeenCalledTimes(1);
    expect(next.body.messages).toContainEqual({
      role: 'user',
      content: '[PERSON_1] wrote to me',
    });
    expect(next.walk.result.usage).toMatchObject({ calls: 0 });
  });

  it('stops the request when the detection fails and the step says so', async () => {
    call.mockRejectedValue(new WorkflowModelError(503));
    const body = user('Jane Doe wrote to me');
    const execution = await begin(detecting(), { body });
    expect(execution.walk.result).toMatchObject({
      outcome: 'blocked',
      blocked: {
        nodeId: 'guard',
        message:
          'This request could not be checked for sensitive data, so it was stopped. Try again in a moment.',
      },
    });
    expect(execution.body).toBe(body);
  });
});
