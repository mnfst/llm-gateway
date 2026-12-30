import {
  createDefaultWorkflow,
  createGuardNode,
  createInferenceNode,
  createMaskingWorkflow,
  createPrivacyWorkflow,
  type WorkflowDefinition,
  type WorkflowGuardNode,
  type WorkflowGuardrailRef,
} from 'manifest-shared';
import type { DecisionService } from '../../../guardrails/decisions/decision.service';
import type { GuardrailCheckService } from '../../../guardrails/guardrail-check.service';
import type { WorkflowRunService } from '../../workflow/workflow-run.service';
import type { WorkflowReviewService } from '../../workflow/workflow-review.service';
import type { WorkflowService } from '../../workflow/workflow.service';
import { WorkflowRuntimeService } from '../workflow-runtime.service';

/** Two custom tiers of the key. */
const PRIVATE_TIER = 'tier-private';
const STANDARD_TIER = 'tier-standard';
const context = { agentId: 'agent-1', tenantId: 'tenant-1' };
const noExtra = { metadata: {}, headers: {} };
const presidio: WorkflowGuardrailRef = {
  id: 'conn-1',
  provider: 'presidio',
  timeoutMs: 1000,
  onError: 'block',
};
/** What the connected guardrail answers: it finds the email address of the test message. */
const found = {
  flagged: true,
  categories: [],
  entities: [{ type: 'EMAIL_ADDRESS', value: 'jane@acme.com' }],
};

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

/** A test from the dashboard: the steps before the model run on one message. */
describe('WorkflowRuntimeService.test', () => {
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

  beforeEach(() => {
    jest.resetAllMocks();
    check.mockResolvedValue(found);
  });

  it('shows the message as the model gets it, and what Restore makes of it', async () => {
    const result = await runtime.test(masking(), context, 'mail jane@acme.com', noExtra);
    expect(check).toHaveBeenCalledWith(
      'tenant-1',
      'conn-1',
      { texts: ['mail jane@acme.com'], roles: ['user'], phase: 'request' },
      { timeoutMs: 1000 },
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
    await runtime.test(masking(), context, 'mail jane@acme.com', noExtra);
    expect(getActive).not.toHaveBeenCalled();
    expect(record).not.toHaveBeenCalled();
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
    const stops = guarded({ action: 'block', message: 'No address here.' });
    const result = await runtime.test(stops, context, 'mail jane@acme.com', noExtra);
    expect(result.preview).toBeNull();
    expect(result).toMatchObject({
      outcome: 'blocked',
      blocked: { nodeId: 'guard', message: 'No address here.' },
    });
  });

  it('shows no preview, and why, for a Guardrail step that has no guardrail yet', async () => {
    const draft = createMaskingWorkflow();
    const result = await runtime.test(draft, context, 'mail jane@acme.com', noExtra);
    expect(result).toMatchObject({
      outcome: 'error',
      error: '"Mask personal data" failed (no_guardrail).',
      preview: null,
    });
    expect(check).not.toHaveBeenCalled();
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
    const result = await runtime.test(createPrivacyWorkflow(PRIVATE_TIER), context, 'hi', extra);
    expect(result).toMatchObject({
      outcome: 'model',
      inferenceNodeId: 'private',
      tier: PRIVATE_TIER,
    });
    expect(decide).not.toHaveBeenCalled();
  });

  it('names the custom tier a model step uses, and none for the default route', async () => {
    const base = createDefaultWorkflow();
    const nodes = base.nodes.map((node) =>
      node.type === 'inference' ? createInferenceNode('model', STANDARD_TIER) : node,
    );
    const result = await runtime.test({ ...base, nodes }, context, 'hi', noExtra);
    expect(result.tier).toBe(STANDARD_TIER);
    expect((await runtime.test(base, context, 'hi', noExtra)).tier).toBeNull();
  });

  describe('a condition on a tag of the key', () => {
    /** The privacy template, its first step reading the tag `team` of the key. */
    const byTag = (): WorkflowDefinition => {
      const template = createPrivacyWorkflow(PRIVATE_TIER);
      const tagRule = { source: 'tag' as const, key: 'team', value: 'legal' };
      const nodes = template.nodes.map((node) =>
        node.type === 'condition'
          ? { ...node, rules: node.rules.map((rule) => ({ ...rule, ...tagRule })) }
          : node,
      );
      return { ...template, nodes };
    };
    const body = { messages: [{ role: 'user', content: 'hi' }] };
    const args = { ...context, body, apiMode: 'chat_completions' as const };

    /** The steps a run went through. */
    const path = (result: { steps: { nodeId: string }[] } | undefined) =>
      result?.steps.map((step) => step.nodeId);
    const direct = ['request', 'already-private', 'private'];
    const asked = ['request', 'already-private', 'privacy-check', 'private'];

    // Good test: the tags come from the key, so a caller cannot pick the branch by sending the name.
    it('follows the tags of the key on a request, not what the caller sent under that name', async () => {
      getActive.mockResolvedValue({ definition: byTag() });
      const tagged = await runtime.begin({ ...args, tags: { team: 'legal' } });
      expect(path(tagged?.walk.result)).toEqual(direct);

      const sent = { 'x-manifest-metadata-team': 'legal', team: 'legal' };
      const untagged = { ...args, body: { ...body, metadata: { team: 'legal' } }, headers: sent };
      expect(path((await runtime.begin(untagged))?.walk.result)).toEqual(asked);
      const other = await runtime.begin({ ...untagged, tags: { team: 'sales' } });
      expect(path(other?.walk.result)).toEqual(asked);
    });

    it('follows the tags of the key in a test from the dashboard', async () => {
      const tagged = { ...context, tags: { team: 'legal' } };
      expect(path(await runtime.test(byTag(), tagged, 'hi', noExtra))).toEqual(direct);
      expect(path(await runtime.test(byTag(), context, 'hi', noExtra))).toEqual(asked);
    });
  });
});
