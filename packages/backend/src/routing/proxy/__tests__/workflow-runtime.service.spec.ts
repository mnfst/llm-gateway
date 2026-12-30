import { Logger } from '@nestjs/common';
import {
  createDefaultWorkflow,
  createGuardNode,
  createMaskingWorkflow,
  createPrivacyWorkflow,
  createSecretBlockWorkflow,
  type ModelRoute,
  type WorkflowDefinition,
  type WorkflowGuardNode,
} from 'manifest-shared';
import type { DecisionService } from '../../../guardrails/decisions/decision.service';
import type { GuardrailCheckService } from '../../../guardrails/guardrail-check.service';
import { MASK_NOTICE, MASK_NOTICE_KEPT } from '../../workflow/workflow-mask-notice';
import type { WorkflowRunService } from '../../workflow/workflow-run.service';
import type { WorkflowService } from '../../workflow/workflow.service';
import type { WorkflowModelCaller } from '../workflow-model-caller';
import { WorkflowRuntimeService, type WorkflowRequestArgs } from '../workflow-runtime.service';

const route = (model: string): ModelRoute => ({ provider: 'openai', authType: 'api_key', model });
const routes = { standard: route('std'), private: route('priv'), classifier: route('judge') };
const user = (content: string) => ({ messages: [{ role: 'user', content }] });
const context = { agentId: 'agent-1', tenantId: 'tenant-1' };

/** Request, guardrail (masks emails unless told otherwise), model; no Restore step. */
const guarded = (over: Partial<WorkflowGuardNode> = {}): WorkflowDefinition => {
  const base = createDefaultWorkflow();
  const guard = { ...createGuardNode('guard'), ...over, outputs: { next: 'model' } };
  const nodes = base.nodes.map((node) =>
    node.type === 'start' ? { ...node, outputs: { next: 'guard' } } : node,
  );
  return { ...base, nodes: [...nodes, guard] };
};

describe('WorkflowRuntimeService', () => {
  const getActive = jest.fn();
  const record = jest.fn();
  const call = jest.fn();
  const modelId = jest.fn();
  const runtime = new WorkflowRuntimeService(
    { getActive } as unknown as WorkflowService,
    { record } as unknown as WorkflowRunService,
    { call, modelId } as unknown as WorkflowModelCaller,
    { check: jest.fn() } as unknown as GuardrailCheckService,
    { decide: jest.fn() } as unknown as DecisionService,
  );
  let warn: jest.SpyInstance;
  const begin = (definition: WorkflowDefinition, over: Partial<WorkflowRequestArgs>) => {
    getActive.mockResolvedValue({ definition });
    const args = { ...context, body: user('hi'), apiMode: 'chat_completions' as const, ...over };
    return runtime.begin(args).then((execution) => execution!);
  };

  beforeEach(() => {
    jest.resetAllMocks();
    warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
  });
  afterEach(() => jest.restoreAllMocks());

  describe('begin', () => {
    it('answers null for a key without a workflow switched on', async () => {
      getActive.mockResolvedValue(null);
      const args = { ...context, body: user('hi'), apiMode: 'chat_completions' as const };
      expect(await runtime.begin(args)).toBeNull();
      expect(getActive).toHaveBeenCalledWith('agent-1');
    });

    it('walks the default workflow to the routing of the key, and changes nothing', async () => {
      const body = user('mail jane@acme.com');
      const execution = await begin(createDefaultWorkflow(), { body, requestId: 'req-1' });
      expect(execution).toMatchObject({
        resolved: null,
        tenantId: 'tenant-1',
        agentId: 'agent-1',
        requestId: 'req-1',
        finished: false,
      });
      expect(execution.walk.result).toMatchObject({ outcome: 'model', route: null, masked: 0 });
      expect(execution.body).toBe(body);
      expect(execution.routingBody).toBe(body);
      expect(warn).not.toHaveBeenCalled();
    });

    it('stops the request of a workflow that is on but cannot run, and sends nothing on', async () => {
      getActive.mockResolvedValue({ problem: 'Guardrail: choose a guardrail' });
      const body = user('mail jane@acme.com');
      const execution = (await runtime.begin({
        ...context,
        body,
        apiMode: 'chat_completions',
        requestId: 'req-1',
      }))!;
      expect(execution.walk.result).toMatchObject({
        outcome: 'error',
        error: 'Guardrail: choose a guardrail',
        steps: [],
        blocked: null,
      });
      expect(execution).toMatchObject({
        resolved: null,
        tenantId: 'tenant-1',
        agentId: 'agent-1',
        requestId: 'req-1',
        finished: false,
      });
      expect(execution.body).toBe(body);
      expect(execution.routingBody).toBe(body);
      expect(call).not.toHaveBeenCalled();
      expect(warn).toHaveBeenCalledWith(
        'Workflow of agent=agent-1 cannot run: Guardrail: choose a guardrail',
      );
    });

    it('keeps the routing view of a stopped request apart from its body', async () => {
      getActive.mockResolvedValue({ problem: 'unreadable' });
      const routingBody = user('routing view');
      const execution = await runtime.begin({
        ...context,
        body: user('hi'),
        routingBody,
        apiMode: 'chat_completions',
      });
      expect(execution!.routingBody).toBe(routingBody);
    });

    it('masks a copy of the request and tells the model its values come back', async () => {
      const body = user('mail jane@acme.com');
      const execution = await begin(createMaskingWorkflow(), { body });
      expect(execution.body).toEqual({
        messages: [
          { role: 'system', content: MASK_NOTICE },
          { role: 'user', content: 'mail [EMAIL_1]' },
        ],
      });
      expect(execution.routingBody).toBe(execution.body);
      expect(body).toEqual(user('mail jane@acme.com'));
      expect(execution.walk.result.masked).toBe(1);
      expect(execution.walk.vault.byPlaceholder.get('[EMAIL_1]')).toBe('jane@acme.com');
      expect(execution.walk.after.map((node) => node.id)).toEqual(['restore']);
    });

    it('masks the view routing reads too, and puts the note in the body sent on only', async () => {
      const body = { instructions: 'Be brief.', input: 'mail jane@acme.com' };
      const routingBody = { input: 'mail jane@acme.com' };
      const execution = await begin(createMaskingWorkflow(), {
        body,
        routingBody,
        apiMode: 'responses',
      });
      expect(execution.body).toEqual({
        instructions: `Be brief.\n\n${MASK_NOTICE}`,
        input: 'mail [EMAIL_1]',
      });
      expect(execution.routingBody).toEqual({ input: 'mail [EMAIL_1]' });
      expect(routingBody).toEqual({ input: 'mail jane@acme.com' });
      expect(body.input).toBe('mail jane@acme.com');
    });

    it('tells the model to keep the placeholders when no step puts the values back', async () => {
      const execution = await begin(guarded(), { body: user('mail jane@acme.com') });
      expect(execution.body.messages).toEqual([
        { role: 'system', content: MASK_NOTICE_KEPT },
        { role: 'user', content: 'mail [EMAIL_1]' },
      ]);
    });

    it('adds no note when the values are removed for good', async () => {
      const execution = await begin(guarded({ action: 'redact' }), {
        body: user('mail jane@acme.com'),
      });
      expect(execution.body).toEqual(user('mail [EMAIL]'));
      expect(execution.walk.vault.byPlaceholder.size).toBe(0);
    });

    it('adds no note, and sends the body of the caller, when nothing was found', async () => {
      const body = user('nothing to hide');
      const execution = await begin(createMaskingWorkflow(), { body });
      expect(execution.body).toBe(body);
    });

    it('answers the refusal of a step that stops the request', async () => {
      const execution = await begin(createSecretBlockWorkflow(), {
        body: user('my card is 4242 4242 4242 4242'),
      });
      expect(execution.walk.result).toMatchObject({
        outcome: 'blocked',
        blocked: {
          nodeId: 'secrets',
          message: 'This request was stopped: it contains an API key, a token or a card number.',
        },
      });
      expect(execution.resolved).toBeNull();
    });

    it('routes to the model a step names, as a model named in the request', async () => {
      const header = { 'X-Manifest-Metadata-Private': 'true' };
      const execution = await begin(createPrivacyWorkflow(routes), { headers: header });
      expect(execution.resolved).toEqual({
        tier: 'default',
        route: routes.private,
        fallback_routes: null,
        response_mode: 'buffered',
        confidence: 1,
        score: 0,
        reason: 'default',
        explicit_model_override: true,
      });
      expect(execution.walk.result.metadata).toEqual({ private: 'true' });
      expect(call).not.toHaveBeenCalled();
    });

    it.each([
      ['the body', { body: { ...user('hi'), metadata: { private: 'true' } } }],
      [
        'the view routing reads, when there is one',
        { body: user('hi'), routingBody: { ...user('hi'), metadata: { private: 'true' } } },
      ],
    ])('reads the metadata of %s', async (_, args) => {
      const execution = await begin(createPrivacyWorkflow(routes), args);
      expect(execution.resolved?.route).toEqual(routes.private);
    });

    it('logs a workflow that cannot finish, and reports it on the run', async () => {
      const broken = { ...createDefaultWorkflow(), start: 'gone' };
      const execution = await begin(broken, {});
      expect(execution.walk.result).toMatchObject({
        outcome: 'error',
        error: 'The workflow has no request step.',
      });
      expect(warn).toHaveBeenCalledWith(
        'Workflow of agent=agent-1 failed: The workflow has no request step.',
      );
    });
  });

  describe('finish', () => {
    it('records the run under its tenant, key and request, with the values put back', async () => {
      const execution = await begin(createMaskingWorkflow(), {
        body: user('mail jane@acme.com'),
        requestId: 'req-1',
      });
      runtime.finish(execution, 1);
      expect(execution.finished).toBe(true);
      expect(record).toHaveBeenCalledTimes(1);
      expect(record).toHaveBeenCalledWith('tenant-1', 'agent-1', 'req-1', execution.walk.result);
      expect(execution.walk.result).toMatchObject({ outcome: 'model', masked: 1, restored: 1 });
      expect(execution.walk.result.steps.map((step) => `${step.nodeId}:${step.phase}`)).toEqual([
        'request:request',
        'mask:request',
        'model:request',
        'restore:response',
      ]);
    });

    it('records the run of a request that was stopped, without a request id', async () => {
      getActive.mockResolvedValue({ problem: 'unreadable' });
      const args = { ...context, body: user('hi'), apiMode: 'chat_completions' as const };
      const execution = (await runtime.begin(args))!;
      runtime.finish(execution, 0);
      expect(record).toHaveBeenCalledWith(
        'tenant-1',
        'agent-1',
        undefined,
        expect.objectContaining({ outcome: 'error', error: 'unreadable' }),
      );
    });
  });
});
