import { Logger } from '@nestjs/common';
import {
  createDefaultWorkflow,
  createGuardNode,
  createMaskingWorkflow,
  createPrivacyWorkflow,
  type ModelRoute,
  type WorkflowDefinition,
  type WorkflowGuardNode,
  type WorkflowGuardrailRef,
} from 'manifest-shared';
import type { DecisionService } from '../../../guardrails/decisions/decision.service';
import type { GuardrailCheckService } from '../../../guardrails/guardrail-check.service';
import { MASK_NOTICE, MASK_NOTICE_KEPT } from '../../workflow/workflow-mask-notice';
import type { WorkflowRunService } from '../../workflow/workflow-run.service';
import type { WorkflowReviewService } from '../../workflow/workflow-review.service';
import type { WorkflowService } from '../../workflow/workflow.service';
import { WorkflowRuntimeService, type WorkflowRequestArgs } from '../workflow-runtime.service';

const route = (model: string): ModelRoute => ({ provider: 'openai', authType: 'api_key', model });
const routes = { standard: route('std'), private: route('priv') };
const user = (content: string) => ({ messages: [{ role: 'user', content }] });
const context = { agentId: 'agent-1', tenantId: 'tenant-1' };
const presidio: WorkflowGuardrailRef = {
  id: 'conn-1',
  provider: 'presidio',
  timeoutMs: 1000,
  onError: 'block',
};
const clean = { flagged: false, categories: [], entities: [] };
/** What the connected guardrail answers when it finds these email addresses. */
const emails = (...values: string[]) => ({
  flagged: true,
  categories: [],
  entities: values.map((value) => ({ type: 'EMAIL_ADDRESS', value })),
});

/** The masking template, its guardrail picked. */
const masking = (): WorkflowDefinition => {
  const template = createMaskingWorkflow();
  const nodes = template.nodes.map((node) =>
    node.type === 'guard' ? { ...node, guardrail: presidio } : node,
  );
  return { ...template, nodes };
};

/** Request, guardrail (masks what it finds unless told otherwise), model; no Restore step. */
const guarded = (over: Partial<WorkflowGuardNode> = {}): WorkflowDefinition => {
  const base = createDefaultWorkflow();
  const guard = {
    ...createGuardNode('guard'),
    guardrail: presidio,
    ...over,
    outputs: { next: 'model' },
  };
  const nodes = base.nodes.map((node) =>
    node.type === 'start' ? { ...node, outputs: { next: 'guard' } } : node,
  );
  return { ...base, nodes: [...nodes, guard] };
};

describe('WorkflowRuntimeService', () => {
  const getActive = jest.fn();
  const record = jest.fn();
  const check = jest.fn();
  const decide = jest.fn();
  const keep = jest.fn();
  const runtime = new WorkflowRuntimeService(
    { getActive } as unknown as WorkflowService,
    { record } as unknown as WorkflowRunService,
    { check } as unknown as GuardrailCheckService,
    { decide } as unknown as DecisionService,
    { keep } as unknown as WorkflowReviewService,
  );
  let warn: jest.SpyInstance;
  const begin = (definition: WorkflowDefinition, over: Partial<WorkflowRequestArgs>) => {
    getActive.mockResolvedValue({ definition });
    const args = { ...context, body: user('hi'), apiMode: 'chat_completions' as const, ...over };
    return runtime.begin(args).then((execution) => execution!);
  };

  beforeEach(() => {
    jest.resetAllMocks();
    check.mockResolvedValue(emails('jane@acme.com'));
    record.mockResolvedValue(undefined);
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
      expect(check).not.toHaveBeenCalled();
      expect(decide).not.toHaveBeenCalled();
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
      const execution = await begin(masking(), { body });
      expect(check).toHaveBeenCalledWith(
        'tenant-1',
        'conn-1',
        { texts: ['mail jane@acme.com'], roles: ['user'], phase: 'request' },
        { timeoutMs: 1000 },
      );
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
      const execution = await begin(masking(), {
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
      check.mockResolvedValue(clean);
      const execution = await begin(masking(), { body });
      expect(execution.body).toBe(body);
    });

    it('answers the refusal of a step that stops the request', async () => {
      const message = 'This request was stopped: it contains an email address.';
      const execution = await begin(guarded({ action: 'block', message }), {
        body: user('mail jane@acme.com'),
      });
      expect(execution.walk.result).toMatchObject({
        outcome: 'blocked',
        blocked: { nodeId: 'guard', message },
      });
      expect(execution.resolved).toBeNull();
      expect(execution.body).toEqual(user('mail jane@acme.com'));
    });

    // Good test: a workflow saved before its guardrail was picked must not let a request through.
    it('stops the request of a Guardrail step that has no guardrail, and logs why', async () => {
      const body = user('mail jane@acme.com');
      const execution = await begin(createMaskingWorkflow(), { body });
      expect(execution.walk.result).toMatchObject({
        outcome: 'error',
        error: '"Mask personal data" failed (no_guardrail).',
        masked: 0,
      });
      expect(execution.resolved).toBeNull();
      expect(execution.body).toBe(body);
      expect(check).not.toHaveBeenCalled();
      expect(warn).toHaveBeenCalledWith(
        'Workflow of agent=agent-1 failed: "Mask personal data" failed (no_guardrail).',
      );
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
      expect(decide).not.toHaveBeenCalled();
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
});
