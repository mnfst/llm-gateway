import {
  createMaskingWorkflow,
  type WorkflowDefinition,
  type WorkflowGuardrailRef,
} from 'manifest-shared';
import type { DecisionService } from '../../../guardrails/decisions/decision.service';
import type { GuardrailCheckService } from '../../../guardrails/guardrail-check.service';
import type { WorkflowRunService } from '../../workflow/workflow-run.service';
import type { WorkflowReviewService } from '../../workflow/workflow-review.service';
import type { WorkflowService } from '../../workflow/workflow.service';
import { WorkflowRuntimeService, type WorkflowRequestArgs } from '../workflow-runtime.service';

const user = (content: string) => ({ messages: [{ role: 'user', content }] });
const context = { agentId: 'agent-1', tenantId: 'tenant-1' };
const presidio: WorkflowGuardrailRef = {
  id: 'conn-1',
  provider: 'presidio',
  timeoutMs: 1000,
  onError: 'block',
};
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

describe('WorkflowRuntimeService, once the model has answered', () => {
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
  const begin = (definition: WorkflowDefinition, over: Partial<WorkflowRequestArgs>) => {
    getActive.mockResolvedValue({ definition });
    const args = { ...context, body: user('hi'), apiMode: 'chat_completions' as const, ...over };
    return runtime.begin(args).then((execution) => execution!);
  };

  beforeEach(() => {
    jest.resetAllMocks();
    check.mockResolvedValue(found);
    record.mockResolvedValue(undefined);
  });

  it('records the run under its tenant, key and request, with the values put back', async () => {
    const execution = await begin(masking(), {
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

  describe('keepForReview', () => {
    const held = { format: 'json' as const, body: { id: 'x' } };
    /** A run whose answer the step `ask` holds for a person. */
    const heldBy = async (nodeId: string | null) => {
      const execution = await begin(masking(), { requestId: 'req-1' });
      execution.walk.result.outcome = 'review';
      execution.walk.result.blocked = nodeId ? { nodeId, message: 'Held.' } : null;
      return execution;
    };

    // Good test: the review is filed under the account, the key, the request and the step that held it.
    it('keeps the answer under the id given to the caller, and notes it on the run', async () => {
      keep.mockResolvedValue(true);
      const execution = await heldBy('ask');
      expect(await runtime.keepForReview(execution, 'rev-1', 'responses', held)).toBe(true);
      expect(keep).toHaveBeenCalledTimes(1);
      expect(keep).toHaveBeenCalledWith({
        id: 'rev-1',
        tenantId: 'tenant-1',
        agentId: 'agent-1',
        requestId: 'req-1',
        nodeId: 'ask',
        apiMode: 'responses',
        answer: held,
      });
      expect(execution.walk.result.reviewId).toBe('rev-1');
    });

    it('notes no review on the run for an answer that was not kept', async () => {
      keep.mockResolvedValue(false);
      const execution = await heldBy('ask');
      expect(await runtime.keepForReview(execution, 'rev-1', 'responses', held)).toBe(false);
      expect(execution.walk.result.reviewId).toBeUndefined();
    });

    it('keeps nothing for a run that no step stopped', async () => {
      const execution = await heldBy(null);
      expect(await runtime.keepForReview(execution, 'rev-1', 'responses', held)).toBe(false);
      expect(keep).not.toHaveBeenCalled();
    });
  });
});
