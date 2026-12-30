import {
  createDefaultWorkflow,
  createGuardNode,
  createInferenceNode,
  createMaskingWorkflow,
  createPrivacyWorkflow,
  createSecretBlockWorkflow,
  type ModelRoute,
  type WorkflowDefinition,
  type WorkflowGuardNode,
} from 'manifest-shared';
import type { DecisionService } from '../../../guardrails/decisions/decision.service';
import type { GuardrailCheckService } from '../../../guardrails/guardrail-check.service';
import type { WorkflowRunService } from '../../workflow/workflow-run.service';
import type { WorkflowService } from '../../workflow/workflow.service';
import type { WorkflowModelCaller } from '../workflow-model-caller';
import { WorkflowRuntimeService } from '../workflow-runtime.service';

const route = (model: string): ModelRoute => ({ provider: 'openai', authType: 'api_key', model });
const routes = { standard: route('std'), private: route('priv'), classifier: route('judge') };
const context = { agentId: 'agent-1', tenantId: 'tenant-1' };
const noExtra = { metadata: {}, headers: {} };

/** Request, guardrail (masks emails unless told otherwise), model; no Restore step. */
const guarded = (over: Partial<WorkflowGuardNode> = {}): WorkflowDefinition => {
  const base = createDefaultWorkflow();
  const guard = { ...createGuardNode('guard'), ...over, outputs: { next: 'model' } };
  const nodes = base.nodes.map((node) =>
    node.type === 'start' ? { ...node, outputs: { next: 'guard' } } : node,
  );
  return { ...base, nodes: [...nodes, guard] };
};

/** A test from the dashboard: the steps before the model run on one message. */
describe('WorkflowRuntimeService.test', () => {
  const getActive = jest.fn();
  const record = jest.fn();
  const call = jest.fn();
  const runtime = new WorkflowRuntimeService(
    { getActive } as unknown as WorkflowService,
    { record } as unknown as WorkflowRunService,
    { call, modelId: jest.fn() } as unknown as WorkflowModelCaller,
    { check: jest.fn() } as unknown as GuardrailCheckService,
    { decide: jest.fn() } as unknown as DecisionService,
  );

  beforeEach(() => jest.resetAllMocks());

  it('shows the message as the model gets it, and what Restore makes of it', async () => {
    const result = await runtime.test(
      createMaskingWorkflow(),
      context,
      'mail jane@acme.com',
      noExtra,
    );
    expect(result).toMatchObject({
      outcome: 'model',
      masked: 1,
      restored: 1,
      preview: { sent: 'mail [EMAIL_1]', restored: 'mail jane@acme.com' },
    });
    expect(result.steps.map((step) => step.nodeId)).toEqual([
      'request',
      'mask',
      'model',
      'restore',
    ]);
  });

  it('is not a request of the key: nothing is read from its workflow, nothing recorded', async () => {
    await runtime.test(createMaskingWorkflow(), context, 'mail jane@acme.com', noExtra);
    expect(getActive).not.toHaveBeenCalled();
    expect(record).not.toHaveBeenCalled();
    expect(call).not.toHaveBeenCalled();
  });

  it('shows no restored text when no Restore step follows the model', async () => {
    const result = await runtime.test(guarded(), context, 'mail jane@acme.com', noExtra);
    expect(result.preview).toEqual({ sent: 'mail [EMAIL_1]', restored: null });
    expect(result.restored).toBe(0);
  });

  it('shows the message unchanged when no step changes it', async () => {
    const result = await runtime.test(createDefaultWorkflow(), context, 'hello', noExtra);
    expect(result.preview).toEqual({ sent: 'hello', restored: null });
  });

  it('shows no preview for a message a step stops', async () => {
    const result = await runtime.test(
      createSecretBlockWorkflow(),
      context,
      'my card is 4242 4242 4242 4242',
      noExtra,
    );
    expect(result.preview).toBeNull();
    expect(result).toMatchObject({ outcome: 'blocked', blocked: { nodeId: 'secrets' } });
  });

  it('shows no preview for a workflow that cannot finish', async () => {
    const broken = { ...createDefaultWorkflow(), start: 'gone' };
    const result = await runtime.test(broken, context, 'hi', noExtra);
    expect(result).toMatchObject({
      outcome: 'error',
      error: 'The workflow has no request step.',
      preview: null,
    });
  });

  it.each([
    ['metadata', { metadata: { private: 'true' }, headers: {} }],
    ['headers', { metadata: {}, headers: { 'x-manifest-metadata-private': 'true' } }],
  ])('runs the steps with the %s sent with the test', async (_, extra) => {
    const result = await runtime.test(createPrivacyWorkflow(routes), context, 'hi', extra);
    expect(result).toMatchObject({
      outcome: 'model',
      inferenceNodeId: 'private',
      route: routes.private,
    });
    expect(call).not.toHaveBeenCalled();
  });

  it('names the model a step chose', async () => {
    const base = createDefaultWorkflow();
    const nodes = base.nodes.map((node) =>
      node.type === 'inference' ? createInferenceNode('model', routes.standard) : node,
    );
    const result = await runtime.test({ ...base, nodes }, context, 'hi', noExtra);
    expect(result.route).toEqual(routes.standard);
  });
});
